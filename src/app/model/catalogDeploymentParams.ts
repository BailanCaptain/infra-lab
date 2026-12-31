import { type DeployPlanReport, sanitizeSpeculativeConfigRecord } from "../../sim/modelspec/deployCalculator";
import type { PdDeployPlanReport } from "../../sim/modelspec/pdDeployCalculator";
import {
  hasSpeculativeConfigCredential,
  sanitizeDiagnosticBlockerReasonFast,
  sanitizeDiagnosticConnectorLabel,
} from "../../sim/shared/fastCredentialRedactor";
import { safeUrlConnector } from "./catalogConnector";
import { safeWeightRevision } from "./catalogContext";
import { sanitizeAnchor } from "./experienceFrameLite";

export const MAX_CATALOG_WORKBENCH_URL_CHARS = 3600;
export const MAX_CUSTOM_CONFIG_BYTES = 1024 * 1024;

export function copySafeWikiContextParams(target: URLSearchParams, source?: URLSearchParams): void {
  if (!source) return;
  const fromPage = source.get("fromPage")?.trim();
  if (fromPage && /^[a-z0-9][a-z0-9-_]{0,127}$/i.test(fromPage)) target.set("fromPage", fromPage);
  const fromAnchor = sanitizeAnchor(source.get("fromAnchor"));
  if (fromAnchor && !/[\r\n\0/\\]/.test(fromAnchor)) target.set("fromAnchor", fromAnchor);
}

/** The active plan drives the diagram. Keep both pools for links back to the workbench and hardware. */
export type CatalogPlan = DeployPlanReport & {
  readonly pdPlan?: PdDeployPlanReport;
  readonly selectedPool?: "prefill" | "decode";
};

/** A solved P/D report only contains supported connectors. Retain the requested one for diagnostics. */
export function deploymentDiagnostics(connector?: string | null, blockers?: readonly string[]) {
  const unsupported = blockers
    ?.map((reason) => /^不支持的 P\/D KV 连接器 "([^"]+)"/.exec(reason)?.[1])
    .find(Boolean);
  const requested = connector?.trim();
  const reasons = blockers?.map(
    (reason) => sanitizeDiagnosticBlockerReasonFast(reason, 240) || "工作台导出条件未满足",
  );
  return {
    rawConnector: requested
      ? safeUrlConnector(requested)
      : unsupported
        ? sanitizeDiagnosticConnectorLabel(unsupported)
        : undefined,
    exportBlockReasons: reasons?.length ? Array.from(new Set(reasons)).slice(0, 8) : undefined,
  };
}

export function safeSpeculativeConfig(raw: unknown) {
  if (hasSpeculativeConfigCredential(raw)) return undefined;
  const clean = sanitizeSpeculativeConfigRecord(raw);
  return clean && !hasSpeculativeConfigCredential(clean) ? clean : undefined;
}

function writePool(next: URLSearchParams, prefix: "" | "d.", plan: DeployPlanReport) {
  const s = plan.inputSummary;
  const values = {
    card: plan.card.id,
    precision: s.weightPrecision,
    tp: s.tpSize,
    pp: s.ppSize,
    dp: s.dpSize,
    dpLocal: s.dpLocalSize,
    pcp: s.pcpSize,
    dcp: s.dcpSize,
    ep: Number(s.enableEp),
    maxLen: s.maxModelLen,
    batchTokens: s.maxNumBatchedTokens,
    maxSeqs: s.maxNumSeqs,
    u: s.gpuMemoryUtilization,
    hbm: s.totalDeviceGiB,
    cudagraph: s.cudagraphMode,
    eager: Number(s.enforceEager),
    specTokens: s.numSpecTokens,
  };
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) next.set(prefix + key, String(value));
  }
  if (plan.placement.order) next.set(`${prefix}visibleDevices`, plan.placement.order.join(","));
}

/** Both directions use the same solved settings. In P/D only Decode runs speculative verification. */
export function appendDeploymentParams(
  next: URLSearchParams,
  primary: DeployPlanReport,
  pd: PdDeployPlanReport | null | undefined,
  options: {
    selectedPool?: "prefill" | "decode" | undefined;
    selectedRank?: number | undefined;
    weightRevision?: string | null | undefined;
    dynamicEplb?: boolean | undefined;
    useV2ModelRunner?: boolean | undefined;
    instanceCount?: number | undefined;
    connector?: string | null | undefined;
    pdGatewayPolicy?: string | null | undefined;
    pdGatewayApiReplicas?: number | undefined;
    payloadGiBps?: number | undefined;
    blockers?: readonly string[] | undefined;
  },
) {
  const s = primary.inputSummary;
  const d = pd?.decodePlan.inputSummary;
  writePool(next, "", primary);
  next.set("version", primary.version);
  next.set("kv", s.kvCacheDtype);
  next.set("nz", String(s.weightNzMode));
  next.set("vit", s.includeVisionEncoder ? "1" : "0");
  if (s.activationDtype) next.set("actDtype", s.activationDtype);
  if (s.userSpecifiedBlockSize) next.set("bs", String(s.requestedBlockSize));
  if (s.hcclBuffsizeMiB) next.set("hcclBuff", String(s.hcclBuffsizeMiB));
  if (s.maxCudagraphCaptureSize) next.set("graphMax", String(s.maxCudagraphCaptureSize));
  // Newer engines force V2 on. Preserve an explicit request so the workbench can still diagnose it.
  if (options.useV2ModelRunner !== undefined || s.userSpecifiedUseV2ModelRunner) {
    next.set("v2", (options.useV2ModelRunner ?? s.useV2ModelRunner) ? "1" : "0");
  }
  if (s.allowLongMaxModelLen) next.set("allowLongLen", "1");
  if (s.enableMlapo !== undefined) next.set("mlapo", s.enableMlapo ? "1" : "0");
  next.set("sharedExpertDp", s.enableSharedExpertDp || d?.enableSharedExpertDp ? "1" : "0");
  next.set("eplb", s.enableEplb || d?.enableEplb ? "1" : "0");
  next.set("dynamic", options.dynamicEplb ? "1" : "0");
  next.set("redundantExperts", String(s.numRedundantExperts ?? d?.numRedundantExperts ?? 0));
  const revision = safeWeightRevision(options.weightRevision);
  if (revision !== undefined) next.set("weightRev", revision);
  const active = d ?? s;
  const spec = active.numSpecTokens > 0 ? safeSpeculativeConfig(active.speculativeConfig) : undefined;
  if (spec) {
    next.set("specConfig", JSON.stringify(spec));
    if (typeof spec.method === "string" && /^[a-z0-9_-]{1,32}$/i.test(spec.method)) {
      next.set("specMethod", spec.method);
    }
  }
  const { rawConnector, exportBlockReasons } = deploymentDiagnostics(options.connector, options.blockers);
  if (pd) {
    writePool(next, "d.", pd.decodePlan);
    if (primary.placement.order && !pd.decodePlan.placement.order) next.set("d.visibleDevices", "");
    next.set("topology", "pd");
    next.set("pool", options.selectedPool ?? "prefill");
    next.set("pCount", String(pd.clusterTotals.prefillInstances));
    next.set("dCount", String(pd.clusterTotals.decodeInstances));
    next.set("connector", rawConnector ?? pd.connector);
    const policy = options.pdGatewayPolicy;
    if (policy === "round-robin-proxy" || policy === "motor-kv-aware") next.set("pdGatewayPolicy", policy);
    if (options.pdGatewayApiReplicas) next.set("pdGatewayApiReplicas", String(options.pdGatewayApiReplicas));
    if (options.payloadGiBps) next.set("payloadGiBps", String(options.payloadGiBps));
  } else if (options.instanceCount) {
    next.set("replicas", String(options.instanceCount));
  }
  const rank = options.selectedRank;
  if (rank !== undefined && Number.isSafeInteger(rank) && rank >= 0) {
    const active = pd && options.selectedPool === "decode" ? pd.decodePlan : primary;
    next.set("rank", String(Math.min(rank, active.fourQuestions.q2Capacity.currentTotalCards - 1)));
  }
  if (exportBlockReasons) next.set("wb.blockers", JSON.stringify(exportBlockReasons));
}
