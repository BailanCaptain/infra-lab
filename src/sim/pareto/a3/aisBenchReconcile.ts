import { GIB } from "../../modelspec/deployCalculator";
import { normalizeAscendCalcCardAlias } from "../../modelspec/deployCards";
import { normalizeWeightPrecisionAlias } from "../../modelspec/precisions";
import { diffAisBenchReports, importTelemetryFile } from "./aisBenchImport";
import { AISBENCH_STATS, STAT_METRICS, WINDOW_METRICS } from "./aisBenchMetrics";
import type {
  AisBenchPerfReport,
  Cell,
  MetricRow,
  Stat,
  StatMetric,
  WindowMetric,
  WindowRow,
} from "./aisBenchTypes";
import type { TelemetryAdapterMetadata, TelemetrySourceFormat } from "./telemetryAdapters";
import type { PoolRole } from "./workbenchContracts";
import { loadValue } from "./workbenchRuntime";
import type { RuntimeLoad } from "./workbenchSnapshots";
import type { WorkbenchDeploymentReport } from "./workbenchTrace";
import { computeModelIdentityKey, computeWorkloadIdentityKey, fnv1a64Hex } from "./workbenchV2Deployment";

export interface RoleDeploymentFingerprint {
  readonly role: PoolRole;
  readonly cardId?: string;
  readonly totalDeviceGiB?: number;
  readonly totalDeviceBytes?: number;
  readonly weightPrecision?: string;
  readonly kvCacheDtype?: string;
  readonly cudagraphMode?: string;
  readonly weightNzMode?: number;
  readonly weightRevision?: string | null;
  readonly instanceCount: number;
  readonly nodesPerInstance: number;
  readonly tpSize: number;
  readonly epSize: number;
  readonly dpSize: number;
  readonly ppSize: number;
  readonly pcpSize: number;
  readonly dcpSize: number;
  readonly maxModelLen: number;
  readonly maxNumBatchedTokens: number;
  readonly maxNumSeqs: number;
  readonly blockSizeTokens: number;
  readonly gpuMemoryUtilization: number;
  readonly enableEplb: boolean;
  readonly eplbRedundantExperts: number;
  readonly dynamicEplb: boolean;
  readonly numSpecTokens: number;
  readonly allowLongMaxModelLen: boolean;
}

export interface DeploymentFingerprintPayload {
  readonly topology: string;
  readonly modelIdentityKey?: string;
  readonly cardId?: string;
  readonly version?: string;
  readonly totalDeviceGiB?: number;
  readonly totalDeviceBytes?: number;
  readonly weightRevision?: string | null;
  readonly workloadSummary?: string;
  readonly workloadIdentityKey?: string;
  readonly weightPrecision: string;
  readonly kvCacheDtype: string;
  readonly cudagraphMode: string;
  readonly weightNzMode: number;
  readonly payloadGiBps?: number | null;
  readonly kvConnector?: string | null;
  readonly pdGatewayPolicy: string | null;
  readonly pdGatewayApiReplicas: number | null;
  readonly includeVisionEncoder?: boolean;
  readonly roles: readonly RoleDeploymentFingerprint[];
}

export interface Context {
  load: RuntimeLoad;
  model: string;
  topology: string;
  fingerprint?: string;
  deploymentSummary?: string;
  deploymentParams?: DeploymentFingerprintPayload;
}

export interface Measurement {
  report: AisBenchPerfReport;
  importedReport?: AisBenchPerfReport;
  derivedReport?: AisBenchPerfReport | null;
  name: string;
  issues: string[];
  context: Context;
  attested: boolean;
  detectedFormat?: TelemetrySourceFormat;
  telemetryMeta?: TelemetryAdapterMetadata;
}

export interface ReadMeasurementOptions {
  /** Optional baseline Prometheus `/metrics` snapshot for `before + after` diff imports. */
  readonly beforeText?: string | null;
}

function formatRoleSummary(r: RoleDeploymentFingerprint): string {
  const label = r.role === "prefill" ? "Prefill" : r.role === "decode" ? "Decode" : "混部";
  const scope = r.nodesPerInstance > 1 ? "跨机" : "单机";
  const par = [
    `DP${r.dpSize}`,
    `TP${r.tpSize}`,
    r.epSize > 1 ? `EP${r.epSize}` : null,
    r.ppSize > 1 ? `PP${r.ppSize}` : null,
    r.pcpSize > 1 ? `PCP${r.pcpSize}` : null,
    r.dcpSize > 1 ? `DCP${r.dcpSize}` : null,
  ]
    .filter(Boolean)
    .join("·");
  return `${label} ${r.instanceCount}×${scope} ${par}`;
}

function formatHbmPair(
  bytesA: number | undefined,
  bytesB: number | undefined,
  gibA: number | undefined,
  gibB: number | undefined,
): [string, string] | null {
  if (bytesA !== undefined && bytesB !== undefined) {
    if (bytesA === bytesB) return null;
    const ga = bytesA / GIB;
    const gb = bytesB / GIB;
    const digits = ga.toFixed(2) === gb.toFixed(2) ? 4 : 2;
    return [ga.toFixed(digits), gb.toFixed(digits)];
  }
  if (gibA !== undefined && gibB !== undefined && Math.abs(gibA - gibB) > 1e-6) {
    const digits = gibA.toFixed(2) === gibB.toFixed(2) ? 4 : 2;
    return [gibA.toFixed(digits), gibB.toFixed(digits)];
  }
  return null;
}

function describeDeploymentMismatch(a: Context, b: Context): string {
  const pa = a.deploymentParams;
  const pb = b.deploymentParams;
  if (!pa || !pb) {
    return `导入时部署配置（${a.deploymentSummary ?? a.topology}）与当前运行推演拓扑（${b.deploymentSummary ?? b.topology}）不一致`;
  }
  const diffA: string[] = [];
  const diffB: string[] = [];

  if (pa.modelIdentityKey && pb.modelIdentityKey && pa.modelIdentityKey !== pb.modelIdentityKey) {
    diffA.push(`模型结构 ${pa.modelIdentityKey}`);
    diffB.push(`模型结构 ${pb.modelIdentityKey}`);
  }
  const topHbmDiff = formatHbmPair(
    pa.totalDeviceBytes,
    pb.totalDeviceBytes,
    pa.totalDeviceGiB,
    pb.totalDeviceGiB,
  );

  const roleKeys = Array.from(new Set([...pa.roles.map((r) => r.role), ...pb.roles.map((r) => r.role)]));
  for (const roleKey of roleKeys) {
    const ra = pa.roles.find((r) => r.role === roleKey);
    const rb = pb.roles.find((r) => r.role === roleKey);
    if (!ra || !rb) {
      if (ra) diffA.push(formatRoleSummary(ra));
      if (rb) diffB.push(formatRoleSummary(rb));
      continue;
    }
    const shapeDiff =
      ra.instanceCount !== rb.instanceCount ||
      ra.nodesPerInstance !== rb.nodesPerInstance ||
      ra.tpSize !== rb.tpSize ||
      ra.epSize !== rb.epSize ||
      ra.dpSize !== rb.dpSize ||
      ra.ppSize !== rb.ppSize ||
      ra.pcpSize !== rb.pcpSize ||
      ra.dcpSize !== rb.dcpSize;
    const label = roleKey === "prefill" ? "Prefill" : roleKey === "decode" ? "Decode" : "混部";
    if (shapeDiff) {
      diffA.push(formatRoleSummary(ra));
      diffB.push(formatRoleSummary(rb));
    }
    if (ra.maxModelLen !== rb.maxModelLen) {
      diffA.push(`${label} max_model_len=${ra.maxModelLen}`);
      diffB.push(`${label} max_model_len=${rb.maxModelLen}`);
    }
    if (ra.maxNumBatchedTokens !== rb.maxNumBatchedTokens) {
      diffA.push(`${label} max_num_batched_tokens=${ra.maxNumBatchedTokens}`);
      diffB.push(`${label} max_num_batched_tokens=${rb.maxNumBatchedTokens}`);
    }
    if (ra.maxNumSeqs !== rb.maxNumSeqs) {
      diffA.push(`${label} max_num_seqs=${ra.maxNumSeqs}`);
      diffB.push(`${label} max_num_seqs=${rb.maxNumSeqs}`);
    }
    if (ra.blockSizeTokens !== rb.blockSizeTokens) {
      diffA.push(`${label} block_size=${ra.blockSizeTokens}`);
      diffB.push(`${label} block_size=${rb.blockSizeTokens}`);
    }
    if (ra.gpuMemoryUtilization !== rb.gpuMemoryUtilization) {
      diffA.push(`${label} gpu_memory_utilization=${ra.gpuMemoryUtilization}`);
      diffB.push(`${label} gpu_memory_utilization=${rb.gpuMemoryUtilization}`);
    }
    if (
      ra.enableEplb !== rb.enableEplb ||
      ra.eplbRedundantExperts !== rb.eplbRedundantExperts ||
      ra.dynamicEplb !== rb.dynamicEplb
    ) {
      diffA.push(
        `${label} EPLB=${ra.enableEplb ? `on+${ra.eplbRedundantExperts}${ra.dynamicEplb ? "(dyn)" : ""}` : "off"}`,
      );
      diffB.push(
        `${label} EPLB=${rb.enableEplb ? `on+${rb.eplbRedundantExperts}${rb.dynamicEplb ? "(dyn)" : ""}` : "off"}`,
      );
    }
    if (ra.numSpecTokens !== rb.numSpecTokens) {
      diffA.push(`${label} num_speculative_tokens=${ra.numSpecTokens}`);
      diffB.push(`${label} num_speculative_tokens=${rb.numSpecTokens}`);
    }
    if (ra.allowLongMaxModelLen !== rb.allowLongMaxModelLen) {
      diffA.push(`${label} allow_long_max_model_len=${ra.allowLongMaxModelLen}`);
      diffB.push(`${label} allow_long_max_model_len=${rb.allowLongMaxModelLen}`);
    }
    if (
      ra.cardId &&
      rb.cardId &&
      ra.cardId !== rb.cardId &&
      (roleKey === "decode" || pa.cardId === pb.cardId)
    ) {
      diffA.push(`${label} 硬件 ${ra.cardId}`);
      diffB.push(`${label} 硬件 ${rb.cardId}`);
    }
    const roleHbmDiff = formatHbmPair(
      ra.totalDeviceBytes,
      rb.totalDeviceBytes,
      ra.totalDeviceGiB,
      rb.totalDeviceGiB,
    );
    if (roleHbmDiff && (roleKey === "decode" || topHbmDiff === null)) {
      diffA.push(`${label} 显存 ${roleHbmDiff[0]} GiB`);
      diffB.push(`${label} 显存 ${roleHbmDiff[1]} GiB`);
    }
    if (
      ra.weightPrecision &&
      rb.weightPrecision &&
      ra.weightPrecision !== rb.weightPrecision &&
      (roleKey === "decode" || pa.weightPrecision === pb.weightPrecision)
    ) {
      diffA.push(`${label} 权重 ${ra.weightPrecision}`);
      diffB.push(`${label} 权重 ${rb.weightPrecision}`);
    }
    if (
      ra.kvCacheDtype &&
      rb.kvCacheDtype &&
      ra.kvCacheDtype !== rb.kvCacheDtype &&
      (roleKey === "decode" || pa.kvCacheDtype === pb.kvCacheDtype)
    ) {
      diffA.push(`${label} KV ${ra.kvCacheDtype}`);
      diffB.push(`${label} KV ${rb.kvCacheDtype}`);
    }
    if (
      ra.cudagraphMode &&
      rb.cudagraphMode &&
      ra.cudagraphMode !== rb.cudagraphMode &&
      (roleKey === "decode" || pa.cudagraphMode === pb.cudagraphMode)
    ) {
      diffA.push(`${label} cudagraph_mode=${ra.cudagraphMode}`);
      diffB.push(`${label} cudagraph_mode=${rb.cudagraphMode}`);
    }
    if (
      ra.weightNzMode !== undefined &&
      rb.weightNzMode !== undefined &&
      ra.weightNzMode !== rb.weightNzMode &&
      (roleKey === "decode" || pa.weightNzMode === pb.weightNzMode)
    ) {
      diffA.push(`${label} weight_nz_mode=${ra.weightNzMode}`);
      diffB.push(`${label} weight_nz_mode=${rb.weightNzMode}`);
    }
    if (
      ra.weightRevision !== undefined &&
      rb.weightRevision !== undefined &&
      (ra.weightRevision ?? null) !== (rb.weightRevision ?? null) &&
      (roleKey === "decode" || (pa.weightRevision ?? null) === (pb.weightRevision ?? null))
    ) {
      diffA.push(`${label} 权重版本 ${ra.weightRevision ?? "默认"}`);
      diffB.push(`${label} 权重版本 ${rb.weightRevision ?? "默认"}`);
    }
  }
  if (pa.cardId && pb.cardId && pa.cardId !== pb.cardId) {
    diffA.push(`硬件 ${pa.cardId}`);
    diffB.push(`硬件 ${pb.cardId}`);
  }
  if (pa.version && pb.version && pa.version !== pb.version) {
    diffA.push(`版本 ${pa.version}`);
    diffB.push(`版本 ${pb.version}`);
  }
  if (topHbmDiff) {
    diffA.push(`显存 ${topHbmDiff[0]} GiB`);
    diffB.push(`显存 ${topHbmDiff[1]} GiB`);
  }
  if ((pa.weightRevision ?? null) !== (pb.weightRevision ?? null)) {
    diffA.push(`权重版本 ${pa.weightRevision ?? "默认"}`);
    diffB.push(`权重版本 ${pb.weightRevision ?? "默认"}`);
  }
  if (pa.workloadSummary && pb.workloadSummary && pa.workloadSummary !== pb.workloadSummary) {
    diffA.push(`负载长度 ${pa.workloadSummary}`);
    diffB.push(`负载长度 ${pb.workloadSummary}`);
  } else if (
    pa.workloadIdentityKey &&
    pb.workloadIdentityKey &&
    pa.workloadIdentityKey !== pb.workloadIdentityKey
  ) {
    diffA.push(`请求序列 ${pa.workloadIdentityKey}`);
    diffB.push(`请求序列 ${pb.workloadIdentityKey}`);
  }
  if (pa.weightPrecision !== pb.weightPrecision) {
    diffA.push(`权重 ${pa.weightPrecision}`);
    diffB.push(`权重 ${pb.weightPrecision}`);
  }
  if (pa.kvCacheDtype !== pb.kvCacheDtype) {
    diffA.push(`KV ${pa.kvCacheDtype}`);
    diffB.push(`KV ${pb.kvCacheDtype}`);
  }
  if (pa.cudagraphMode !== pb.cudagraphMode) {
    diffA.push(`cudagraph_mode=${pa.cudagraphMode}`);
    diffB.push(`cudagraph_mode=${pb.cudagraphMode}`);
  }
  if (pa.weightNzMode !== pb.weightNzMode) {
    diffA.push(`weight_nz_mode=${pa.weightNzMode}`);
    diffB.push(`weight_nz_mode=${pb.weightNzMode}`);
  }
  if (pa.payloadGiBps !== undefined && pb.payloadGiBps !== undefined && pa.payloadGiBps !== pb.payloadGiBps) {
    diffA.push(`KV 传输带宽 ${pa.payloadGiBps ?? "—"} GiB/s`);
    diffB.push(`KV 传输带宽 ${pb.payloadGiBps ?? "—"} GiB/s`);
  }
  if (pa.kvConnector !== undefined && pb.kvConnector !== undefined && pa.kvConnector !== pb.kvConnector) {
    diffA.push(`KV 连接器 ${pa.kvConnector ?? "—"}`);
    diffB.push(`KV 连接器 ${pb.kvConnector ?? "—"}`);
  }
  if (pa.pdGatewayPolicy !== pb.pdGatewayPolicy) {
    diffA.push(`网关 ${pa.pdGatewayPolicy ?? "legacy-greedy"}`);
    diffB.push(`网关 ${pb.pdGatewayPolicy ?? "legacy-greedy"}`);
  }
  if (pa.pdGatewayApiReplicas !== pb.pdGatewayApiReplicas) {
    diffA.push(`网关副本 ${pa.pdGatewayApiReplicas ?? 1}`);
    diffB.push(`网关副本 ${pb.pdGatewayApiReplicas ?? 1}`);
  }
  if (Boolean(pa.includeVisionEncoder) !== Boolean(pb.includeVisionEncoder)) {
    diffA.push(pa.includeVisionEncoder ? "含视觉编码器(ViT+EC)" : "仅文本主干");
    diffB.push(pb.includeVisionEncoder ? "含视觉编码器(ViT+EC)" : "仅文本主干");
  }

  const left = diffA.length > 0 ? diffA.join(" / ") : (a.deploymentSummary ?? a.topology);
  const right = diffB.length > 0 ? diffB.join(" / ") : (b.deploymentSummary ?? b.topology);
  return `导入时部署配置（${left}）与当前运行推演拓扑（${right}）不一致`;
}

export function buildMeasurementContext(
  report: WorkbenchDeploymentReport,
  load: RuntimeLoad,
  jobsOverride?: readonly {
    readonly input: number;
    readonly output: number;
    readonly arrivalMs?: number;
    readonly cachedTokens?: number;
  }[],
): Context {
  const c = report.effectiveConfig;
  const roles: RoleDeploymentFingerprint[] = report.roles.map((r) => {
    const s = r.plan.inputSummary;
    const pcpSize = s.pcpSize ?? (r.role === "decode" ? (c.decodePcpSize ?? c.pcpSize) : c.pcpSize);
    const dcpSize = s.dcpSize ?? (r.role === "decode" ? (c.decodeDcpSize ?? c.dcpSize) : c.dcpSize);
    const epSize = r.enableEp ? (s.epWorldSize ?? r.tpSize * r.dpSize * pcpSize) : 1;
    const dynamicEplb = Boolean(r.enableEp && c.dynamicEplb);
    const enableEplb = Boolean(r.enableEp && (c.enableEplb || s.enableEplb || dynamicEplb));
    const eplbRedundantExperts = enableEplb
      ? (c.numRedundantExperts ?? c.eplbRedundantExperts ?? s.numRedundantExperts ?? 0)
      : 0;
    const numSpecTokens =
      s.numSpecTokens ??
      (r.role === "decode"
        ? (c.decodeNumSpecTokens ?? c.numSpecTokens ?? 0)
        : r.role === "prefill"
          ? 0
          : (c.numSpecTokens ?? 0));
    const allowLongMaxModelLen = Boolean(c.allowLongMaxModelLen || s.allowLongMaxModelLen);
    const roleCudagraphMode =
      r.role === "decode"
        ? c.decodeEnforceEager || s.enforceEager
          ? "NONE"
          : (s.cudagraphMode ?? c.decodeCudagraphMode ?? c.cudagraphMode)
        : c.enforceEager || s.enforceEager
          ? "NONE"
          : (s.cudagraphMode ?? c.cudagraphMode);
    return {
      role: r.role,
      cardId: r.plan.card.id,
      totalDeviceGiB: Number((r.plan.totalHbmBytes / GIB).toFixed(2)),
      totalDeviceBytes: Math.round(r.plan.totalHbmBytes),
      weightPrecision: s.weightPrecision,
      kvCacheDtype: s.kvCacheDtype,
      cudagraphMode: roleCudagraphMode,
      weightNzMode: s.weightNzMode,
      weightRevision: r.plan.quantPrecisionMap
        ? (c.weightRevision ?? report.model.weightRevision ?? null)
        : null,
      instanceCount: r.instanceCount,
      nodesPerInstance: r.nodesPerInstance,
      tpSize: r.tpSize,
      epSize,
      dpSize: r.dpSize,
      ppSize: r.ppSize,
      pcpSize,
      dcpSize,
      maxModelLen: r.maxModelLen,
      maxNumBatchedTokens: r.maxNumBatchedTokens,
      maxNumSeqs: r.maxNumSeqs,
      blockSizeTokens: r.blockSizeTokens,
      gpuMemoryUtilization: Number(r.gpuMemoryUtilization.toFixed(4)),
      enableEplb,
      eplbRedundantExperts,
      dynamicEplb,
      numSpecTokens,
      allowLongMaxModelLen,
    };
  });
  const effectiveJobs = jobsOverride ?? report.jobs;
  let minIn = Number.POSITIVE_INFINITY;
  let maxIn = 0;
  let minOut = Number.POSITIVE_INFINITY;
  let maxOut = 0;
  for (const j of effectiveJobs) {
    if (j.input < minIn) minIn = j.input;
    if (j.input > maxIn) maxIn = j.input;
    if (j.output < minOut) minOut = j.output;
    if (j.output > maxOut) maxOut = j.output;
  }
  const workloadSummary =
    effectiveJobs.length > 0
      ? `${effectiveJobs.length}req:in${minIn}-${maxIn}/out${minOut}-${maxOut}`
      : "0req";
  // Open-loop arrivals are regenerated from load.qps/seed by the sweep scheduler;
  // omit synthetic Gamma arrivalMs so Act 01 and Act 02 share the exact same key.
  const workloadIdentityKey = computeWorkloadIdentityKey(effectiveJobs, {
    includeArrivalMs: load.kind !== "open",
  });
  const payload: DeploymentFingerprintPayload = {
    topology: c.topology,
    modelIdentityKey: computeModelIdentityKey(report.model),
    cardId: c.cardId,
    version: c.version,
    totalDeviceGiB: Number(report.hardware.hbmGiB.toFixed(2)),
    totalDeviceBytes: Math.round(report.primaryPlan.totalHbmBytes),
    weightRevision: c.weightRevision ?? report.model.weightRevision ?? null,
    workloadSummary,
    workloadIdentityKey,
    weightPrecision: c.weightPrecision,
    kvCacheDtype: c.kvCacheDtype,
    cudagraphMode: c.enforceEager ? "NONE" : c.cudagraphMode,
    weightNzMode: c.weightNzMode,
    payloadGiBps: c.topology === "pd" ? Number(c.payloadGiBps.toFixed(6)) : null,
    kvConnector: c.topology === "pd" ? (c.kvConnector ?? "MooncakeConnectorV1") : null,
    pdGatewayPolicy: c.topology === "pd" ? (c.pdGatewayPolicy ?? "legacy-greedy") : null,
    pdGatewayApiReplicas: c.topology === "pd" ? Math.max(1, Math.floor(c.pdGatewayApiReplicas ?? 1)) : null,
    ...(c.includeVisionEncoder && report.model.spec.visionSpec ? { includeVisionEncoder: true } : {}),
    roles,
  };
  const fingerprint = `dep:${fnv1a64Hex(JSON.stringify(payload))}`;
  const deploymentSummary = roles.map(formatRoleSummary).join(" / ");
  return {
    load,
    model: report.model.displayName,
    topology: c.topology,
    fingerprint,
    deploymentSummary,
    deploymentParams: payload,
  };
}

function mergeDerivedWithSummaryFallback(
  importedReport: AisBenchPerfReport,
  derivedReport: AisBenchPerfReport,
): { report: AisBenchPerfReport; usedFallback: boolean } {
  let usedFallback = false;
  const sampleRows = {} as Record<StatMetric, MetricRow>;
  for (const metric of STAT_METRICS) {
    const derRow = derivedReport.sampleRows[metric];
    const impRow = importedReport.sampleRows[metric];
    const cells = {} as Record<Stat, Cell>;
    let rowUsedFallback = false;
    for (const stat of AISBENCH_STATS) {
      const derCell = derRow.cells[stat];
      const impCell = impRow.cells[stat];
      if (derCell.value !== null) {
        cells[stat] = derCell;
      } else if (impCell.value !== null) {
        cells[stat] = impCell;
        usedFallback = true;
        rowUsedFallback = true;
      } else {
        cells[stat] = derCell;
      }
    }
    sampleRows[metric] = rowUsedFallback
      ? {
          ...derRow,
          sampleCount: derRow.sampleCount ?? impRow.sampleCount,
          requestCount: derRow.requestCount ?? impRow.requestCount,
          sourceN: derRow.sourceN ?? impRow.sourceN,
          cells,
        }
      : derRow;
  }

  const totals = {} as Record<WindowMetric, WindowRow>;
  for (const metric of WINDOW_METRICS) {
    const derWin = derivedReport.totals[metric];
    const impWin = importedReport.totals[metric];
    if (derWin.scalar.value !== null) {
      totals[metric] = derWin;
    } else if (impWin.scalar.value !== null) {
      totals[metric] = impWin;
      usedFallback = true;
    } else {
      totals[metric] = derWin;
    }
  }

  if (!usedFallback) return { report: derivedReport, usedFallback: false };
  return {
    usedFallback: true,
    report: {
      ...derivedReport,
      sampleRows,
      totals,
      warnings: [...derivedReport.warnings, "部分明细指标缺失，已回退保留原导入汇总值以便对账。"],
    },
  };
}

function finiteNumber(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
}

function parseOptionalBool(v: unknown): boolean | null {
  if (typeof v === "boolean") return v;
  if (typeof v === "number" && (v === 0 || v === 1)) return v === 1;
  if (typeof v === "string") {
    const s = v.trim().toLowerCase();
    if (s === "true" || s === "1" || s === "yes") return true;
    if (s === "false" || s === "0" || s === "no") return false;
  }
  return null;
}

function normalizeGatewayPolicyToken(raw: string): string {
  const s = raw.trim().toLowerCase().replaceAll("_", "-");
  if (s === "round-robin" || s === "round-robin-proxy" || s === "rr" || s === "proxy") {
    return "round-robin-proxy";
  }
  if (s === "motor" || s === "motor-kv-aware" || s === "load-balance" || s === "mindie-motor") {
    return "motor-kv-aware";
  }
  if (s === "legacy-greedy" || s === "greedy") {
    return "legacy-greedy";
  }
  return s;
}

function checkMetadataDeploymentParams(
  meta: Record<string, unknown>,
  params: DeploymentFingerprintPayload,
  issues: string[],
) {
  const rawRole =
    typeof meta.role === "string" && meta.role.trim() !== "" ? meta.role.trim().toLowerCase() : null;
  let roles: readonly RoleDeploymentFingerprint[] = params.roles;
  if (rawRole !== null) {
    const matched = params.roles.filter((r) => r.role === rawRole);
    if (matched.length === 0) {
      issues.push(`角色 ${meta.role} 与当前部署（${params.roles.map((r) => r.role).join("/")}）不同`);
      return;
    }
    roles = matched;
  }

  interface RoleConstraint {
    readonly label: string;
    readonly declared: string;
    readonly matches: (r: RoleDeploymentFingerprint) => boolean;
  }
  const constraints: RoleConstraint[] = [];
  let hadFieldMismatch = false;

  const checkIntParam = (raw: unknown, label: string, getter: (r: RoleDeploymentFingerprint) => number) => {
    const n = finiteNumber(raw);
    if (n === null) return;
    const matches = (r: RoleDeploymentFingerprint) => getter(r) === n;
    constraints.push({ label, declared: String(n), matches });
    if (!roles.some(matches)) {
      hadFieldMismatch = true;
      const actual = Array.from(new Set(roles.map(getter))).join("/");
      issues.push(`${label} ${n} 与当前部署（${actual}）不同`);
    }
  };

  const checkFloatParam = (
    raw: unknown,
    label: string,
    getter: (r: RoleDeploymentFingerprint) => number,
    tol = 1e-4,
  ) => {
    const n = finiteNumber(raw);
    if (n === null) return;
    const matches = (r: RoleDeploymentFingerprint) => Math.abs(getter(r) - n) <= tol;
    constraints.push({ label, declared: String(n), matches });
    if (!roles.some(matches)) {
      hadFieldMismatch = true;
      const actual = Array.from(new Set(roles.map(getter))).join("/");
      issues.push(`${label} ${n} 与当前部署（${actual}）不同`);
    }
  };

  const checkBoolParam = (raw: unknown, label: string, getter: (r: RoleDeploymentFingerprint) => boolean) => {
    const b = parseOptionalBool(raw);
    if (b === null) return;
    const matches = (r: RoleDeploymentFingerprint) => getter(r) === b;
    constraints.push({ label, declared: String(b), matches });
    if (!roles.some(matches)) {
      hadFieldMismatch = true;
      const actual = Array.from(new Set(roles.map((r) => String(getter(r))))).join("/");
      issues.push(`${label} ${b} 与当前部署（${actual}）不同`);
    }
  };

  checkIntParam(
    meta.instance_count ?? meta.instances ?? meta.instanceCount,
    "instance_count",
    (r) => r.instanceCount,
  );
  checkIntParam(
    meta.nodes_per_instance ?? meta.nodes ?? meta.nodesPerInstance,
    "nodes_per_instance",
    (r) => r.nodesPerInstance,
  );
  checkIntParam(meta.tp_size ?? meta.tensor_parallel_size, "TP", (r) => r.tpSize);
  checkIntParam(meta.ep_size ?? meta.expert_parallel_size, "EP", (r) => r.epSize);
  checkIntParam(meta.dp_size ?? meta.data_parallel_size, "DP", (r) => r.dpSize);
  checkIntParam(meta.pp_size ?? meta.pipeline_parallel_size, "PP", (r) => r.ppSize);
  checkIntParam(meta.pcp_size ?? meta.prefill_context_parallel_size, "PCP", (r) => r.pcpSize);
  checkIntParam(meta.dcp_size ?? meta.decode_context_parallel_size, "DCP", (r) => r.dcpSize);
  checkIntParam(meta.max_model_len ?? meta.maxModelLen, "max_model_len", (r) => r.maxModelLen);
  checkIntParam(
    meta.max_num_batched_tokens ?? meta.maxNumBatchedTokens,
    "max_num_batched_tokens",
    (r) => r.maxNumBatchedTokens,
  );
  checkIntParam(meta.max_num_seqs ?? meta.maxNumSeqs, "max_num_seqs", (r) => r.maxNumSeqs);
  checkIntParam(
    meta.block_size ?? meta.blockSize ?? meta.blockSizeTokens,
    "block_size",
    (r) => r.blockSizeTokens,
  );
  checkFloatParam(
    meta.gpu_memory_utilization ?? meta.gpuMemoryUtilization,
    "gpu_memory_utilization",
    (r) => r.gpuMemoryUtilization,
  );
  checkBoolParam(meta.enable_eplb ?? meta.enableEplb, "enable_eplb", (r) => r.enableEplb);
  checkIntParam(
    meta.num_redundant_experts ?? meta.eplb_redundant_experts ?? meta.numRedundantExperts,
    "num_redundant_experts",
    (r) => r.eplbRedundantExperts,
  );
  checkBoolParam(meta.dynamic_eplb ?? meta.dynamicEplb, "dynamic_eplb", (r) => r.dynamicEplb);
  checkIntParam(
    meta.num_speculative_tokens ?? meta.numSpecTokens,
    "num_speculative_tokens",
    (r) => r.numSpecTokens,
  );
  checkBoolParam(
    meta.allow_long_max_model_len ?? meta.allowLongMaxModelLen,
    "allow_long_max_model_len",
    (r) => r.allowLongMaxModelLen,
  );

  const rawCard = meta.card_id ?? meta.cardId ?? meta.hardware;
  if (typeof rawCard === "string" && rawCard.trim()) {
    const normalizedCard = normalizeAscendCalcCardAlias(rawCard) ?? rawCard.trim().toLowerCase();
    const roleCards = roles
      .map((r) => r.cardId ?? params.cardId)
      .filter((v): v is string => typeof v === "string" && v.length > 0);
    if (roleCards.length > 0) {
      const matches = (r: RoleDeploymentFingerprint) => {
        const card = r.cardId ?? params.cardId;
        return typeof card === "string" && card.toLowerCase() === normalizedCard;
      };
      constraints.push({ label: "card_id", declared: rawCard.trim(), matches });
      if (!roles.some(matches)) {
        hadFieldMismatch = true;
        issues.push(`硬件卡型 ${rawCard} 与当前部署（${Array.from(new Set(roleCards)).join("/")}）不同`);
      }
    }
  }

  const rawDeviceGiB = finiteNumber(meta.total_device_gib ?? meta.totalDeviceGiB ?? meta.hbm_gib);
  if (rawDeviceGiB !== null) {
    const roleGiB = (r: RoleDeploymentFingerprint): number | undefined =>
      r.totalDeviceBytes !== undefined
        ? r.totalDeviceBytes / GIB
        : (r.totalDeviceGiB ??
          (params.totalDeviceBytes !== undefined ? params.totalDeviceBytes / GIB : params.totalDeviceGiB));
    const available = roles.map(roleGiB).filter((v): v is number => v !== undefined);
    if (available.length > 0) {
      const matches = (r: RoleDeploymentFingerprint) => {
        const actual = roleGiB(r);
        return actual !== undefined && Math.abs(actual - rawDeviceGiB) <= 0.05;
      };
      constraints.push({ label: "total_device_gib", declared: String(rawDeviceGiB), matches });
      if (!roles.some(matches)) {
        hadFieldMismatch = true;
        const actualText = Array.from(new Set(available.map((v) => `${Number(v.toFixed(2))} GiB`))).join("/");
        issues.push(`可见显存 ${rawDeviceGiB} GiB 与当前部署（${actualText}）不同`);
      }
    }
  }

  const rawWeightRev = meta.weight_revision ?? meta.weightRevision;
  if (typeof rawWeightRev === "string" && rawWeightRev.trim()) {
    const declaredRev = rawWeightRev.trim();
    const roleRevs = roles
      .map((r) => (r.weightRevision !== undefined ? r.weightRevision : (params.weightRevision ?? null)))
      .filter((v): v is string => typeof v === "string" && v.length > 0);
    if (roleRevs.length > 0) {
      const matches = (r: RoleDeploymentFingerprint) => {
        const rev = r.weightRevision !== undefined ? r.weightRevision : (params.weightRevision ?? null);
        return rev === declaredRev;
      };
      constraints.push({ label: "weight_revision", declared: declaredRev, matches });
      if (!roles.some(matches)) {
        hadFieldMismatch = true;
        issues.push(`权重版本 ${rawWeightRev} 与当前部署（${Array.from(new Set(roleRevs)).join("/")}）不同`);
      }
    }
  }

  const rawPrecision = meta.precision ?? meta.weight_precision ?? meta.weightPrecision;
  if (typeof rawPrecision === "string" && rawPrecision.trim()) {
    const norm = normalizeWeightPrecisionAlias(rawPrecision) ?? rawPrecision.trim().toLowerCase();
    const matches = (r: RoleDeploymentFingerprint) => {
      const roleRaw = r.weightPrecision ?? params.weightPrecision;
      const roleNorm = normalizeWeightPrecisionAlias(roleRaw) ?? roleRaw.trim().toLowerCase();
      return roleNorm === norm;
    };
    constraints.push({ label: "weight_precision", declared: rawPrecision.trim(), matches });
    if (!roles.some(matches)) {
      hadFieldMismatch = true;
      const actual = Array.from(new Set(roles.map((r) => r.weightPrecision ?? params.weightPrecision))).join(
        "/",
      );
      issues.push(`权重精度 ${rawPrecision} 与当前部署（${actual}）不同`);
    }
  }

  const rawKvDtype = meta.kv_cache_dtype ?? meta.kvCacheDtype;
  if (typeof rawKvDtype === "string" && rawKvDtype.trim()) {
    const norm = rawKvDtype.trim().toLowerCase();
    const matches = (r: RoleDeploymentFingerprint) =>
      (r.kvCacheDtype ?? params.kvCacheDtype).toLowerCase() === norm;
    constraints.push({ label: "kv_cache_dtype", declared: rawKvDtype.trim(), matches });
    if (!roles.some(matches)) {
      hadFieldMismatch = true;
      const actual = Array.from(new Set(roles.map((r) => r.kvCacheDtype ?? params.kvCacheDtype))).join("/");
      issues.push(`KV 缓存类型 ${rawKvDtype} 与当前部署（${actual}）不同`);
    }
  }

  const rawCudagraph = meta.cudagraph_mode ?? meta.cudagraphMode;
  if (typeof rawCudagraph === "string" && rawCudagraph.trim()) {
    const norm = rawCudagraph.trim().toUpperCase();
    const matches = (r: RoleDeploymentFingerprint) =>
      (r.cudagraphMode ?? params.cudagraphMode).toUpperCase() === norm;
    constraints.push({ label: "cudagraph_mode", declared: rawCudagraph.trim(), matches });
    if (!roles.some(matches)) {
      hadFieldMismatch = true;
      const actual = Array.from(new Set(roles.map((r) => r.cudagraphMode ?? params.cudagraphMode))).join("/");
      issues.push(`cudagraph_mode ${rawCudagraph} 与当前部署（${actual}）不同`);
    }
  }

  const rawNz = finiteNumber(meta.weight_nz_mode ?? meta.weightNzMode);
  if (rawNz !== null) {
    const matches = (r: RoleDeploymentFingerprint) => (r.weightNzMode ?? params.weightNzMode) === rawNz;
    constraints.push({ label: "weight_nz_mode", declared: String(rawNz), matches });
    if (!roles.some(matches)) {
      hadFieldMismatch = true;
      const actual = Array.from(
        new Set(roles.map((r) => String(r.weightNzMode ?? params.weightNzMode))),
      ).join("/");
      issues.push(`weight_nz_mode ${rawNz} 与当前部署（${actual}）不同`);
    }
  }

  // Holistic per-role match: all declared role-level constraints must hold on the SAME role instance.
  if (
    !hadFieldMismatch &&
    constraints.length >= 2 &&
    !roles.some((r) => constraints.every((chk) => chk.matches(r)))
  ) {
    const summary = constraints.map((c) => `${c.label}=${c.declared}`).join("、");
    issues.push(`部署参数组合（${summary}）无法整体匹配当前任一角色实例`);
  }

  const rawVersion = meta.vllm_ascend_version ?? meta.version;
  if (typeof rawVersion === "string" && rawVersion.trim() && params.version) {
    if (rawVersion.trim().toLowerCase() !== params.version.toLowerCase()) {
      issues.push(`vLLM-Ascend 版本 ${rawVersion} 与当前部署（${params.version}）不同`);
    }
  }

  const rawGateway = meta.gateway_policy ?? meta.pd_gateway_policy ?? meta.pdGatewayPolicy;
  if (typeof rawGateway === "string" && rawGateway.trim()) {
    const norm = normalizeGatewayPolicyToken(rawGateway);
    if (!params.pdGatewayPolicy || norm !== params.pdGatewayPolicy) {
      issues.push(`网关策略 ${rawGateway} 与当前部署（${params.pdGatewayPolicy ?? "无"}）不同`);
    }
  }

  const rawReplicas = finiteNumber(
    meta.gateway_api_replicas ?? meta.pd_gateway_api_replicas ?? meta.pdGatewayApiReplicas,
  );
  if (rawReplicas !== null && rawReplicas !== params.pdGatewayApiReplicas) {
    issues.push(`网关副本数 ${rawReplicas} 与当前部署（${params.pdGatewayApiReplicas ?? "无"}）不同`);
  }
}

export function readMeasurement(
  text: string,
  name: string,
  context: Context,
  attested = false,
  options?: ReadMeasurementOptions,
): Measurement {
  if (text.length > 8 * 1024 * 1024) throw Error("实测遥测文件限 8 MiB");
  const raw = text.trim().replace(/^\uFEFF/, "");
  const isJson = /^[{[]/.test(raw) || /\.json$/i.test(name);
  const root = isJson ? JSON.parse(raw) : {};
  const { importedReport, derivedReport, detectedFormat, telemetryMeta } = importTelemetryFile(raw, name, {
    slo: context.load.slo,
    beforeText: options?.beforeText ?? null,
  });
  const report = derivedReport
    ? mergeDerivedWithSummaryFallback(importedReport, derivedReport).report
    : importedReport;
  const issues: string[] = [];
  if (
    !Object.values(report.sampleRows).some((r) => Object.values(r.cells).some((c) => c.value !== null)) &&
    !Object.values(report.totals).some((t) => t.scalar.value !== null)
  ) {
    if (telemetryMeta?.prometheusCounterResets && telemetryMeta.prometheusCounterResets.length > 0) {
      throw Error(
        `Prometheus 差分检测到计数器回绕/进程重启（${telemetryMeta.prometheusCounterResets.join("、")}），无法生成有效窗口实测指标。`,
      );
    }
    throw Error(
      "未识别到有效性能指标，请检查 AISBench / vLLM Bench / msServiceProfiler / Prometheus 文件格式。",
    );
  }
  const meta = (root.metadata ?? root) as Record<string, unknown>;
  const isNonAisBenchFormat =
    detectedFormat === "vllm-bench-json" ||
    detectedFormat === "msserviceprofiler" ||
    detectedFormat === "prometheus-metrics";
  const calc =
    meta.calculator ?? (root.tool as Record<string, unknown> | undefined)?.calculator ?? root.summarizer;
  const metaWindow = meta.window as Record<string, unknown> | string | undefined;
  const window =
    (typeof metaWindow === "object" && metaWindow !== null ? metaWindow.kind : metaWindow) ?? report.stage;
  if (!isNonAisBenchFormat) {
    if (calc && calc !== "default_perf") issues.push(`计算器 ${String(calc)} 与 default_perf 不同`);
    if (!["full", "total", "all", "全程"].includes(String(window).toLowerCase()))
      issues.push(`统计窗口 ${String(window)} 与全程不同`);
    if (meta.boundary && meta.boundary !== "client")
      issues.push(`测量边界 ${String(meta.boundary)} 与客户端口径不同`);
    if (meta.quantile && meta.quantile !== "linear")
      issues.push(`分位算法 ${String(meta.quantile)} 与线性插值不同`);
  } else {
    if (report.boundary === "server") {
      issues.push(
        "测量边界为引擎侧（server），不含客户端网络与代理排队耗时，请勿与客户端口径直接做百分比偏差",
      );
    }
    if (detectedFormat === "prometheus-metrics") {
      issues.push("Prometheus 分位来自直方图桶内线性插值（非逐请求精确分位）");
      if (telemetryMeta?.prometheusSnapshotMode === "single") {
        issues.push("当前为 Prometheus 单快照自启动累计值，请提供 before + after 快照对以隔离本次压测窗口");
      }
      if (telemetryMeta?.prometheusCounterResets && telemetryMeta.prometheusCounterResets.length > 0) {
        issues.push(
          `部分 Prometheus 指标发生计数器回绕（${telemetryMeta.prometheusCounterResets.join("、")}）并已剔除`,
        );
      }
    }
  }
  const declaredModel = meta.model ?? meta.model_id ?? telemetryMeta?.model;
  if (declaredModel && String(declaredModel) !== context.model)
    issues.push(`模型 ${String(declaredModel)} 与 ${context.model} 不同`);
  if (meta.topology && meta.topology !== context.topology) issues.push("部署模式不同");
  if (context.deploymentParams) {
    checkMetadataDeploymentParams(meta, context.deploymentParams, issues);
  }
  const qps = finiteNumber(meta.qps ?? meta.request_rate ?? telemetryMeta?.requestRate);
  const declaredConc =
    meta.concurrency ?? meta.max_concurrency ?? meta.batch_size ?? telemetryMeta?.concurrency;
  const load = qps !== null && qps > 0 ? "open" : declaredConc != null ? "closed" : undefined;
  const x = load === "open" ? qps : declaredConc;
  if (load && (load !== context.load.kind || Number(x) !== loadValue(context.load)))
    issues.push("目标负载不同");
  const metaSlo = meta.slo as Record<string, unknown> | undefined;
  if (
    metaSlo &&
    ["ttftMs", "tpotMs", "e2elMs", "maxItlMs"].some(
      (k) => metaSlo[k] != null && metaSlo[k] !== context.load.slo[k as keyof RuntimeLoad["slo"]],
    )
  )
    issues.push("SLO 阈值不同");
  if (
    !attested &&
    !isNonAisBenchFormat &&
    (!calc || !load || !meta.model || !meta.boundary || !meta.quantile || !meta.topology)
  )
    issues.push("文件未声明完整口径，请核实模型、负载、客户端全程窗口与线性分位后确认");
  return {
    name,
    report,
    importedReport,
    derivedReport,
    issues,
    context,
    attested,
    ...(detectedFormat ? { detectedFormat } : {}),
    ...(telemetryMeta ? { telemetryMeta } : {}),
  };
}

/** Divide by measurement; an absent or zero reference never yields a fake percentage. */
export function reconcile(sim: AisBenchPerfReport, measured: Measurement, context: Context) {
  const issues = [...measured.issues],
    a = measured.context,
    b = context;
  if (a.fingerprint && b.fingerprint && a.fingerprint !== b.fingerprint) {
    issues.push(describeDeploymentMismatch(a, b));
  }
  if (
    a.model !== b.model ||
    a.topology !== b.topology ||
    a.load.kind !== b.load.kind ||
    loadValue(a.load) !== loadValue(b.load) ||
    JSON.stringify(a.load.slo) !== JSON.stringify(b.load.slo)
  )
    issues.push("已切换实验或负载点，请重新核对实测条件");
  if (
    sim.requestCount != null &&
    measured.report.requestCount != null &&
    sim.requestCount !== measured.report.requestCount
  )
    issues.push("请求样本量不同");
  const rows = diffAisBenchReports(measured.report, sim)
    .filter((r) => r.importedValue !== null)
    .map((r) => ({ ...r, relativeDeltaPct: issues.length ? null : r.relativeDeltaPct }));
  return { issues, rows };
}

export async function archivedMeasurement(context: Context) {
  const { ensureCorpusLoaded } = await import("./corpus");
  const { series } = await ensureCorpusLoaded();
  const s = series.find((x) => x.id === "glm53-hisparse");
  const p = s?.points.find((x) => x.concurrency === context.load.concurrency) ?? s?.points[0];
  if (!s || !p) throw Error("本地真机档案未加载");
  const data = {
    model: s.model,
    topology: "pd",
    concurrency: p.concurrency,
    window: s.window,
    summary: {
      TTFT: { Avg: p.ttftMs, N: p.requests },
      TPOT: { Avg: p.tpotMs, N: p.requests },
      output_token_throughput: p.outputTps,
    },
  };
  return readMeasurement(
    JSON.stringify(data),
    `AISBench · ${s.model} · C=${p.concurrency} · #${s.source} L${p.line}.json`,
    context,
  );
}
