import { type DeployPlanReport, sanitizeSpeculativeConfigRecord } from "../../sim/modelspec/deployCalculator";
import type { PdDeployPlanReport } from "../../sim/modelspec/pdDeployCalculator";
import {
  hasSpeculativeConfigCredential,
  sanitizeDiagnosticBlockerReasonFast,
} from "../../sim/shared/fastCredentialRedactor";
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

export function safeWeightRevision(raw: string | null | undefined): string | undefined {
  const value = raw?.trim();
  return value && /^[A-Za-z0-9._-]{1,128}$/.test(value) ? value : undefined;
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
  if (revision) next.set("weightRev", revision);
  const spec = safeSpeculativeConfig((d ?? s).speculativeConfig);
  if (spec) {
    next.set("specConfig", JSON.stringify(spec));
    if (typeof spec.method === "string" && /^[a-z0-9_-]{1,32}$/i.test(spec.method)) {
      next.set("specMethod", spec.method);
    }
  }
  if (pd) {
    writePool(next, "d.", pd.decodePlan);
    next.set("topology", "pd");
    next.set("pool", options.selectedPool ?? "prefill");
    next.set("pCount", String(pd.clusterTotals.prefillInstances));
    next.set("dCount", String(pd.clusterTotals.decodeInstances));
    const connector = options.connector?.trim();
    next.set("connector", connector && /^[A-Za-z0-9._-]{1,64}$/.test(connector) ? connector : pd.connector);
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
  if (options.blockers?.length) {
    const blockers = options.blockers
      .slice(0, 8)
      .map((reason) => sanitizeDiagnosticBlockerReasonFast(reason, 160) || "工作台导出条件未满足");
    next.set("wb.blockers", JSON.stringify(blockers));
  }
}
