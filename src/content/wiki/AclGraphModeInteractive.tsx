import { type KeyboardEvent, type PointerEvent, useId, useMemo, useRef, useState } from "react";
import { eduBtnStyle, type InteractiveDiagramProps, WikiEduSandboxShell } from "./WikiEduSandboxShell";

export const ACL_CAPTURE_MODES = ["NONE", "PIECEWISE", "FULL_DECODE_ONLY", "FULL_AND_PIECEWISE"] as const;
export const ACL_HARDWARE_PROFILES = ["qwen3-8b", "qwen3-0.6b-oom"] as const;

export type AclCaptureMode = (typeof ACL_CAPTURE_MODES)[number];
export type AclHardwareProfileId = (typeof ACL_HARDWARE_PROFILES)[number];
export type AclDiagramMode = "svg" | "sandbox";
export type BatchExecPath = "FULL_REPLAY" | "PIECEWISE_REPLAY" | "HOST_EAGER";

export const ASCEND_910B3_VISIBLE_GIB = 60.96;
/** 910B3 实测设备总容量（exact ~60.955 GiB，日志打印 60.96 GiB）与启动时初始空闲 F = 60.57 GiB */
const ASCEND_910B3_EXACT_TOTAL_GIB = 60.955;
export const ASCEND_910B3_STARTUP_FREE_GIB = 60.57;
const ASCEND_910B3_STARTUP_BASE_GIB = Number(
  (ASCEND_910B3_VISIBLE_GIB - ASCEND_910B3_STARTUP_FREE_GIB).toFixed(2),
);
const MIN_UTILIZATION = 0.82;
const MAX_UTILIZATION = 0.97;

export type AclBasisTag = "实测" | "教学估算" | "无捕获";
export type AclSteadyBasisTag = AclBasisTag | `u=${string}实测`;
export type AclDemandBasisTag = "实测" | "实测稳态+估算尖峰" | "教学估算" | "无捕获";

interface ModeDemandSpec {
  readonly steadyGiB: number;
  readonly transientGiB: number;
  /** 仅当 (profileId, captureMode, utilization) 精确命中已归档 910B3 日志配置时才允许标“实测” */
  readonly measuredUtilizations?: readonly number[];
  /** 稳态录图体积实际测得的 u 档位（非该 u 或 OOM 档位须显式注明来源基线） */
  readonly steadyMeasuredAt?: number;
  readonly detail: string;
}

interface HardwareProfileSpec {
  readonly id: AclHardwareProfileId;
  readonly shortLabel: string;
  readonly title: string;
  readonly nonKvFixedGiB: number;
  readonly weightsGiB: number;
  readonly defaultUtilization: number;
  readonly modes: Record<AclCaptureMode, ModeDemandSpec>;
  readonly hardwareFootnote: string;
}

const HARDWARE_PROFILES: Record<AclHardwareProfileId, HardwareProfileSpec> = {
  "qwen3-8b": {
    id: "qwen3-8b",
    shortLabel: "Qwen3-8B TP=1（实测）",
    title: "Qwen3-8B TP=1（910B3 实测基线）",
    nonKvFixedGiB: 15.52,
    weightsGiB: 15.29,
    defaultUtilization: 0.85,
    modes: {
      NONE: {
        steadyGiB: 0,
        transientGiB: 0,
        detail: "--enforce-eager 关闭图捕获，录图显存为 0；成功试跑后仍打印扣 150 MiB 冗余的 KV 建议字节。",
      },
      PIECEWISE: {
        steadyGiB: 1.3,
        transientGiB: 0,
        detail: "仅录分段子图（1.30 GiB 为相对实测双池 2.59 GiB 的教学估算拆算），注意力切口回 Host eager。",
      },
      FULL_DECODE_ONLY: {
        steadyGiB: 1.85,
        transientGiB: 0,
        detail: "仅纯解码步录整图（1.85 GiB 为教学估算拆算，可叠 npugraph_ex），混合/Prefill 步退回 eager。",
      },
      FULL_AND_PIECEWISE: {
        steadyGiB: 2.59,
        transientGiB: 0,
        measuredUtilizations: [0.85],
        steadyMeasuredAt: 0.85,
        detail:
          "910B3 u=0.85 归档 DEBUG 启动日志 rank 0 实测（初始空闲 F=60.57/60.96 GiB）：权重 15.29 GiB、非 KV 15.52 GiB、KV 36.29 GiB，双池录图 2.59 GiB（28 s）；扩 TP=2/4/8 时反升至 2.93/3.10/3.21 GiB（40/40/43 s）。其余 u 档位为教学估算。",
      },
    },
    hardwareFootnote:
      "910B3 标称 64G、acl.rt.get_mem_info 可见 60.96 GiB、启动初始空闲 F=60.57 GiB（基底 0.39 GiB）；Qwen3-8B TP=1 u=0.85 归档 DEBUG rank 0 实测 KV 36.29 GiB、双池录图 2.59 GiB（28 s）。",
  },
  "qwen3-0.6b-oom": {
    id: "qwen3-0.6b-oom",
    shortLabel: "Qwen3-0.6B（u=0.90 真机 OOM）",
    title: "Qwen3-0.6B 35 档（910B3 真机 OOM 现场）",
    nonKvFixedGiB: 1.39,
    weightsGiB: 1.14,
    defaultUtilization: 0.9,
    modes: {
      NONE: {
        steadyGiB: 0,
        transientGiB: 0,
        detail: "关闭图捕获，无 35 档 FIA 捕获峰值，u=0.90 可正常启动，但逐算子下发会放大 TPOT。",
      },
      PIECEWISE: {
        steadyGiB: 2.1,
        transientGiB: 1.9,
        detail:
          "教学估算拆分：真机 u=0.90 下 35 档 PIECEWISE 全部录完（分配器 reserved 升至 58.75 GiB），尚未触发 OOM。",
      },
      FULL_DECODE_ONLY: {
        steadyGiB: 2.8,
        transientGiB: 1.4,
        detail: "省去 35 档分段子图池（教学估算值），减轻分配器 reserved 占用，给纯解码整图留出更多余量。",
      },
      FULL_AND_PIECEWISE: {
        steadyGiB: 3.9,
        transientGiB: 2.08,
        measuredUtilizations: [0.82, 0.9],
        steadyMeasuredAt: 0.82,
        detail:
          "归档 910B3 实测（F=60.57/60.96 GiB）：u=0.90 划 KV 53.47 GiB 后，35 档分段图完 reserved 达 58.75 GiB、仅剩 1.71 GiB，FULL 第 1/35 档 FIA 申请 1.98 GiB 当场 OOM（缺口 −0.27 GiB）；降到 u=0.82（KV 48.59 GiB）后 21 s 稳态 3.90 GiB 通过。注：+2.08 GiB 瞬时尖峰及非 0.82/0.90 档位（如 u=0.89 安全上限）均为基于 −0.27 GiB 实测缺口的教学估算。",
      },
    },
    hardwareFootnote:
      "归档 910B3 实测（初始空闲 F=60.57/60.96 GiB）：u=0.90 划 KV 53.47 GiB 后 reserved=58.75 GiB 仅余 1.71 GiB < FIA 1.98 GiB（−0.27 GiB OOM）；降 u=0.82 后 KV 48.59 GiB、3.90 GiB/21 s 全档通过。",
  },
};

const MODE_META: Record<
  AclCaptureMode,
  {
    readonly label: string;
    readonly shortBtn: string;
    readonly speedBadge: string;
    readonly speedTone: "is-good" | "is-mid" | "is-bad";
    readonly decodePath: BatchExecPath;
    readonly mixedPath: BatchExecPath;
  }
> = {
  NONE: {
    label: "NONE (Eager)",
    shortBtn: "关闭 (NONE)",
    speedBadge: "逐算子下发 · 露空泡",
    speedTone: "is-bad",
    decodePath: "HOST_EAGER",
    mixedPath: "HOST_EAGER",
  },
  PIECEWISE: {
    label: "PIECEWISE",
    shortBtn: "分段 (PIECEWISE)",
    speedBadge: "分段打包 · 切口回 Host",
    speedTone: "is-mid",
    decodePath: "PIECEWISE_REPLAY",
    mixedPath: "PIECEWISE_REPLAY",
  },
  FULL_DECODE_ONLY: {
    label: "FULL_DECODE_ONLY",
    shortBtn: "仅 Decode 整图",
    speedBadge: "Decode 整图 · 可叠 npugraph_ex",
    speedTone: "is-good",
    decodePath: "FULL_REPLAY",
    mixedPath: "HOST_EAGER",
  },
  FULL_AND_PIECEWISE: {
    label: "FULL_AND_PIECEWISE",
    shortBtn: "双池默认 (O2)",
    speedBadge: "Decode 整图 + 混批分段",
    speedTone: "is-good",
    decodePath: "FULL_REPLAY",
    mixedPath: "PIECEWISE_REPLAY",
  },
};

export interface AclGraphRemediation {
  readonly maxSafeUtilization: number | null;
  readonly safeAlternativeModes: readonly AclCaptureMode[];
  readonly summaryText: string;
}

export interface AclGraphSandboxState {
  readonly profileId: AclHardwareProfileId;
  readonly profileTitle: string;
  readonly captureMode: AclCaptureMode;
  readonly modeLabel: string;
  readonly shortBtn: string;
  readonly speedBadge: string;
  readonly speedTone: "is-good" | "is-mid" | "is-bad";
  readonly utilization: number;
  readonly decodePath: BatchExecPath;
  readonly mixedPath: BatchExecPath;
  readonly nonKvFixedGiB: number;
  readonly startupBaseGiB: number;
  readonly budgetGiB: number;
  readonly kvPoolGiB: number;
  readonly headroomGiB: number;
  readonly steadyGraphGiB: number;
  readonly transientOverheadGiB: number;
  readonly captureDemandGiB: number;
  readonly basisTag: AclBasisTag;
  readonly steadyBasisTag: AclSteadyBasisTag;
  readonly demandBasisTag: AclDemandBasisTag;
  readonly isCaptureOom: boolean;
  readonly marginGiB: number;
  readonly note: string;
  readonly hardwareFootnote: string;
  readonly remediation: AclGraphRemediation;
}

function clampUtilization(raw: number): number {
  return Math.min(MAX_UTILIZATION, Math.max(MIN_UTILIZATION, Math.round(raw * 100) / 100));
}

export function computeAclSafeCeilingUtilization(
  captureMode: AclCaptureMode,
  profileId: AclHardwareProfileId = "qwen3-8b",
): number | null {
  if (!computeAclGraphBudgetMetrics(captureMode, MAX_UTILIZATION, profileId).isCaptureOom) {
    return null;
  }
  for (let uPct = Math.round(MAX_UTILIZATION * 100); uPct >= Math.round(MIN_UTILIZATION * 100); uPct -= 1) {
    if (!computeAclGraphBudgetMetrics(captureMode, uPct / 100, profileId).isCaptureOom) {
      return Number((uPct / 100).toFixed(2));
    }
  }
  return null;
}

export function snapUtilizationWithMagneticDetent(
  rawU: number,
  safeCeilingU: number | null,
  minU: number,
  maxU: number,
): { readonly utilization: number; readonly snapped: boolean } {
  const clamped = Math.min(maxU, Math.max(minU, rawU));
  if (safeCeilingU !== null) {
    const lowerBand = 0.006;
    const upperBand = Math.min(0.012, Math.max(0.004, (maxU - safeCeilingU) * 0.65));
    if (clamped >= safeCeilingU - lowerBand && clamped <= safeCeilingU + upperBand) {
      return { utilization: safeCeilingU, snapped: true };
    }
  }
  return {
    utilization: Math.min(maxU, Math.max(minU, Math.round(clamped * 100) / 100)),
    snapped: false,
  };
}

function computeAclGraphBudgetMetrics(
  captureMode: AclCaptureMode,
  rawUtilization: number,
  profileId: AclHardwareProfileId = "qwen3-8b",
) {
  const utilization = clampUtilization(rawUtilization);
  const profile = HARDWARE_PROFILES[profileId];
  const meta = MODE_META[captureMode];
  const demandSpec = profile.modes[captureMode];
  const budgetGiB = Number((ASCEND_910B3_EXACT_TOTAL_GIB * utilization).toFixed(2));
  const kvPoolGiB = Number(Math.max(0, budgetGiB - profile.nonKvFixedGiB).toFixed(2));
  const headroomGiB = Number(Math.max(0, ASCEND_910B3_STARTUP_FREE_GIB - budgetGiB).toFixed(2));
  const steadyGraphGiB = demandSpec.steadyGiB;
  const transientOverheadGiB = demandSpec.transientGiB;
  const captureDemandGiB = Number((steadyGraphGiB + transientOverheadGiB).toFixed(2));
  const marginGiB = Number((headroomGiB - captureDemandGiB).toFixed(2));
  const isCaptureOom = captureDemandGiB > headroomGiB;
  const isMeasuredPoint =
    demandSpec.measuredUtilizations?.some((u) => Math.abs(u - utilization) < 0.005) ?? false;
  const isSteadyMeasuredAtCurrentU =
    demandSpec.steadyMeasuredAt !== undefined && Math.abs(demandSpec.steadyMeasuredAt - utilization) < 0.005;
  const basisTag: AclBasisTag = captureMode === "NONE" ? "无捕获" : isMeasuredPoint ? "实测" : "教学估算";
  const steadyBasisTag: AclSteadyBasisTag =
    captureMode === "NONE"
      ? "无捕获"
      : demandSpec.steadyMeasuredAt !== undefined
        ? isSteadyMeasuredAtCurrentU
          ? "实测"
          : `u=${demandSpec.steadyMeasuredAt.toFixed(2)}实测`
        : "教学估算";
  const demandBasisTag: AclDemandBasisTag =
    captureMode === "NONE"
      ? "无捕获"
      : isMeasuredPoint
        ? transientOverheadGiB > 0
          ? "实测稳态+估算尖峰"
          : "实测"
        : "教学估算";
  return {
    profile,
    meta,
    demandSpec,
    utilization,
    startupBaseGiB: ASCEND_910B3_STARTUP_BASE_GIB,
    budgetGiB,
    kvPoolGiB,
    headroomGiB,
    steadyGraphGiB,
    transientOverheadGiB,
    captureDemandGiB,
    basisTag,
    steadyBasisTag,
    demandBasisTag,
    marginGiB,
    isCaptureOom,
  };
}

const REMEDIATION_MODE_PRIORITY: readonly AclCaptureMode[] = [
  "FULL_AND_PIECEWISE",
  "FULL_DECODE_ONLY",
  "PIECEWISE",
  "NONE",
];

export function computeAclGraphRemediation(
  captureMode: AclCaptureMode,
  rawUtilization: number,
  profileId: AclHardwareProfileId = "qwen3-8b",
): AclGraphRemediation {
  const current = computeAclGraphBudgetMetrics(captureMode, rawUtilization, profileId);
  if (!current.isCaptureOom) {
    return {
      maxSafeUtilization: current.utilization,
      safeAlternativeModes: [],
      summaryText: `余量富余 +${current.marginGiB.toFixed(2)} GiB（先按 u 切 KV 池，再从 F − u×T 录图）`,
    };
  }
  let maxSafeUtilization: number | null = null;
  for (let uPct = Math.round(MAX_UTILIZATION * 100); uPct >= Math.round(MIN_UTILIZATION * 100); uPct -= 1) {
    const probe = computeAclGraphBudgetMetrics(captureMode, uPct / 100, profileId);
    if (!probe.isCaptureOom) {
      maxSafeUtilization = probe.utilization;
      break;
    }
  }
  const safeAlternativeModes = REMEDIATION_MODE_PRIORITY.filter(
    (m) => m !== captureMode && !computeAclGraphBudgetMetrics(m, current.utilization, profileId).isCaptureOom,
  );
  const bestAltMode = safeAlternativeModes[0];
  const recommendedU =
    profileId === "qwen3-0.6b-oom" && captureMode === "FULL_AND_PIECEWISE" ? 0.82 : maxSafeUtilization;
  let summaryText: string;
  if (recommendedU !== null && bestAltMode !== undefined) {
    summaryText = `处方：下调 u ≤ ${recommendedU.toFixed(2)}，或切 ${bestAltMode}`;
  } else if (recommendedU !== null) {
    summaryText = `处方：下调 u ≤ ${recommendedU.toFixed(2)}（余量 ≥ ${current.captureDemandGiB.toFixed(2)}G）`;
  } else if (bestAltMode !== undefined) {
    summaryText = `处方：当前 u 下改用 ${bestAltMode}`;
  } else {
    summaryText = "处方：下调 u 至 0.82 或切 NONE (--enforce-eager)";
  }
  return { maxSafeUtilization: recommendedU, safeAlternativeModes, summaryText };
}

export function computeAclGraphSandboxState(
  captureMode: AclCaptureMode,
  rawUtilization: number,
  profileId: AclHardwareProfileId = "qwen3-8b",
): AclGraphSandboxState {
  const m = computeAclGraphBudgetMetrics(captureMode, rawUtilization, profileId);
  const remediation = computeAclGraphRemediation(captureMode, m.utilization, profileId);
  return {
    profileId,
    profileTitle: m.profile.title,
    captureMode,
    modeLabel: m.meta.label,
    shortBtn: m.meta.shortBtn,
    speedBadge: m.meta.speedBadge,
    speedTone: m.meta.speedTone,
    utilization: m.utilization,
    decodePath: m.meta.decodePath,
    mixedPath: m.meta.mixedPath,
    nonKvFixedGiB: m.profile.nonKvFixedGiB,
    startupBaseGiB: m.startupBaseGiB,
    budgetGiB: m.budgetGiB,
    kvPoolGiB: m.kvPoolGiB,
    headroomGiB: m.headroomGiB,
    steadyGraphGiB: m.steadyGraphGiB,
    transientOverheadGiB: m.transientOverheadGiB,
    captureDemandGiB: m.captureDemandGiB,
    basisTag: m.basisTag,
    steadyBasisTag: m.steadyBasisTag,
    demandBasisTag: m.demandBasisTag,
    isCaptureOom: m.isCaptureOom,
    marginGiB: m.marginGiB,
    note: m.demandSpec.detail,
    hardwareFootnote: m.profile.hardwareFootnote,
    remediation,
  };
}

function execPathShortLabel(kind: BatchExecPath): string {
  if (kind === "FULL_REPLAY") return "整图重放 · 0 空泡";
  if (kind === "PIECEWISE_REPLAY") return "分段重放 · 1 切口";
  return "Host 逐算子 · 露空泡";
}

function renderSvgExecLane(kind: BatchExecPath, laneY: number, arrowId: string) {
  const textY = laneY + 25;
  const midY = laneY + 20;
  if (kind === "FULL_REPLAY") {
    return (
      <g>
        <rect
          x="26"
          y={laneY}
          width="404"
          height="40"
          rx="7"
          fill="var(--color-token-soft)"
          stroke="var(--color-token)"
          strokeWidth="1.5"
        />
        <text x="228" y={textY} textAnchor="middle" fontSize="12.5" fontWeight="700" fill="var(--color-ink)">
          1 次整图连续重放：线性 → 注意力 → FFN（0 空泡）
        </text>
      </g>
    );
  }
  if (kind === "PIECEWISE_REPLAY") {
    return (
      <g>
        <rect
          x="26"
          y={laneY}
          width="132"
          height="40"
          rx="6"
          fill="var(--color-kv-soft)"
          stroke="var(--color-kv)"
          strokeWidth="1.4"
        />
        <text x="92" y={textY} textAnchor="middle" fontSize="12" fontWeight="700" fill="var(--color-ink)">
          子图 1 · 线性
        </text>
        <line
          x1="160"
          y1={midY}
          x2="174"
          y2={midY}
          stroke="var(--color-kv)"
          strokeWidth="1.6"
          markerEnd={`url(#${arrowId})`}
        />
        <rect
          x="176"
          y={laneY}
          width="104"
          height="40"
          rx="6"
          fill="var(--color-weight-soft)"
          stroke="var(--color-weight)"
          strokeWidth="1.4"
          strokeDasharray="4 3"
        />
        <text x="228" y={textY} textAnchor="middle" fontSize="12" fontWeight="700" fill="var(--color-ink)">
          注意力切口
        </text>
        <line
          x1="282"
          y1={midY}
          x2="296"
          y2={midY}
          stroke="var(--color-kv)"
          strokeWidth="1.6"
          markerEnd={`url(#${arrowId})`}
        />
        <rect
          x="298"
          y={laneY}
          width="132"
          height="40"
          rx="6"
          fill="var(--color-kv-soft)"
          stroke="var(--color-kv)"
          strokeWidth="1.4"
        />
        <text x="364" y={textY} textAnchor="middle" fontSize="12" fontWeight="700" fill="var(--color-ink)">
          子图 2 · FFN
        </text>
      </g>
    );
  }
  return (
    <g>
      <rect
        x="26"
        y={laneY}
        width="76"
        height="40"
        rx="6"
        fill="var(--color-weight-soft)"
        stroke="var(--color-weight)"
        strokeWidth="1.4"
      />
      <text x="64" y={textY} textAnchor="middle" fontSize="12" fontWeight="700" fill="var(--color-ink)">
        算子 1
      </text>
      <rect
        x="108"
        y={laneY}
        width="74"
        height="40"
        rx="6"
        fill="var(--color-danger-soft)"
        stroke="var(--color-danger)"
        strokeWidth="1.3"
        strokeDasharray="4 3"
      />
      <text
        x="145"
        y={textY}
        textAnchor="middle"
        fontSize="12"
        fontWeight="700"
        fill="var(--color-danger-ink)"
      >
        空泡
      </text>
      <rect
        x="188"
        y={laneY}
        width="80"
        height="40"
        rx="6"
        fill="var(--color-weight-soft)"
        stroke="var(--color-weight)"
        strokeWidth="1.4"
      />
      <text x="228" y={textY} textAnchor="middle" fontSize="12" fontWeight="700" fill="var(--color-ink)">
        算子 2
      </text>
      <rect
        x="274"
        y={laneY}
        width="74"
        height="40"
        rx="6"
        fill="var(--color-danger-soft)"
        stroke="var(--color-danger)"
        strokeWidth="1.3"
        strokeDasharray="4 3"
      />
      <text
        x="311"
        y={textY}
        textAnchor="middle"
        fontSize="12"
        fontWeight="700"
        fill="var(--color-danger-ink)"
      >
        空泡
      </text>
      <rect
        x="354"
        y={laneY}
        width="76"
        height="40"
        rx="6"
        fill="var(--color-weight-soft)"
        stroke="var(--color-weight)"
        strokeWidth="1.4"
      />
      <text x="392" y={textY} textAnchor="middle" fontSize="12" fontWeight="700" fill="var(--color-ink)">
        算子 3
      </text>
    </g>
  );
}

export interface AclGraphModeInteractiveProps extends InteractiveDiagramProps {
  readonly initialMode?: AclDiagramMode | undefined;
  readonly initialProfile?: AclHardwareProfileId | undefined;
  readonly initialCaptureMode?: AclCaptureMode | undefined;
  readonly initialUtilization?: number | undefined;
}

export function AclGraphModeInteractive({
  id,
  safeSvg,
  caption,
  scrollRef,
  scrollable,
  onScroll,
  initialMode = "sandbox",
  initialProfile = "qwen3-8b",
  initialCaptureMode = "FULL_AND_PIECEWISE",
  initialUtilization = HARDWARE_PROFILES[initialProfile].defaultUtilization,
}: AclGraphModeInteractiveProps) {
  const [mode, setMode] = useState<AclDiagramMode>(initialMode);
  const [profileId, setProfileId] = useState<AclHardwareProfileId>(initialProfile);
  const [captureMode, setCaptureMode] = useState<AclCaptureMode>(initialCaptureMode);
  const [utilization, setUtilization] = useState<number>(initialUtilization);
  const [isDraggingRuler, setIsDraggingRuler] = useState(false);
  const [detentActive, setDetentActive] = useState(false);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragStartRef = useRef<{ clientY: number; startRawU: number; startU: number; moved: boolean } | null>(
    null,
  );
  const sliderId = useId();
  const state = useMemo(
    () => computeAclGraphSandboxState(captureMode, utilization, profileId),
    [captureMode, utilization, profileId],
  );
  const safeCeilingU = useMemo(
    () => computeAclSafeCeilingUtilization(captureMode, profileId),
    [captureMode, profileId],
  );

  const selectProfile = (next: AclHardwareProfileId) => {
    setMode("sandbox");
    setProfileId(next);
    setUtilization(HARDWARE_PROFILES[next].defaultUtilization);
  };

  const selectCaptureMode = (next: AclCaptureMode) => {
    setMode("sandbox");
    setCaptureMode(next);
  };

  const selectUtilization = (next: number) => {
    setMode("sandbox");
    setUtilization(clampUtilization(next));
  };

  const applySafeRemediation = () => {
    setMode("sandbox");
    if (state.remediation.maxSafeUtilization !== null) {
      setUtilization(state.remediation.maxSafeUtilization);
    } else if (state.remediation.safeAlternativeModes[0]) {
      setCaptureMode(state.remediation.safeAlternativeModes[0]);
    } else {
      setCaptureMode("NONE");
      setUtilization(0.82);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (typeof HTMLInputElement !== "undefined" && event.target instanceof HTMLInputElement) return;
    if (
      scrollable &&
      typeof Element !== "undefined" &&
      event.target instanceof Element &&
      event.target.classList.contains("wiki-diagram-svg") &&
      (event.key === "ArrowLeft" || event.key === "ArrowRight")
    ) {
      return;
    }
    const modeIdx = ACL_CAPTURE_MODES.indexOf(captureMode);
    switch (event.key) {
      case "0":
      case "Escape":
        event.preventDefault();
        setMode("svg");
        break;
      case "ArrowRight":
        event.preventDefault();
        selectCaptureMode(ACL_CAPTURE_MODES[Math.min(3, modeIdx + 1)]!);
        break;
      case "ArrowLeft":
        event.preventDefault();
        selectCaptureMode(ACL_CAPTURE_MODES[Math.max(0, modeIdx - 1)]!);
        break;
    }
  };

  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const arrowId = `${id}-${uid}-acl-arrow`;
  const hatchId = `${id}-${uid}-acl-hatch`;
  const tankTop = 50;
  const tankH = 186;
  const pxPerGiB = tankH / ASCEND_910B3_VISIBLE_GIB;
  const startupBaseH = Number((state.startupBaseGiB * pxPerGiB).toFixed(1));
  const freeTopY = Number((tankTop + startupBaseH).toFixed(1));
  const headroomH = Number((state.headroomGiB * pxPerGiB).toFixed(1));
  const fixedH = Number((state.nonKvFixedGiB * pxPerGiB).toFixed(1));
  const kvH = Number(Math.max(0, tankH - startupBaseH - headroomH - fixedH).toFixed(1));
  const budgetY = Number((freeTopY + headroomH).toFixed(1));
  const fixedTopY = Number((budgetY + kvH).toFixed(1));
  const usableTankH = tankH - startupBaseH;
  const steadyH = Number(Math.min(usableTankH, state.steadyGraphGiB * pxPerGiB).toFixed(1));
  const totalDemandH = Number(Math.min(usableTankH, state.captureDemandGiB * pxPerGiB).toFixed(1));
  const transientH = Number(Math.max(0, totalDemandH - steadyH).toFixed(1));
  const demandEndY = Number((freeTopY + totalDemandH).toFixed(1));
  const safeCeilingY =
    safeCeilingU !== null
      ? Number(
          (
            freeTopY +
            Math.max(0, ASCEND_910B3_STARTUP_FREE_GIB - ASCEND_910B3_EXACT_TOTAL_GIB * safeCeilingU) *
              pxPerGiB
          ).toFixed(1),
        )
      : null;
  const isAtDetent =
    safeCeilingU !== null &&
    Math.abs(state.utilization - safeCeilingU) < 0.004 &&
    (detentActive || isDraggingRuler);

  const clientYToRawU = (clientY: number): number => {
    const svg = svgRef.current;
    if (!svg) return state.utilization;
    const ctm = typeof svg.getScreenCTM === "function" ? svg.getScreenCTM() : null;
    let svgY: number;
    if (ctm && ctm.d !== 0) {
      svgY = (clientY - ctm.f) / ctm.d;
    } else {
      const rect = svg.getBoundingClientRect();
      svgY = rect.height > 0 ? ((clientY - rect.top) / rect.height) * 272 : budgetY;
    }
    const headroomGiB = (svgY - freeTopY) / pxPerGiB;
    return (ASCEND_910B3_STARTUP_FREE_GIB - headroomGiB) / ASCEND_910B3_EXACT_TOTAL_GIB;
  };

  const applyDraggedU = (rawU: number) => {
    const { utilization: nextU, snapped } = snapUtilizationWithMagneticDetent(
      rawU,
      safeCeilingU,
      MIN_UTILIZATION,
      MAX_UTILIZATION,
    );
    setMode("sandbox");
    setDetentActive(snapped);
    setUtilization(nextU);
  };

  const handleRulerPointerDown = (event: PointerEvent<SVGGElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragStartRef.current = {
      clientY: event.clientY,
      startRawU: clientYToRawU(event.clientY),
      startU: state.utilization,
      moved: false,
    };
    setIsDraggingRuler(true);
  };

  const handleRulerPointerMove = (event: PointerEvent<SVGGElement>) => {
    if (!isDraggingRuler || !dragStartRef.current) return;
    event.preventDefault();
    const drag = dragStartRef.current;
    if (!drag.moved && Math.abs(event.clientY - drag.clientY) < 2) return;
    drag.moved = true;
    const deltaU = clientYToRawU(event.clientY) - drag.startRawU;
    applyDraggedU(drag.startU + deltaU);
  };

  const handleRulerPointerEnd = (event: PointerEvent<SVGGElement>) => {
    if (!isDraggingRuler) return;
    dragStartRef.current = null;
    setIsDraggingRuler(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleRulerKeyDown = (event: KeyboardEvent<SVGGElement>) => {
    const step = event.shiftKey ? 0.05 : 0.01;
    let next: number | null = null;
    if (event.key === "ArrowUp" || event.key === "ArrowRight") next = state.utilization + step;
    else if (event.key === "ArrowDown" || event.key === "ArrowLeft") next = state.utilization - step;
    else if (event.key === "Home") next = MIN_UTILIZATION;
    else if (event.key === "End") next = MAX_UTILIZATION;
    if (next !== null) {
      event.preventDefault();
      event.stopPropagation();
      const clamped = clampUtilization(next);
      setDetentActive(safeCeilingU !== null && Math.abs(clamped - safeCeilingU) < 0.004);
      selectUtilization(clamped);
    }
  };
  const isSafePreset = mode === "sandbox" && Math.abs(state.utilization - 0.82) < 0.005;
  const isOomRepro =
    mode === "sandbox" &&
    profileId === "qwen3-0.6b-oom" &&
    captureMode === "FULL_AND_PIECEWISE" &&
    Math.abs(state.utilization - 0.9) < 0.005;

  return (
    <WikiEduSandboxShell
      id={id}
      caption={caption}
      safeSvg={safeSvg}
      mode={mode}
      onToggleMode={setMode}
      scrollRef={scrollRef}
      scrollable={scrollable}
      onScroll={onScroll}
      kickerTag="交互沙盘 · 910B3 实测显存账"
      kickerTitle="ACLGraph 图捕获 × gpu_memory_utilization (u)"
      question={
        <>
          为什么把 <span className="mono">u</span> 调高到 0.90 过了试跑与分段图，却在 FULL 录图期 OOM？
        </>
      }
      toolbarLabel="ACLGraph 捕获模式、实测机型与显存利用率沙盘控制"
      onToolbarKeyDown={handleKeyDown}
      extraRootAttrs={{
        "data-profile": profileId,
        "data-capture-mode": captureMode,
        "data-oom": state.isCaptureOom ? "true" : "false",
      }}
      toolbar={
        <>
          <fieldset className="wiki-edu-btn-row" aria-label="910B3 实测模型切换">
            {ACL_HARDWARE_PROFILES.map((pid) => {
              const active = mode === "sandbox" && profileId === pid;
              return (
                <button
                  key={pid}
                  type="button"
                  className="wiki-edu-btn"
                  data-testid={`acl-profile-${pid}`}
                  aria-pressed={active}
                  style={eduBtnStyle(active, pid === "qwen3-0.6b-oom" ? "accent" : "teal")}
                  onClick={() => selectProfile(pid)}
                >
                  {HARDWARE_PROFILES[pid].shortLabel}
                </button>
              );
            })}
          </fieldset>

          <fieldset className="wiki-edu-btn-row" aria-label="捕获模式切换">
            {ACL_CAPTURE_MODES.map((m) => {
              const active = mode === "sandbox" && captureMode === m;
              return (
                <button
                  key={m}
                  type="button"
                  className="wiki-edu-btn"
                  data-testid={`acl-mode-${m}`}
                  aria-pressed={active}
                  aria-current={active ? "step" : undefined}
                  style={eduBtnStyle(active, "dark")}
                  onClick={() => selectCaptureMode(m)}
                >
                  {MODE_META[m].shortBtn}
                </button>
              );
            })}
          </fieldset>

          <fieldset className="wiki-edu-btn-row" aria-label="显存利用率 u 调节">
            <label
              htmlFor={sliderId}
              className={`wiki-edu-slider-chip${state.isCaptureOom ? " is-oom" : ""}`}
            >
              <span className="mono">{`u = ${state.utilization.toFixed(2)}`}</span>
              <input
                id={sliderId}
                type="range"
                min={82}
                max={97}
                step={1}
                value={Math.round(state.utilization * 100)}
                data-testid="acl-utilization-slider"
                aria-valuetext={`gpu-memory-utilization ${state.utilization.toFixed(2)}`}
                onPointerDown={() => setMode("sandbox")}
                onChange={(e) => selectUtilization(Number(e.target.value) / 100)}
              />
            </label>
            <button
              type="button"
              className="wiki-edu-btn"
              data-testid="acl-u-safe"
              aria-pressed={isSafePreset}
              style={eduBtnStyle(isSafePreset, "teal")}
              onClick={() => selectUtilization(0.82)}
            >
              稳妥 u=0.82
            </button>
            <button
              type="button"
              className="wiki-edu-btn"
              data-testid="acl-u-oom"
              aria-pressed={isOomRepro}
              style={eduBtnStyle(isOomRepro, "accent")}
              onClick={() => {
                setMode("sandbox");
                setProfileId("qwen3-0.6b-oom");
                setCaptureMode("FULL_AND_PIECEWISE");
                setUtilization(0.9);
              }}
            >
              复现 0.6B u=0.90 真机 OOM
            </button>
          </fieldset>
        </>
      }
      takeawayBadge={
        state.isCaptureOom ? `捕获期 OOM 触发（${state.basisTag}）` : `显存账本安全（${state.basisTag}）`
      }
      takeawayTone={state.isCaptureOom ? "danger" : "default"}
      takeaway={
        state.isCaptureOom ? (
          <>
            <strong>捕获期 OOM（{state.basisTag}）</strong>：
            <span className="mono">{`u=${state.utilization.toFixed(2)}`}</span> 下空闲余量{" "}
            <span className="mono">F−u×T</span> 仅 <strong>{`${state.headroomGiB.toFixed(2)} GiB`}</strong>
            （初始空闲 <span className="mono">F=60.57G</span>，基底 0.39G），扛不住{" "}
            <strong>{`${state.captureDemandGiB.toFixed(2)} GiB`}</strong> 录图峰值
            {state.transientOverheadGiB > 0
              ? `（稳态 ${state.steadyGraphGiB.toFixed(2)}G + 分配器/FIA 瞬时教学估算 +${state.transientOverheadGiB.toFixed(2)}G）`
              : ""}
            ，缺口 <strong>{`−${Math.abs(state.marginGiB).toFixed(2)} GiB`}</strong>。
            {state.remediation.summaryText}。
          </>
        ) : (
          <>
            <strong>{state.profileTitle}</strong>：
            <span className="mono">{`u=${state.utilization.toFixed(2)}`}</span> 划出 KV 池{" "}
            <strong>{`${state.kvPoolGiB.toFixed(2)} GiB`}</strong>，空闲余量{" "}
            <span className="mono">F−u×T</span> 为 <strong>{`${state.headroomGiB.toFixed(2)} GiB`}</strong>
            （初始空闲 <span className="mono">F=60.57G</span>）
            {state.transientOverheadGiB > 0 ? (
              <>
                {state.basisTag === "实测" ? "，真机实测通过；" : "，可容纳"}稳态{" "}
                <strong>{`${state.steadyGraphGiB.toFixed(2)} GiB`}</strong>（{state.steadyBasisTag}）+
                瞬时尖峰教学估算 <strong>{`+${state.transientOverheadGiB.toFixed(2)} GiB`}</strong> =
                估算总峰值 <strong>{`${state.captureDemandGiB.toFixed(2)} GiB`}</strong>（估算富余{" "}
                <strong>{`+${state.marginGiB.toFixed(2)} GiB`}</strong>）。
              </>
            ) : (
              <>
                可容纳 <strong>{`${state.captureDemandGiB.toFixed(2)} GiB`}</strong> 录图需求（
                {state.demandBasisTag}，富余 <strong>{`+${state.marginGiB.toFixed(2)} GiB`}</strong>）。
              </>
            )}
          </>
        )
      }
      kpi={`录图 ${state.captureDemandGiB.toFixed(2)}G / 留白 ${state.headroomGiB.toFixed(2)}G`}
      detailsSummary="查看 910B3 真机实测数据、v0.34.0 三大图路径与 207008 红线"
      detailsContent={
        <>
          <p style={{ margin: "0 0 6px" }}>
            <strong>{state.modeLabel}</strong>：{state.note}
          </p>
          <p style={{ margin: "0 0 6px" }}>
            <strong>v0.34.0 规则</strong>：除四档模式外，支持全批 <span className="mono">FULL</span> 及{" "}
            <span className="mono">ACLGraphWrapper</span> /{" "}
            <span className="mono">BreakableACLGraphWrapper</span> / <span className="mono">XliteGraph</span>{" "}
            三路径；<span className="mono">PIECEWISE</span> 与{" "}
            <span className="mono">FULL_AND_PIECEWISE</span> 保留用户{" "}
            <span className="mono">npugraph_ex</span> 逐段编译，而启用{" "}
            <span className="mono">Breakable ACLGraph</span> 时 <span className="mono">ascend_config</span>{" "}
            自动置 <span className="mono">enable_npugraph_ex=False</span>；录图占用来自空闲余量{" "}
            <span className="mono">F − u×T</span>（受缓存分配器 <span className="mono">reserved</span>{" "}
            放大）。
          </p>
          <p style={{ margin: 0 }}>
            <strong>排障提示</strong>：成功录图后日志按 <span className="mono">non_kv_memory</span> 扣{" "}
            <strong>150 MiB</strong> 冗余打印 KV 字节建议（正式参数{" "}
            <span className="mono">--kv-cache-memory-bytes</span>）；报错 <span className="mono">207008</span>{" "}
            且含 <span className="mono">stream resource</span> 表示流资源耗尽，须缩减捕获档位。
          </p>
        </>
      }
    >
      <style>{`
        .acl-desktop-svg { display: block; width: 100%; max-width: 840px; height: auto; }
        .acl-mobile-stack { display: none; }
        @container reader-main (max-width: 868px) {
          .acl-desktop-svg { display: none; }
          .acl-mobile-stack { display: flex; flex-direction: column; gap: 10px; }
        }
      `}</style>
      <div style={{ display: "flex", flexDirection: "column", gap: "10px", minWidth: 0 }}>
        <div className="acl-desktop-svg">
          <svg
            ref={svgRef}
            viewBox="0 0 840 272"
            width="840"
            height="272"
            style={{ width: "100%", maxWidth: "840px", height: "auto", display: "block" }}
            role="img"
            aria-label={`ACLGraph ${state.profileTitle} ${state.modeLabel} 执行轨道与 910B3 显存水箱对照（u=${state.utilization.toFixed(2)}）`}
          >
            <defs>
              <marker
                id={arrowId}
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto"
              >
                <path d="M0,1 L9,5 L0,9 z" fill="var(--color-kv)" />
              </marker>
              <pattern
                id={hatchId}
                width="6"
                height="6"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)"
              >
                <rect
                  width="6"
                  height="6"
                  fill={state.isCaptureOom ? "var(--color-accent-soft)" : "var(--color-comm-soft)"}
                />
                <line
                  x1="0"
                  y1="0"
                  x2="0"
                  y2="6"
                  stroke={state.isCaptureOom ? "var(--color-accent)" : "var(--color-comm)"}
                  strokeWidth="2.2"
                />
              </pattern>
            </defs>

            <rect
              x="10"
              y="8"
              width="434"
              height="256"
              rx="10"
              fill="var(--color-surface)"
              stroke="var(--color-line)"
              strokeWidth="1.4"
            />
            <text x="26" y="32" fontSize="13" fontWeight="700" fill="var(--color-ink)">
              ① 执行轨道：算子下发 vs 图重放
            </text>
            <text x="430" y="32" textAnchor="end" fontSize="12" fontWeight="700" fill="var(--color-token)">
              {state.speedBadge}
            </text>

            <text x="26" y="62" fontSize="12" fontWeight="700" fill="var(--color-ink)">
              纯 Decode 步
            </text>
            <text x="430" y="62" textAnchor="end" fontSize="12" fill="var(--color-ink-muted)">
              {execPathShortLabel(state.decodePath)}
            </text>
            {renderSvgExecLane(state.decodePath, 70, arrowId)}

            <text x="26" y="142" fontSize="12" fontWeight="700" fill="var(--color-ink)">
              混合 / Prefill 步
            </text>
            <text x="430" y="142" textAnchor="end" fontSize="12" fill="var(--color-ink-muted)">
              {execPathShortLabel(state.mixedPath)}
            </text>
            {renderSvgExecLane(state.mixedPath, 150, arrowId)}

            <text x="26" y="220" fontSize="12" fill="var(--color-ink-muted)">
              v0.34.0 保留逐段 npugraph_ex · Breakable 自动关闭
            </text>
            <text x="26" y="242" fontSize="12" fill="var(--color-ink-muted)">
              默认上限 min(seqs×query, 512) · 流超限报 207008
            </text>

            <rect
              x="456"
              y="8"
              width="374"
              height="256"
              rx="10"
              fill={state.isCaptureOom ? "var(--color-accent-soft)" : "var(--color-surface)"}
              stroke={state.isCaptureOom ? "var(--color-accent)" : "var(--color-line)"}
              strokeWidth={state.isCaptureOom ? "1.8" : "1.5"}
            />
            <text x="472" y="32" fontSize="13" fontWeight="700" fill="var(--color-ink)">
              ② 910B3 水箱 (F=60.57 / T=60.96G) · 可拖拽 u 尺
            </text>

            <rect x="472" y={tankTop} width="120" height={startupBaseH} fill="var(--color-surface-sunken)" />
            <rect
              x="472"
              y={freeTopY}
              width="120"
              height={headroomH}
              fill="var(--color-surface-elevated)"
              stroke="var(--color-line)"
              strokeWidth="1.2"
            />
            <rect
              x="472"
              y={budgetY}
              width="120"
              height={kvH}
              fill="var(--color-kv-soft)"
              stroke="var(--color-kv)"
              strokeWidth="1.3"
            />
            <rect
              x="472"
              y={fixedTopY}
              width="120"
              height={fixedH}
              fill="var(--color-surface-sunken)"
              stroke="var(--color-line)"
              strokeWidth="1.2"
            />
            <rect
              x="472"
              y={tankTop}
              width="120"
              height={tankH}
              rx="6"
              fill="none"
              stroke={state.isCaptureOom ? "var(--color-accent)" : "var(--color-line-strong)"}
              strokeWidth="1.6"
            />

            <text
              x="532"
              y={Math.round(budgetY + kvH / 2 - 4)}
              textAnchor="middle"
              fontSize="12"
              fontWeight="700"
              fill="var(--color-ink)"
            >
              KV 缓存池
            </text>
            <text
              x="532"
              y={Math.round(budgetY + kvH / 2 + 14)}
              textAnchor="middle"
              fontSize="12"
              fontWeight="700"
              fill="var(--color-kv-ink)"
            >
              {`${state.kvPoolGiB.toFixed(2)} GiB`}
            </text>
            {fixedH >= 24 ? (
              <text
                x="532"
                y={Math.round(fixedTopY + fixedH / 2 + 4)}
                textAnchor="middle"
                fontSize="12"
                fontWeight="700"
                fill="var(--color-ink-muted)"
              >
                {`非 KV ${state.nonKvFixedGiB.toFixed(2)}G`}
              </text>
            ) : (
              <text
                x="532"
                y="254"
                textAnchor="middle"
                fontSize="12"
                fontWeight="700"
                fill="var(--color-ink-muted)"
              >
                {`非 KV ${state.nonKvFixedGiB.toFixed(2)}G`}
              </text>
            )}

            <rect
              x="608"
              y={tankTop}
              width="38"
              height={tankH}
              rx="5"
              fill="var(--color-surface-elevated)"
              stroke="var(--color-line)"
              strokeWidth="1.2"
            />
            {steadyH > 0 && (
              <rect
                x="608"
                y={freeTopY}
                width="38"
                height={steadyH}
                rx="3"
                fill={state.isCaptureOom ? "var(--color-accent)" : "var(--color-comm)"}
                stroke={state.isCaptureOom ? "var(--color-accent)" : "var(--color-comm)"}
              />
            )}
            {transientH > 0 && (
              <rect
                x="608"
                y={freeTopY + steadyH}
                width="38"
                height={transientH}
                fill={`url(#${hatchId})`}
                stroke={state.isCaptureOom ? "var(--color-accent)" : "var(--color-comm)"}
                strokeWidth="1.1"
                strokeDasharray="3 2"
              />
            )}
            {state.isCaptureOom && demandEndY > budgetY && (
              <rect
                x="472"
                y={budgetY}
                width="174"
                height={Math.max(4, demandEndY - budgetY)}
                rx="3"
                className="wiki-tank-oom-tension"
                fill="var(--color-accent)"
                fillOpacity="0.18"
                stroke="var(--color-accent)"
                strokeWidth="1.2"
                strokeDasharray="3 2"
              />
            )}
            {safeCeilingY !== null && (
              <g>
                <line
                  x1="466"
                  y1={safeCeilingY}
                  x2="650"
                  y2={safeCeilingY}
                  stroke="var(--color-reader-accent)"
                  strokeWidth={isAtDetent ? "1.6" : "1.1"}
                  strokeDasharray="2 3"
                  opacity={isDraggingRuler || isAtDetent ? 0.95 : 0.6}
                />
                <polygon
                  points={`464,${safeCeilingY} 469,${safeCeilingY - 4} 474,${safeCeilingY} 469,${safeCeilingY + 4}`}
                  fill="var(--color-reader-accent)"
                  opacity={isDraggingRuler || isAtDetent ? 1 : 0.72}
                />
              </g>
            )}
            {totalDemandH > 0 && (
              <line
                x1="604"
                y1={demandEndY}
                x2="652"
                y2={demandEndY}
                stroke="var(--color-ink)"
                strokeWidth="1.5"
              />
            )}

            <g
              className="wiki-tank-drag-handle"
              role="slider"
              tabIndex={0}
              data-testid="acl-u-drag-handle"
              data-dragging={isDraggingRuler ? "true" : "false"}
              data-detent={isAtDetent ? "true" : "false"}
              data-tension={state.isCaptureOom ? "true" : "false"}
              aria-label="直接上下拖拽调节显存利用率 u 水位切割尺"
              aria-orientation="vertical"
              aria-valuemin={MIN_UTILIZATION}
              aria-valuemax={MAX_UTILIZATION}
              aria-valuenow={state.utilization}
              aria-valuetext={`u=${state.utilization.toFixed(2)}${state.isCaptureOom ? "，已刺破录图安全线 OOM" : isAtDetent ? "，已磁吸至安全上限卡点" : ""}`}
              onPointerDown={handleRulerPointerDown}
              onPointerMove={handleRulerPointerMove}
              onPointerUp={handleRulerPointerEnd}
              onPointerCancel={handleRulerPointerEnd}
              onKeyDown={handleRulerKeyDown}
            >
              <rect x="462" y={budgetY - 12} width="194" height="24" fill="transparent" />
              <line
                x1="466"
                y1={budgetY}
                x2="654"
                y2={budgetY}
                stroke={
                  isAtDetent && !state.isCaptureOom ? "var(--color-reader-accent)" : "var(--color-accent)"
                }
                strokeWidth={isDraggingRuler || state.isCaptureOom ? "2.6" : "2"}
                strokeDasharray={state.isCaptureOom ? undefined : "5 3"}
              />
              <rect
                className="wiki-tank-handle-pill"
                x="488"
                y={budgetY - 11}
                width="88"
                height="22"
                rx="11"
                fill={
                  state.isCaptureOom
                    ? "var(--color-accent)"
                    : isAtDetent
                      ? "var(--color-reader-accent)"
                      : "var(--color-surface-elevated)"
                }
                stroke={
                  state.isCaptureOom
                    ? "var(--color-surface-elevated)"
                    : isAtDetent
                      ? "var(--color-surface-elevated)"
                      : "var(--color-accent)"
                }
                strokeWidth="1.5"
              />
              <text
                x="532"
                y={budgetY + 4}
                textAnchor="middle"
                fontSize="12"
                fontWeight="700"
                fill={state.isCaptureOom || isAtDetent ? "var(--color-ink-inverse)" : "var(--color-ink)"}
              >
                {`↕ u=${state.utilization.toFixed(2)}`}
              </text>
            </g>

            <text x="662" y="68" fontSize="12" fontWeight="700" fill="var(--color-ink)">
              {`余量 F−uT：${state.headroomGiB.toFixed(2)} GiB`}
            </text>
            <text x="662" y="102" fontSize="12" fontWeight="700" fill="var(--color-comm-ink)">
              {`稳态：${state.steadyGraphGiB.toFixed(2)}G（${state.steadyBasisTag}）`}
            </text>
            <text
              x="662"
              y="130"
              fontSize="12"
              fill={state.transientOverheadGiB > 0 ? "var(--color-accent)" : "var(--color-ink-muted)"}
            >
              {state.transientOverheadGiB > 0
                ? `瞬时估算：+${state.transientOverheadGiB.toFixed(2)}G`
                : "瞬时尖峰：未叠加"}
            </text>
            <text
              x="662"
              y="164"
              fontSize="12"
              fontWeight="700"
              fill={state.isCaptureOom ? "var(--color-accent)" : "var(--color-token)"}
            >
              {state.isCaptureOom
                ? `${state.basisTag === "实测" ? "实测缺口" : "估算缺口"} −${Math.abs(state.marginGiB).toFixed(2)} GiB`
                : `${state.demandBasisTag === "实测" || state.demandBasisTag === "无捕获" ? "富余" : "估算富余"} +${state.marginGiB.toFixed(2)} GiB`}
            </text>
            <text x="662" y="198" fontSize="12" fill="var(--color-accent)" fontWeight="700">
              {`预算 u=${state.utilization.toFixed(2)} (${state.budgetGiB.toFixed(2)}G)`}
            </text>
            <text
              x="662"
              y="232"
              fontSize="12"
              fontWeight={state.isCaptureOom || isAtDetent ? "700" : "500"}
              fill={
                state.isCaptureOom
                  ? "var(--color-accent)"
                  : isAtDetent
                    ? "var(--color-reader-accent)"
                    : "var(--color-ink-muted)"
              }
            >
              {state.isCaptureOom
                ? "状态：侧尺刺破预算线!"
                : isAtDetent && safeCeilingU !== null
                  ? `估算卡点：磁吸上限 ${safeCeilingU.toFixed(2)}`
                  : `口径：${state.basisTag}（基底 0.39G）`}
            </text>
          </svg>
        </div>

        <div className="acl-mobile-stack" data-testid="acl-mobile-stack">
          <div className="wiki-edu-dual-grid">
            <div className="wiki-edu-panel">
              <div className="wiki-edu-panel-head">
                <span className="wiki-edu-panel-title">① 执行轨道（{state.modeLabel}）</span>
                <span className="wiki-edu-badge is-good">{state.speedBadge}</span>
              </div>
              <div className="wiki-edu-metrics">
                <div className="wiki-edu-metric-row">
                  <span className="wiki-edu-metric-label">纯 Decode 步</span>
                  <span className="wiki-edu-metric-val">{execPathShortLabel(state.decodePath)}</span>
                </div>
                <div className="wiki-edu-metric-row">
                  <span className="wiki-edu-metric-label">混合 / Prefill 步</span>
                  <span className="wiki-edu-metric-val">{execPathShortLabel(state.mixedPath)}</span>
                </div>
              </div>
            </div>

            <div className={`wiki-edu-panel${state.isCaptureOom ? " is-oom" : ""}`}>
              <div className="wiki-edu-panel-head">
                <span className="wiki-edu-panel-title">② 910B3 水箱（F=60.57 / T=60.96G）</span>
                <span className={`wiki-edu-badge ${state.isCaptureOom ? "is-bad" : "is-good"}`}>
                  {`u=${state.utilization.toFixed(2)}`}
                </span>
              </div>
              <div className="wiki-edu-metrics">
                <div className="wiki-edu-metric-row">
                  <span className="wiki-edu-metric-label">余量 F−uT</span>
                  <span className="wiki-edu-metric-val">{`${state.headroomGiB.toFixed(2)} GiB`}</span>
                </div>
                <div className="wiki-edu-metric-row">
                  <span className="wiki-edu-metric-label">{`稳态图显存（${state.steadyBasisTag}）`}</span>
                  <span className="wiki-edu-metric-val">{`${state.steadyGraphGiB.toFixed(2)} GiB`}</span>
                </div>
                <div className="wiki-edu-metric-row">
                  <span className="wiki-edu-metric-label">瞬时估算</span>
                  <span className="wiki-edu-metric-val">
                    {state.transientOverheadGiB > 0
                      ? `+${state.transientOverheadGiB.toFixed(2)} GiB`
                      : "未叠加"}
                  </span>
                </div>
                <div className="wiki-edu-metric-row">
                  <span className="wiki-edu-metric-label">
                    {state.isCaptureOom
                      ? state.basisTag === "实测"
                        ? "实测缺口"
                        : "估算缺口"
                      : state.demandBasisTag === "实测" || state.demandBasisTag === "无捕获"
                        ? "富余"
                        : "估算富余"}
                  </span>
                  <span className="wiki-edu-metric-val">
                    {state.isCaptureOom
                      ? `−${Math.abs(state.marginGiB).toFixed(2)} GiB`
                      : `+${state.marginGiB.toFixed(2)} GiB`}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {state.isCaptureOom && (
          <button
            type="button"
            className="wiki-edu-fix-btn"
            data-testid="acl-apply-remediation"
            style={{
              background: "var(--color-accent)",
              borderColor: "var(--color-accent)",
              color: "var(--color-ink-inverse)",
            }}
            onClick={applySafeRemediation}
          >
            {state.remediation.maxSafeUtilization !== null
              ? `一键调到安全水位 u = ${state.remediation.maxSafeUtilization.toFixed(2)}`
              : state.remediation.summaryText}
          </button>
        )}
      </div>
    </WikiEduSandboxShell>
  );
}
