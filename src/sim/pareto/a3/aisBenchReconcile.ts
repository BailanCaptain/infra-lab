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
import { fnv1a64Hex } from "./workbenchV2Deployment";

export interface RoleDeploymentFingerprint {
  readonly role: PoolRole;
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
  readonly cardId?: string;
  readonly version?: string;
  readonly totalDeviceGiB?: number;
  readonly weightRevision?: string | null;
  readonly workloadSummary?: string;
  readonly weightPrecision: string;
  readonly kvCacheDtype: string;
  readonly cudagraphMode: string;
  readonly weightNzMode: number;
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

function describeDeploymentMismatch(a: Context, b: Context): string {
  const pa = a.deploymentParams;
  const pb = b.deploymentParams;
  if (!pa || !pb) {
    return `导入时部署配置（${a.deploymentSummary ?? a.topology}）与当前运行推演拓扑（${b.deploymentSummary ?? b.topology}）不一致`;
  }
  const diffA: string[] = [];
  const diffB: string[] = [];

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
    if (shapeDiff) {
      diffA.push(formatRoleSummary(ra));
      diffB.push(formatRoleSummary(rb));
    } else {
      const label = roleKey === "prefill" ? "Prefill" : roleKey === "decode" ? "Decode" : "混部";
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
  if (
    pa.totalDeviceGiB !== undefined &&
    pb.totalDeviceGiB !== undefined &&
    Math.abs(pa.totalDeviceGiB - pb.totalDeviceGiB) > 1e-2
  ) {
    diffA.push(`显存 ${pa.totalDeviceGiB} GiB`);
    diffB.push(`显存 ${pb.totalDeviceGiB} GiB`);
  }
  if ((pa.weightRevision ?? null) !== (pb.weightRevision ?? null)) {
    diffA.push(`权重版本 ${pa.weightRevision ?? "默认"}`);
    diffB.push(`权重版本 ${pb.weightRevision ?? "默认"}`);
  }
  if (pa.workloadSummary && pb.workloadSummary && pa.workloadSummary !== pb.workloadSummary) {
    diffA.push(`负载长度 ${pa.workloadSummary}`);
    diffB.push(`负载长度 ${pb.workloadSummary}`);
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
  jobsOverride?: readonly { readonly input: number; readonly output: number }[],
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
    const numSpecTokens = c.numSpecTokens ?? s.numSpecTokens ?? 0;
    const allowLongMaxModelLen = Boolean(c.allowLongMaxModelLen || s.allowLongMaxModelLen);
    return {
      role: r.role,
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
  const payload: DeploymentFingerprintPayload = {
    topology: c.topology,
    cardId: c.cardId,
    version: c.version,
    totalDeviceGiB: Number(report.hardware.hbmGiB.toFixed(2)),
    weightRevision: c.weightRevision ?? report.model.weightRevision ?? null,
    workloadSummary,
    weightPrecision: c.weightPrecision,
    kvCacheDtype: c.kvCacheDtype,
    cudagraphMode: c.enforceEager ? "NONE" : c.cudagraphMode,
    weightNzMode: c.weightNzMode,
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

  // Holistic per-role match: all declared role-level constraints must hold on the SAME role instance.
  if (
    !hadFieldMismatch &&
    constraints.length >= 2 &&
    !roles.some((r) => constraints.every((chk) => chk.matches(r)))
  ) {
    const summary = constraints.map((c) => `${c.label}=${c.declared}`).join("、");
    issues.push(`部署参数组合（${summary}）无法整体匹配当前任一角色实例`);
  }

  const rawCard = meta.card_id ?? meta.cardId ?? meta.hardware;
  if (typeof rawCard === "string" && rawCard.trim() && params.cardId) {
    const normalizedCard = normalizeAscendCalcCardAlias(rawCard) ?? rawCard.trim().toLowerCase();
    if (normalizedCard !== params.cardId.toLowerCase()) {
      issues.push(`硬件卡型 ${rawCard} 与当前部署（${params.cardId}）不同`);
    }
  }

  const rawVersion = meta.vllm_ascend_version ?? meta.version;
  if (typeof rawVersion === "string" && rawVersion.trim() && params.version) {
    if (rawVersion.trim().toLowerCase() !== params.version.toLowerCase()) {
      issues.push(`vLLM-Ascend 版本 ${rawVersion} 与当前部署（${params.version}）不同`);
    }
  }

  const rawDeviceGiB = finiteNumber(meta.total_device_gib ?? meta.totalDeviceGiB ?? meta.hbm_gib);
  if (
    rawDeviceGiB !== null &&
    params.totalDeviceGiB !== undefined &&
    Math.abs(rawDeviceGiB - params.totalDeviceGiB) > 0.05
  ) {
    issues.push(`可见显存 ${rawDeviceGiB} GiB 与当前部署（${params.totalDeviceGiB} GiB）不同`);
  }

  const rawWeightRev = meta.weight_revision ?? meta.weightRevision;
  if (typeof rawWeightRev === "string" && rawWeightRev.trim() && params.weightRevision) {
    if (rawWeightRev.trim() !== params.weightRevision) {
      issues.push(`权重版本 ${rawWeightRev} 与当前部署（${params.weightRevision}）不同`);
    }
  }

  const rawPrecision = meta.precision ?? meta.weight_precision ?? meta.weightPrecision;
  if (typeof rawPrecision === "string" && rawPrecision.trim()) {
    const norm = normalizeWeightPrecisionAlias(rawPrecision) ?? rawPrecision.trim().toLowerCase();
    if (norm !== params.weightPrecision.toLowerCase()) {
      issues.push(`权重精度 ${rawPrecision} 与当前部署（${params.weightPrecision}）不同`);
    }
  }

  const rawKvDtype = meta.kv_cache_dtype ?? meta.kvCacheDtype;
  if (typeof rawKvDtype === "string" && rawKvDtype.trim()) {
    const norm = rawKvDtype.trim().toLowerCase();
    if (norm !== params.kvCacheDtype.toLowerCase()) {
      issues.push(`KV 缓存类型 ${rawKvDtype} 与当前部署（${params.kvCacheDtype}）不同`);
    }
  }

  const rawCudagraph = meta.cudagraph_mode ?? meta.cudagraphMode;
  if (typeof rawCudagraph === "string" && rawCudagraph.trim()) {
    if (rawCudagraph.trim().toUpperCase() !== params.cudagraphMode.toUpperCase()) {
      issues.push(`cudagraph_mode ${rawCudagraph} 与当前部署（${params.cudagraphMode}）不同`);
    }
  }

  const rawNz = finiteNumber(meta.weight_nz_mode ?? meta.weightNzMode);
  if (rawNz !== null && rawNz !== params.weightNzMode) {
    issues.push(`weight_nz_mode ${rawNz} 与当前部署（${params.weightNzMode}）不同`);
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
