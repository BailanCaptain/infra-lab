import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  Box,
  ChevronDown,
  ChevronLeft,
  TriangleAlert,
} from "lucide-react";
import { lazy, type RefObject, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { getWeightPrecisionSpec, WEIGHT_PRECISION_REGISTRY } from "@/sim/modelspec/precisions";
import { GIB } from "@/sim/modelspec/workbenchCapacity";
import { GLM52_CHALLENGE_ID } from "@/sim/pareto/a3/glm52ChallengePreset";
import type { WorkbenchConfigOverrides, WorkbenchDeploymentReport } from "@/sim/pareto/a3/trace/types";
import {
  type DeploymentDie,
  DUAL_DECODE,
  defaultDie,
  deploymentSnapshot,
  LARGE_EP,
} from "@/sim/pareto/a3/workbenchSnapshots";
import type { DeploymentPrescriptionV25 } from "@/sim/pareto/a3/workbenchV25Contracts";
import {
  formatVersionProvenanceNotice,
  formatVersionProvenanceSource,
  type VersionProvenance,
} from "@/sim/rules/versionNormalization";
import type { ToolsBackTarget } from "../../../workbenchHandoffStore";
import type { SettingsDrawerTabId } from "../../v25/shell/SettingsDrawer";
import {
  buildIsolatedPoolPatch,
  buildNativeHardwareOverlayParams,
  formatPrecisionLabel,
} from "../../workbenchDeployBridge";
import { type ExperimentActions, ExperimentMenu } from "../ExperimentMenu";
import { LoadControl, type LoadProps } from "../LoadControl";
import { HBM_CAUSAL_SEGMENT_META, type HbmCausalSegment } from "./causalHover";
import { HardwareStage } from "./HardwareStage";
import { HbmCapacityRuler } from "./HbmCapacityRuler";
import type { ModelSelection } from "./ModelImportDrawer";
import { ModelParallelTree } from "./ModelParallelTree";

const AnomalyLab = lazy(() => import("../AnomalyLab"));

const loadModelImportDrawer = () =>
  import("./ModelImportDrawer").then((m) => ({ default: m.ModelImportDrawer }));
const LazyModelImportDrawer = lazy(loadModelImportDrawer);
let EagerModelImportDrawer: typeof import("./ModelImportDrawer").ModelImportDrawer | null = null;
if (import.meta.env.MODE === "test") {
  EagerModelImportDrawer = (await import("./ModelImportDrawer")).ModelImportDrawer;
}

interface Props extends LoadProps {
  backTarget?: ToolsBackTarget;
  preserveParams?: URLSearchParams;
  connectorNote?: string | null;
  pdCmdMismatchWarning?: string | null;
  urlNotice?: string | null;
  onDismissUrlNotice?: () => void;
  versionProvenance?: VersionProvenance | null;
  initialRank?: number | null;
  initialPool?: "prefill" | "decode" | null;
  causalSegment?: HbmCausalSegment | null;
  onCausalSegmentChange?: (seg: HbmCausalSegment | null) => void;
  experiment: ExperimentActions;
  drawer: boolean;
  open: (show: boolean) => void;
  report: WorkbenchDeploymentReport;
  night: boolean;
  canRun: boolean;
  calibrated: boolean;
  needsConsent: boolean;
  conditional: boolean;
  hasDraft: boolean;
  baselineChallenge: boolean;
  trigger: RefObject<HTMLButtonElement | null>;
  prescriptions: readonly DeploymentPrescriptionV25[];
  onSelectPrescription: (rx: DeploymentPrescriptionV25) => void;
  onSwitchTopology?: (topology: "mixed" | "pd") => void;
  onPatch: (patch: WorkbenchConfigOverrides) => void;
  onImport: (input: ModelSelection) => void;
  onSettings: () => void;
  onOpenSettings?: (opts?: {
    readonly tab?: SettingsDrawerTabId;
    readonly pool?: "prefill" | "decode";
    readonly focus?: "default" | "script";
  }) => void;
  onEnter: () => void;
  onAccept: () => void;
  onRevert: () => void;
  onPromote: () => void;
}

function pickDieForInitialTarget(
  hosts: ReturnType<typeof deploymentSnapshot>["hosts"],
  initialRank?: number | null,
  initialPool?: "prefill" | "decode" | null,
): string | null {
  if (initialRank == null) return null;
  if (initialPool) {
    const poolHosts = hosts.filter((h) => h.role.role === initialPool);
    if (poolHosts.length > 0) {
      for (const h of poolHosts) {
        const hit = h.dies.find((d) => d.rank === initialRank);
        if (hit) return hit.key;
      }
      return null;
    }
  }
  for (const h of hosts) {
    const hit = h.dies.find((d) => d.rank === initialRank);
    if (hit) return hit.key;
  }
  return null;
}

export function DeploymentStage(props: Props) {
  const { report, night, onSettings, onPatch, onSwitchTopology, onEnter, calibrated, canRun } = props;
  const plan = useMemo(() => deploymentSnapshot(report, props.load), [report, props.load]);
  const [hoveredSegment, setHoveredSegment] = useState<HbmCausalSegment | null>(null);
  const [localPinnedSegment, setLocalPinnedSegment] = useState<HbmCausalSegment | null>(null);
  const pinnedSegment = props.causalSegment !== undefined ? props.causalSegment : localPinnedSegment;
  const activeCausalSegment = hoveredSegment ?? pinnedSegment;
  const togglePinSegment = (seg: HbmCausalSegment) => {
    const next = pinnedSegment === seg ? null : seg;
    if (props.onCausalSegmentChange) props.onCausalSegmentChange(next);
    else setLocalPinnedSegment(next);
  };
  const clearSpotlight = () => {
    setHoveredSegment(null);
    if (props.onCausalSegmentChange) props.onCausalSegmentChange(null);
    else setLocalPinnedSegment(null);
  };
  useEffect(() => {
    if (!pinnedSegment) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setHoveredSegment(null);
        if (props.onCausalSegmentChange) props.onCausalSegmentChange(null);
        else setLocalPinnedSegment(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pinnedSegment, props.onCausalSegmentChange]);
  const ResolvedModelImportDrawer = EagerModelImportDrawer ?? LazyModelImportDrawer;
  const [key, select] = useState(
    () => pickDieForInitialTarget(plan.hosts, props.initialRank, props.initialPool) ?? "",
  );
  const [preferredRole, setPreferredRole] = useState<"prefill" | "decode" | "mixed">(() => {
    const initialKey = pickDieForInitialTarget(plan.hosts, props.initialRank, props.initialPool);
    const initialHost = initialKey ? plan.hosts.find((h) => h.dies.some((d) => d.key === initialKey)) : null;
    return initialHost?.role.role ?? props.initialPool ?? "prefill";
  });
  const appliedInitialTargetRef = useRef(`${props.initialPool ?? ""}:${props.initialRank ?? ""}`);
  const selectDie = (die: DeploymentDie) => {
    select(die.key);
    setPreferredRole(die.role);
  };
  useEffect(() => {
    const targetSig = `${props.initialPool ?? ""}:${props.initialRank ?? ""}`;
    if (targetSig === appliedInitialTargetRef.current) return;
    appliedInitialTargetRef.current = targetSig;
    const matched = pickDieForInitialTarget(plan.hosts, props.initialRank, props.initialPool);
    if (matched) {
      select(matched);
      const matchedHost = plan.hosts.find((h) => h.dies.some((d) => d.key === matched));
      if (matchedHost) setPreferredRole(matchedHost.role.role);
    } else {
      select("");
      setPreferredRole(props.initialPool ?? "prefill");
    }
  }, [props.initialRank, props.initialPool, plan.hosts]);
  const { drawer, open } = props;
  const c = plan.config;
  const pd = c.topology === "pd";
  const roleHosts = plan.hosts.filter((h) => h.role.role === preferredRole);
  const scopedHosts = roleHosts.length > 0 ? roleHosts : plan.hosts;
  const host = scopedHosts.find((h) => h.dies.some((d) => d.key === key)) ?? scopedHosts[0];
  const selected = host && (host.dies.find((d) => d.key === key) ?? defaultDie(host));
  const other = plan.hosts.find((h) => h.role !== host?.role);
  const block = !report.canBoot;
  const blocked = !canRun && !calibrated;
  const prefillRole = report.roles.find((r) => r.role === "prefill");
  const decode = report.roles.find((r) => r.role === "decode");
  const prefillInstanceCount = prefillRole?.instanceCount ?? c.prefillInstances;
  const decodeInstanceCount = decode?.instanceCount ?? c.decodeInstances;
  const selectedPoolFor3d: "prefill" | "decode" | undefined = pd
    ? host?.role.role === "decode"
      ? "decode"
      : "prefill"
    : undefined;
  const activeSettingsPool: "prefill" | "decode" = host?.role.role === "decode" ? "decode" : "prefill";
  const openDrawer = (opts?: {
    readonly tab?: SettingsDrawerTabId;
    readonly pool?: "prefill" | "decode";
    readonly focus?: "default" | "script";
  }) => {
    if (props.onOpenSettings) {
      props.onOpenSettings({ pool: activeSettingsPool, ...opts });
    } else {
      onSettings();
    }
  };
  const hardware3dQuery = useMemo(
    () =>
      buildNativeHardwareOverlayParams(report, {
        preserveParams: props.preserveParams,
        selectedPool: selectedPoolFor3d,
        selectedRank: selected?.rank,
      }),
    [report, props.preserveParams, selectedPoolFor3d, selected?.rank],
  );
  const modelCatalogHref = useMemo(() => {
    const p = new URLSearchParams();
    p.set("catalog", "1");
    if (report.model.id === GLM52_CHALLENGE_ID) {
      p.set("id", "glm-5.4");
    } else if (!report.model.source.rawConfigJson && report.model.id !== "custom-hf-config") {
      p.set("id", report.model.id);
    }
    p.set("card", c.cardId);
    p.set("precision", c.weightPrecision);
    if (c.kvCacheDtype !== "auto") p.set("kv", c.kvCacheDtype);
    p.set("tp", String(c.tpSize));
    if (c.ppSize > 1) p.set("pp", String(c.ppSize));
    if (c.dpSize > 1) p.set("dp", String(c.dpSize));
    if (c.dpLocalSize !== undefined) p.set("dpLocal", String(c.dpLocalSize));
    if (c.pcpSize > 1) p.set("pcp", String(c.pcpSize));
    if (c.dcpSize > 1) p.set("dcp", String(c.dcpSize));
    p.set("ep", c.enableEp ? "1" : "0");
    if (c.enableSharedExpertDp) p.set("sharedExpertDp", "1");
    if (c.enableEplb) p.set("eplb", "1");
    if (c.dynamicEplb) p.set("dynamic", "1");
    if (c.numRedundantExperts !== undefined && c.numRedundantExperts > 0) {
      p.set("redundantExperts", String(c.numRedundantExperts));
    }
    if (c.enableMlapo !== undefined) p.set("mlapo", c.enableMlapo ? "1" : "0");
    p.set("maxLen", String(c.maxModelLen));
    p.set("batchTokens", String(c.maxNumBatchedTokens));
    p.set("maxSeqs", String(c.maxNumSeqs));
    p.set("u", String(Number(c.gpuMemoryUtilization.toFixed(4))));
    if (c.totalDeviceGiB !== undefined) p.set("hbm", String(Number(c.totalDeviceGiB.toFixed(4))));
    if (c.cudagraphMode) p.set("cudagraph", c.cudagraphMode);
    if (c.enforceEager) p.set("eager", "1");
    if (c.numSpecTokens !== undefined && c.numSpecTokens > 0) {
      p.set("specTokens", String(c.numSpecTokens));
    }
    if (c.includeVisionEncoder) p.set("vit", "1");
    if (c.topology === "pd") {
      p.set("topology", "pd");
      p.set("pCount", String(c.prefillInstances));
      p.set("dCount", String(c.decodeInstances));
      if (c.decodeCardId) p.set("d.card", c.decodeCardId);
      if (c.decodeWeightPrecision) p.set("d.precision", c.decodeWeightPrecision);
      if (c.decodeTpSize !== undefined) p.set("d.tp", String(c.decodeTpSize));
      if (c.decodeDpSize !== undefined) p.set("d.dp", String(c.decodeDpSize));
      if (c.decodeDpLocalSize !== undefined) p.set("d.dpLocal", String(c.decodeDpLocalSize));
      if (c.decodePpSize !== undefined) p.set("d.pp", String(c.decodePpSize));
      if (c.decodePcpSize !== undefined) p.set("d.pcp", String(c.decodePcpSize));
      if (c.decodeDcpSize !== undefined) p.set("d.dcp", String(c.decodeDcpSize));
      if (c.decodeEnableEp !== undefined) p.set("d.ep", c.decodeEnableEp ? "1" : "0");
      if (c.decodeMaxModelLen !== undefined) p.set("d.maxLen", String(c.decodeMaxModelLen));
      if (c.decodeMaxNumBatchedTokens !== undefined)
        p.set("d.batchTokens", String(c.decodeMaxNumBatchedTokens));
      if (c.decodeMaxNumSeqs !== undefined) p.set("d.maxSeqs", String(c.decodeMaxNumSeqs));
      if (c.decodeGpuMemoryUtilization !== undefined) {
        p.set("d.u", String(Number(c.decodeGpuMemoryUtilization.toFixed(4))));
      }
      if (c.decodeTotalDeviceGiB !== undefined) {
        p.set("d.hbm", String(Number(c.decodeTotalDeviceGiB.toFixed(4))));
      }
      if (c.decodeCudagraphMode) p.set("d.cudagraph", c.decodeCudagraphMode);
      if (c.decodeEnforceEager !== undefined) p.set("d.eager", c.decodeEnforceEager ? "1" : "0");
      if (c.decodeNumSpecTokens !== undefined && c.decodeNumSpecTokens > 0) {
        p.set("d.specTokens", String(c.decodeNumSpecTokens));
      } else if (c.decodeNumSpecTokens === 0 && (c.numSpecTokens ?? 0) > 0) {
        p.set("d.specTokens", "0");
      }
      const rawConnector = props.preserveParams?.get("connector")?.trim();
      const effectiveConn = rawConnector || c.kvConnector;
      if (effectiveConn && /^[A-Za-z0-9._-]{1,64}$/.test(effectiveConn)) {
        p.set("connector", effectiveConn);
      }
      if (c.pdGatewayPolicy) p.set("pdGatewayPolicy", c.pdGatewayPolicy);
      if (c.pdGatewayApiReplicas !== undefined) p.set("pdGatewayApiReplicas", String(c.pdGatewayApiReplicas));
      if (c.payloadGiBps !== undefined) p.set("payloadGiBps", String(c.payloadGiBps));
    }
    const blockers = c.exportBlockReasons ?? [];
    if (blockers.length > 0) {
      const compact = blockers.slice(0, 8).map((r) => (r.length > 160 ? `${r.slice(0, 159)}…` : r));
      const encoded = JSON.stringify(compact);
      if (encoded.length <= 1600) p.set("wb.blockers", encoded);
    }
    p.set("version", c.version);
    return `/model?${p.toString()}`;
  }, [report.model.id, report.model.source.rawConfigJson, c, props.preserveParams]);
  const visionAvailable = Boolean(report.primaryPlan.visionEncoderAvailable);
  const visionLedger = report.primaryPlan.visionEncoderLedger ?? null;
  const includeVisionEncoder = Boolean(c.includeVisionEncoder && visionAvailable);
  const isVlmTextOnly = Boolean(report.model.spec.visionConfigOmitted && !includeVisionEncoder);
  const supportVerdict =
    (report.ascendSupport?.primary?.unsupported ? report.ascendSupport.primary : null) ??
    (report.ascendSupport?.decode?.unsupported ? report.ascendSupport.decode : null) ??
    report.ascendSupport?.primary ??
    report.ascendSupport?.decode ??
    null;
  const effectiveConnectorLabel = c.kvConnector ?? props.connectorNote ?? null;
  const exportBlockerBanner =
    props.pdCmdMismatchWarning ?? report.effectiveConfig.exportBlockReasons?.[0] ?? null;
  const roofline = report.primaryPlan.roofline;
  const warningFindings = report.findings.filter((f) => f.severity === "error" || f.severity === "warning");
  const dMode =
    decode?.nodesPerInstance === 2 && decode.enableEp && decode.plan.inputSummary.epWorldSize === 32
      ? decode.tpSize === 8
        ? "dp4"
        : "dp2"
      : decode?.instanceCount === 2 && decode.tpSize === 16 && decode.dpSize === 1 && decode.enableEp
        ? "dual"
        : "custom";
  const kv = report.kvCapacity;
  const count = new Set(plan.hosts.flatMap((h) => h.dies.map((d) => `${h.id}:${d.cardIndex}`))).size;
  const pCardShort = report.primaryPlan.card.name.split(" (")[0] ?? report.primaryPlan.card.shortName;
  const dCardShort = report.decodePlan?.card.name.split(" (")[0] ?? report.decodePlan?.card.shortName;
  const isHeteroCluster = Boolean(
    pd && report.decodePlan && report.decodePlan.card.id !== report.primaryPlan.card.id,
  );
  const card = isHeteroCluster
    ? `P:${report.primaryPlan.card.shortName} + D:${report.decodePlan!.card.shortName}`
    : (pCardShort ?? host?.role.plan.card.name.split(" (")[0]);
  const cardFullTitle = isHeteroCluster ? `P:${pCardShort} + D:${dCardShort}` : (pCardShort ?? card ?? "");
  const failingHost =
    (selected && selected.capacity.budgetGap > 0 ? host : null) ??
    plan.hosts.find((h) => defaultDie(h).capacity.budgetGap > 0) ??
    host;
  const failingDie =
    failingHost && selected && failingHost.id === host?.id && selected.capacity.budgetGap > 0
      ? selected
      : failingHost
        ? defaultDie(failingHost)
        : selected;
  const failingPoolUtilPct = failingDie
    ? Math.round((failingDie.capacity.budget / Math.max(1, failingDie.capacity.hbm)) * 100)
    : Math.round(c.gpuMemoryUtilization * 100);
  const failingPoolLabel =
    pd && failingHost ? (failingHost.role.role === "decode" ? "Decode 池 " : "Prefill 池 ") : "";
  const preview = props.hasDraft;
  const withDrawer = drawer && plan.hosts.length === 1;
  const activeFamily = report.primaryPlan.card.family;
  const familyPrecisions = WEIGHT_PRECISION_REGISTRY.filter((spec) =>
    (spec.allowedFamilies as readonly string[]).includes(activeFamily),
  ).map((spec) => spec.id);
  const precisionOptions: (typeof c.weightPrecision)[] = familyPrecisions.includes(c.weightPrecision)
    ? familyPrecisions
    : [c.weightPrecision, ...familyPrecisions];
  const formatPrecisionOptionLabel = (p: typeof c.weightPrecision) =>
    getWeightPrecisionSpec(p)?.shortLabel ?? formatPrecisionLabel(p).replace(" Dynamic", "");
  const maxLenPresets = [8192, 16384, 32768, 65536, 131072];
  const maxLenOptions = maxLenPresets.includes(c.maxModelLen)
    ? maxLenPresets
    : [...maxLenPresets, c.maxModelLen].sort((a, b) => a - b);
  const memUtilPresets = [0.85, 0.9, 0.92, 0.95];
  const memUtilOptions = memUtilPresets.some((v) => Math.abs(v - c.gpuMemoryUtilization) < 1e-4)
    ? memUtilPresets
    : [...memUtilPresets, c.gpuMemoryUtilization].sort((a, b) => a - b);
  const status = props.needsConsent
    ? "需确认紧预算风险"
    : block
      ? "部署受阻 · 需先修复"
      : blocked
        ? supportVerdict?.unsupported
          ? "支持矩阵不支持 · 仅容量估算"
          : report.blockerKind === "unsupported-clock"
            ? "静态估算 · 时钟未标定"
            : "运行受阻 · 需调整配置"
        : "进入运行与性能";
  const [labOpen, setLabOpen] = useState(false);
  return (
    <section className="wb2" data-night={night} data-testid="wb2-deployment" aria-label="物理部署">
      <header className="wb2-bar" data-testid="wb25-workbench-bar">
        <div className="wb2-brand">
          {props.backTarget?.fromPage && (
            <Link
              className="wb2-back-link"
              to={{ pathname: props.backTarget.pathname, hash: props.backTarget.hash }}
              aria-label="返回章节"
              title={`返回 ${props.backTarget.fromPage}`}
              data-testid="wb2-back-to-wiki"
            >
              <ChevronLeft size={15} />
              <span>返回章节</span>
            </Link>
          )}
          <Box size={23} strokeWidth={1.45} />
          <span className="wb2-deploy-title">infra-lab · 推理工作台</span>
          <ExperimentMenu actions={props.experiment} label={pd ? "双池部署" : "单机混部"} />
          {props.conditional ? (
            <small data-testid="wb25-conditional-sim-badge">条件仿真</small>
          ) : (
            <small>推演估算</small>
          )}
        </div>
        <nav data-testid="wb25-stage-tabs" aria-label="工作台视图">
          <button type="button" aria-current="page" data-testid="wb25-tab-deploy" onClick={() => open(false)}>
            01 物理部署
          </button>
          <button type="button" disabled={blocked} onClick={onEnter} data-testid="wb25-tab-live">
            02 运行与性能
          </button>
        </nav>
        <div className="wb2-actions">
          <button type="button" aria-haspopup="dialog" className="wb2-tool" onClick={() => setLabOpen(true)}>
            <Activity size={15} />
            异常档案
          </button>
          {labOpen && (
            <Suspense
              fallback={
                <span className="wb2-sr" role="status">
                  加载中…
                </span>
              }
            >
              <AnomalyLab onClose={() => setLabOpen(false)} />
            </Suspense>
          )}
          <button
            type="button"
            data-testid="wb25-enter-live-btn"
            className="wb2-primary wb2-enter"
            disabled={blocked}
            onClick={onEnter}
          >
            {blocked && <TriangleAlert size={16} />}
            {status}
            {!blocked && <ArrowRight size={15} />}
          </button>
        </div>
      </header>
      <div className="wb2-summary">
        <fieldset className="wb2-summary-group" aria-label="模型与硬件">
          <button
            type="button"
            data-testid="wb2-model"
            aria-expanded={drawer}
            title={`${report.model.displayName}（${report.model.spec.numLayers} 层${report.model.isMoe ? " MoE" : ""}${isVlmTextOnly ? " · 仅文本主干，不含视觉编码器 ViT 显存" : ""}）`}
            onClick={() => open(!drawer)}
          >
            <span className="wb2-long wb2-prefix">模型</span>
            <span className="wb2-model-name">
              {report.model.displayName}（{report.model.spec.numLayers} 层{report.model.isMoe ? " MoE" : ""}）
            </span>
            <ChevronDown size={13} />
          </button>
          <button
            type="button"
            ref={props.trigger}
            data-testid="wb25-open-settings"
            aria-haspopup="dialog"
            title={`${cardFullTitle} · ${plan.hosts.length} 台 ${count} 卡 / ${report.rankBindings.length} Die`}
            onClick={() => openDrawer({ tab: "model", pool: activeSettingsPool })}
          >
            <span className="wb2-long wb2-prefix">硬件</span>
            {!isHeteroCluster && card?.endsWith(" A3") ? (
              <>
                <span className="wb2-long">{card.slice(0, -2)}</span>A3
              </>
            ) : (
              card
            )}{" "}
            · {plan.hosts.length}台{count}卡/{report.rankBindings.length}Die
            <ChevronDown size={13} className="wb2-caret" aria-hidden="true" />
          </button>
        </fieldset>
        <fieldset className="wb2-summary-group" aria-label="部署拓扑与显存预算">
          <div className="wb2-toggle">
            <button
              type="button"
              data-testid="wb2-mixed"
              aria-pressed={!pd}
              onClick={() => {
                if (pd) {
                  if (onSwitchTopology) onSwitchTopology("mixed");
                  else onPatch({ topology: "mixed", instanceCount: 1 });
                }
              }}
            >
              单机混部
            </button>
            <button
              type="button"
              data-testid="wb2-pd"
              aria-pressed={pd}
              onClick={() => {
                if (!pd) {
                  if (onSwitchTopology) onSwitchTopology("pd");
                  else onPatch({ topology: "pd", prefillInstances: 3, ...LARGE_EP });
                }
              }}
            >
              {pd ? (
                <>
                  <span className="wb2-long">
                    P/D 分离 {prefillInstanceCount}P+{decodeInstanceCount}D
                  </span>
                  <span className="wb2-short">
                    P/D {prefillInstanceCount}P+{decodeInstanceCount}D
                  </span>
                </>
              ) : (
                "P/D 分离"
              )}
            </button>
          </div>
          {pd && (
            <select
              aria-label="Decode 并行方案"
              value={dMode}
              onChange={(e) =>
                onPatch(
                  e.target.value === "dual"
                    ? DUAL_DECODE
                    : e.target.value === "dp4"
                      ? { ...LARGE_EP, decodeTpSize: 8, decodeDpSize: 4, decodeDpLocalSize: 2 }
                      : LARGE_EP,
                )
              }
            >
              {dMode === "custom" && <option value="custom">自定义 D 池</option>}
              <option value="dp2">DP2·TP16·EP32</option>
              <option value="dp4">DP4·TP8·EP32</option>
              <option value="dual">双实例 TP16·EP16</option>
            </select>
          )}
          <select
            aria-label="权重量化"
            value={c.weightPrecision}
            onChange={(e) => onPatch({ weightPrecision: e.target.value as typeof c.weightPrecision })}
          >
            {precisionOptions.map((p) => (
              <option key={p} value={p}>
                {formatPrecisionOptionLabel(p)}
              </option>
            ))}
          </select>
          <select
            aria-label="最大上下文长度"
            value={c.maxModelLen}
            onChange={(e) => onPatch({ maxModelLen: Number(e.target.value) })}
          >
            {maxLenOptions.map((n) => (
              <option key={n} value={n}>
                上下文 {n >= 1024 && n % 1024 === 0 ? `${n / 1024}K` : n.toLocaleString("en-US")}
              </option>
            ))}
          </select>
          <select
            aria-label="显存比例"
            value={
              memUtilOptions.find((v) => Math.abs(v - c.gpuMemoryUtilization) < 1e-4) ??
              c.gpuMemoryUtilization
            }
            onChange={(e) => onPatch({ gpuMemoryUtilization: Number(e.target.value) })}
          >
            {memUtilOptions.map((v) => (
              <option key={v} value={v}>
                u={v.toFixed(2)}
              </option>
            ))}
          </select>
        </fieldset>
        <div className="wb2-summary-tail">
          <fieldset className="wb2-summary-group" aria-label="业务负载与支持矩阵">
            <LoadControl load={c.load} onLoad={props.onLoad} custom={props.custom} />
            {supportVerdict && (
              <span
                className="wb2-check"
                data-testid="wb2-ascend-support-badge"
                data-unsupported={supportVerdict.unsupported ? "true" : undefined}
                data-verified={supportVerdict.state === "yes" && !supportVerdict.a2Restricted}
                title={`vLLM-Ascend ${supportVerdict.version} · ${supportVerdict.hardware} 支持矩阵：${supportVerdict.unsupported ? "含明确不支持项（仅容量推演，阻止导出部署包）" : supportVerdict.state}`}
              >
                {supportVerdict.version} ·{" "}
                {supportVerdict.unsupported
                  ? "矩阵不支持"
                  : supportVerdict.a2Restricted
                    ? "仅 A3 验证"
                    : supportVerdict.state === "yes"
                      ? "官方支持"
                      : supportVerdict.state === "experimental"
                        ? "实验支持"
                        : "未核验"}
              </span>
            )}
            {props.versionProvenance &&
              (props.versionProvenance.wasLegacyRedirect ||
                props.versionProvenance.versionSource !== "default") && (
                <span
                  className="wb2-check wb2-version-provenance"
                  data-testid="wb2-version-provenance-pill"
                  data-legacy-redirect={props.versionProvenance.wasLegacyRedirect ? "true" : undefined}
                  data-version-source={props.versionProvenance.versionSource}
                  title={
                    formatVersionProvenanceNotice(props.versionProvenance) ??
                    `版本来源：${formatVersionProvenanceSource(props.versionProvenance.versionSource)}（${props.versionProvenance.requestedVersion} → ${props.versionProvenance.effectiveVersion}）`
                  }
                >
                  {props.versionProvenance.wasLegacyRedirect
                    ? `${props.versionProvenance.requestedVersion} → ${props.versionProvenance.effectiveVersion}`
                    : `${props.versionProvenance.effectiveVersion} · ${formatVersionProvenanceSource(props.versionProvenance.versionSource)}`}
                </span>
              )}
            {c.totalDeviceGiB !== undefined && (
              <span
                className="wb2-check"
                data-testid="wb2-visible-hbm-badge"
                title="已按实机 OS 可见显存上限核算，独立于 gpu_memory_utilization"
              >
                可见 {c.totalDeviceGiB.toFixed(2)}G
              </span>
            )}
            {pd && effectiveConnectorLabel && (
              <span
                className="wb2-check"
                data-testid="wb2-connector-note"
                title={`当前生效 KV Connector：${effectiveConnectorLabel}`}
              >
                {effectiveConnectorLabel}
              </span>
            )}
          </fieldset>
          <nav className="wb2-jumps" aria-label="硬件与模型视图">
            {hardware3dQuery && (
              <Link
                className="wb2-jump"
                to={`/hardware?${hardware3dQuery}`}
                data-testid="wb2-open-3d-hardware"
                title="在 3D 硬件装机视图中查看当前物理部署拓扑"
              >
                <span className="wb2-long">3D 硬件装机视图</span>
                <span className="wb2-short">3D 装机</span>
                <ArrowUpRight size={14} aria-hidden="true" />
              </Link>
            )}
            <Link
              className="wb2-jump"
              to={modelCatalogHref}
              data-testid="wb2-open-model-catalog"
              title="在模型库与结构透视中核对当前模型规格、算子与官方支持矩阵"
            >
              <span className="wb2-long">模型库透视</span>
              <span className="wb2-short">模型库</span>
              <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
          </nav>
        </div>
      </div>
      {(isVlmTextOnly || (visionAvailable && visionLedger)) && (
        <div
          className="wb2-foot"
          role="status"
          data-testid={includeVisionEncoder ? "wb2-vlm-vision-banner" : "wb2-vlm-text-only-banner"}
        >
          {includeVisionEncoder && visionLedger ? (
            <span>
              <strong>含视觉编码器（ViT + EC-Cache 已计入）</strong>：PP-0 单 Die 增量{" "}
              <code>+{(visionLedger.totalPerRankHbmDeltaBytes / GIB).toFixed(2)} GiB</code>（ViT 权重{" "}
              <code>{(visionLedger.weightsPerRankBytes / GIB).toFixed(2)}</code> + 激活{" "}
              <code>{(visionLedger.activationPeakBytes / GIB).toFixed(2)}</code> + EC-Cache{" "}
              <code>{(visionLedger.ecCachePoolBytes / GIB).toFixed(2)} GiB</code> ·{" "}
              {visionLedger.referenceImageEdge}px ≈ {visionLedger.visualTokensPerImage} 视觉 token
              {visionLedger.epdKvToEcTransferRatio
                ? ` · EPD E→P 传输较 KV 省 ${visionLedger.epdKvToEcTransferRatio.toFixed(1)}×`
                : ""}
              {pd ? " · Decode 池跳过 ViT/EC-Cache" : ""}）。
            </span>
          ) : (
            <span>
              <strong>仅文本主干（不含视觉编码器 ViT 显存）</strong>：当前多模态模型仅按{" "}
              <code>text_config</code> 核算语言主干权重与 KV 缓存
              {visionLedger
                ? `；切换含视觉编码器将增加约 +${(visionLedger.totalPerRankHbmDeltaBytes / GIB).toFixed(2)} GiB/Die（ViT + EC-Cache）`
                : "，未计入视觉编码器（ViT）权重、图像 patch 激活与多模态特征缓存"}
              。
            </span>
          )}
          {visionAvailable && visionLedger && (
            <fieldset
              className="wb2-vlm-toggle"
              aria-label="多模态显存口径切换"
              data-testid="wb2-vlm-vit-toggle"
            >
              <button
                type="button"
                aria-pressed={!includeVisionEncoder}
                data-testid="wb2-vlm-mode-text"
                onClick={() => {
                  if (includeVisionEncoder) onPatch({ includeVisionEncoder: false });
                }}
              >
                仅文本主干
              </button>
              <button
                type="button"
                aria-pressed={includeVisionEncoder}
                data-testid="wb2-vlm-mode-vit"
                onClick={() => {
                  if (!includeVisionEncoder) onPatch({ includeVisionEncoder: true });
                }}
              >
                含视觉编码器 (ViT + EC-Cache)
              </button>
            </fieldset>
          )}
        </div>
      )}
      {(exportBlockerBanner || props.urlNotice) && (
        <div
          className="wb2-foot"
          data-warn="true"
          role="status"
          data-testid={exportBlockerBanner ? "wb2-pd-cmd-mismatch-banner" : "wb2-url-notice-banner"}
        >
          <span>{exportBlockerBanner ?? props.urlNotice}</span>
          {!exportBlockerBanner && props.onDismissUrlNotice && (
            <button type="button" onClick={props.onDismissUrlNotice}>
              知道了
            </button>
          )}
        </div>
      )}
      {host && selected ? (
        <div className="wb2-deploy" data-testid="wb2-deploy" data-causal-segment={activeCausalSegment ?? ""}>
          <ModelParallelTree
            plan={plan}
            selected={selected}
            activeSegment={activeCausalSegment}
            onHoverSegment={setHoveredSegment}
            onPick={selectDie}
            onPatch={onPatch}
            onOpenSettings={openDrawer}
          />
          <div className="wb2-stage" data-docked={withDrawer}>
            {drawer && (
              <Suspense fallback={<div className="wb2-drawer wb2-pending">正在载入模型导入器…</div>}>
                <ResolvedModelImportDrawer
                  report={report}
                  onClose={() => open(false)}
                  onSettings={() => openDrawer({ tab: "model", pool: activeSettingsPool })}
                  onImport={(input) => {
                    select("");
                    setPreferredRole("prefill");
                    props.onImport(input);
                  }}
                />
              </Suspense>
            )}
            <HardwareStage
              plan={plan}
              selected={selected}
              causalSegment={activeCausalSegment}
              onPick={selectDie}
              onPatch={onPatch}
              night={night}
            />
          </div>
          <svg className="wb2-leader" aria-hidden="true">
            <path data-leader-line="" />
            <circle r="3.5" cx="-20" data-leader-end="" />
          </svg>
          <section
            className="wb2-capacity"
            aria-label="HBM 容量核算"
            data-causal-active={activeCausalSegment ? "true" : undefined}
          >
            <div className="wb2-capacity-head">
              <h2>
                单 Die {selected.memory.hbmGiB.toFixed(1)} GiB HBM 显存分配与
                {block ? " OOM 阻断体检" : "容量核算"}
              </h2>
              <fieldset
                className="wb2-spotlight-bar"
                aria-label="显存分层聚焦模式"
                data-testid="wb2-causal-legend"
              >
                <button
                  type="button"
                  className="wb2-spot-btn"
                  data-spotlight-mode="all"
                  aria-pressed={pinnedSegment === null}
                  data-active={activeCausalSegment === null ? "true" : undefined}
                  onClick={clearSpotlight}
                >
                  全部
                </button>
                {(
                  [
                    ["weight", "wb2-weight", "常驻权重", selected.capacity.weight],
                    ["activation", "wb2-runtime", "运行时", selected.capacity.runtime],
                    ["kv", "wb2-kv", "可用 KV", selected.capacity.kv],
                    [
                      "reserve",
                      "wb2-reserve",
                      "预留",
                      Math.max(0, selected.capacity.hbm - selected.capacity.budget),
                    ],
                  ] as const
                ).map(([seg, cls, label, bytes]) => (
                  <button
                    key={seg}
                    type="button"
                    className="wb2-spot-btn"
                    data-spotlight-mode={seg}
                    data-causal-legend={seg}
                    aria-pressed={pinnedSegment === seg}
                    data-causal-active={activeCausalSegment === seg ? "true" : undefined}
                    onMouseEnter={() => setHoveredSegment(seg)}
                    onMouseLeave={() => setHoveredSegment(null)}
                    onFocus={() => setHoveredSegment(seg)}
                    onBlur={() => setHoveredSegment(null)}
                    onClick={() => togglePinSegment(seg)}
                  >
                    <i className={cls} aria-hidden="true" />
                    <span>{label}</span>
                    <b>{(bytes / GIB).toFixed(2)}G</b>
                  </button>
                ))}
              </fieldset>
            </div>
            <HbmCapacityRuler
              host={host}
              die={selected}
              siblingKvBytes={other ? defaultDie(other).capacity.kv : null}
              activeSegment={activeCausalSegment}
              pinnedSegment={pinnedSegment}
              onHoverSegment={setHoveredSegment}
              onTogglePinSegment={togglePinSegment}
              onChangeUtil={(u) =>
                onPatch(
                  buildIsolatedPoolPatch(report, host.role.role === "decode" ? "decode" : "prefill", {
                    gpuMemoryUtilization: u,
                  }),
                )
              }
            />
            {other && (
              <HbmCapacityRuler
                host={other}
                die={defaultDie(other)}
                compare
                siblingKvBytes={selected.capacity.kv}
                activeSegment={activeCausalSegment}
                pinnedSegment={pinnedSegment}
                onHoverSegment={setHoveredSegment}
                onTogglePinSegment={togglePinSegment}
                onChangeUtil={(u) =>
                  onPatch(
                    buildIsolatedPoolPatch(report, other.role.role === "decode" ? "decode" : "prefill", {
                      gpuMemoryUtilization: u,
                    }),
                  )
                }
              />
            )}
            <div className="wb2-foot" data-warn={block || props.needsConsent} role="status">
              {props.baselineChallenge ? (
                <>
                  <span>
                    KV {kv.usableBlocksPerDpLane} 块 [{kv.usableBlocksRange.join(", ")}] / 需{" "}
                    {kv.blocksNeededForMaxModelLen} 块
                    {kv.singleSeqBlockDeficit > 0
                      ? " · 缺 " +
                        kv.singleSeqBlockDeficit +
                        " 块 · " +
                        kv.singleSeqGiBDeficit.toFixed(3) +
                        " GiB"
                      : ""}
                  </span>
                  {props.prescriptions.map((rx) => (
                    <button
                      type="button"
                      data-testid={`wb25-rx-${rx.id}`}
                      key={rx.id}
                      disabled={!rx.enabled}
                      title={rx.disabledReason ?? rx.changeSummary}
                      onClick={() => props.onSelectPrescription(rx)}
                    >
                      {rx.label}
                    </button>
                  ))}
                </>
              ) : block ? (
                <>
                  <strong title={report.blockerHeadline ?? ""}>
                    {report.blockerKind === "boot-config" || !failingDie || failingDie.capacity.budgetGap <= 0
                      ? report.blockerHeadline
                      : `部署受阻 · ${failingPoolLabel}权重 ${(failingDie.capacity.weight / GIB).toFixed(2)} + 运行时 ${(failingDie.capacity.runtime / GIB).toFixed(2)} + 最低KV ${(failingDie.capacity.minimumKv / GIB).toFixed(2)} GiB > 预算 ${(failingDie.capacity.budget / GIB).toFixed(2)} GiB（${failingPoolUtilPct}% × ${(failingDie.capacity.hbm / GIB).toFixed(1)}G）`}
                  </strong>
                  {report.recommendedAction.patch ? (
                    <button
                      type="button"
                      data-testid="wb2-repair"
                      onClick={() => onPatch(report.recommendedAction.patch!)}
                    >
                      预览修复 · {report.recommendedAction.label}
                    </button>
                  ) : null}
                  {(() => {
                    const pOom = report.primaryPlan.fourQuestions.q2Capacity.oomStatus;
                    const dOom = report.decodePlan?.fourQuestions.q2Capacity.oomStatus;
                    const pFailing = pOom !== "fits" && pOom !== "tight_budget_oom_risk";
                    const dFailing = Boolean(dOom && dOom !== "fits" && dOom !== "tight_budget_oom_risk");
                    const decodeOnlyFailing = pd && !pFailing && dFailing;
                    const pUnquant = c.weightPrecision === "bf16" || c.weightPrecision === "fp16";
                    const dPrec = c.decodeWeightPrecision ?? c.weightPrecision;
                    const dUnquant = dPrec === "bf16" || dPrec === "fp16";
                    const recAlreadyW8 =
                      report.recommendedAction.patch?.weightPrecision === "w8a8_dynamic" ||
                      report.recommendedAction.patch?.decodeWeightPrecision === "w8a8_dynamic";
                    if (recAlreadyW8) return null;
                    if (decodeOnlyFailing ? !dUnquant : pd && dFailing ? !pUnquant && !dUnquant : !pUnquant) {
                      return null;
                    }
                    const w8Patch: Partial<typeof c> = decodeOnlyFailing
                      ? { decodeWeightPrecision: "w8a8_dynamic" as const }
                      : pd && dFailing
                        ? {
                            ...(pUnquant ? { weightPrecision: "w8a8_dynamic" as const } : {}),
                            ...(dUnquant
                              ? { decodeWeightPrecision: "w8a8_dynamic" as const }
                              : c.decodeWeightPrecision === undefined
                                ? { decodeWeightPrecision: dPrec }
                                : {}),
                          }
                        : pd && c.decodeWeightPrecision === undefined && !dUnquant
                          ? { weightPrecision: "w8a8_dynamic" as const, decodeWeightPrecision: dPrec }
                          : { weightPrecision: "w8a8_dynamic" as const };
                    const w8LabelPrefix =
                      decodeOnlyFailing || (pd && dFailing && !pUnquant && dUnquant)
                        ? "Decode "
                        : pd && pUnquant && (!dFailing || !dUnquant) && c.decodeWeightPrecision !== undefined
                          ? "Prefill "
                          : "";
                    return (
                      <button
                        type="button"
                        data-testid={report.recommendedAction.patch ? "wb2-repair-w8a8" : "wb2-repair"}
                        onClick={() => onPatch(w8Patch)}
                      >
                        预览修复 · {w8LabelPrefix}切为 W8A8
                      </button>
                    );
                  })()}
                  {!pd && report.model.isMoe && (
                    <button
                      type="button"
                      onClick={() =>
                        onPatch({
                          topology: "pd",
                          prefillInstances: 1,
                          ...LARGE_EP,
                          dpSize: 2,
                          dpLocalSize: 1,
                          enableEp: true,
                        })
                      }
                    >
                      预览跨机分片
                    </button>
                  )}
                </>
              ) : (
                <>
                  {activeCausalSegment ? (
                    <span className="wb2-causal-readout" data-testid="wb2-causal-readout">
                      <strong>▸ {HBM_CAUSAL_SEGMENT_META[activeCausalSegment].fullLabel}</strong>
                      {" · "}
                      {activeCausalSegment === "weight" ? (
                        <>
                          {(selected.capacity.weight / GIB).toFixed(2)} GiB (
                          {((selected.capacity.weight / selected.capacity.hbm) * 100).toFixed(1)}%) · 注意力{" "}
                          {(selected.weights.attentionBytes / GIB).toFixed(2)}G · 路由专家{" "}
                          {(selected.weights.routedExpertBytes / GIB).toFixed(2)}G · 其余{" "}
                          {(
                            Math.max(
                              0,
                              selected.capacity.weight -
                                selected.weights.attentionBytes -
                                selected.weights.routedExpertBytes,
                            ) / GIB
                          ).toFixed(2)}
                          G
                        </>
                      ) : activeCausalSegment === "activation" ? (
                        <>
                          {(selected.capacity.runtime / GIB).toFixed(2)} GiB (
                          {((selected.capacity.runtime / selected.capacity.hbm) * 100).toFixed(1)}%) ·{" "}
                          {HBM_CAUSAL_SEGMENT_META.activation.deployFormula}
                        </>
                      ) : activeCausalSegment === "kv" ? (
                        <>
                          {(selected.capacity.kv / GIB).toFixed(2)} GiB (
                          {((selected.capacity.kv / selected.capacity.hbm) * 100).toFixed(1)}%) ·{" "}
                          {selected.capacity.availableBlocks.toLocaleString("en-US")} 块 Paged KV ·{" "}
                          {HBM_CAUSAL_SEGMENT_META.kv.runtimeLink}
                        </>
                      ) : (
                        <>
                          {((selected.capacity.hbm - selected.capacity.budget) / GIB).toFixed(2)} GiB (
                          {(
                            ((selected.capacity.hbm - selected.capacity.budget) / selected.capacity.hbm) *
                            100
                          ).toFixed(1)}
                          %) · {HBM_CAUSAL_SEGMENT_META.reserve.deployFormula}
                        </>
                      )}
                    </span>
                  ) : null}
                  {!activeCausalSegment || calibrated || props.needsConsent || !canRun ? (
                    <span className="wb2-check">
                      {calibrated
                        ? "跨机 EP32 静态估算 · AISBench 对账将保留 A 侧 EP32 并在 B 侧提供双 EP16 对照"
                        : props.needsConsent
                          ? "预算紧张，需确认启动风险"
                          : canRun
                            ? `静态预检通过 · Roofline: Prefill ${roofline.prefillRegime === "compute-bound" ? "算力受限" : "访存受限"} / Decode ${roofline.decodeLinearRegime === "compute-bound" ? "算力受限" : "访存受限"}`
                            : (report.blockerHeadline ?? "当前模型仅支持静态估算")}
                    </span>
                  ) : null}
                  {warningFindings.length > 0 && (
                    <span
                      className="wb2-check"
                      data-testid="wb2-findings-summary"
                      title={warningFindings.map((f) => `${f.title}：${f.message}`).join("\n")}
                    >
                      {warningFindings.length} 项边界提示：{warningFindings[0]!.title}
                    </span>
                  )}
                </>
              )}
              {props.needsConsent && (
                <button type="button" data-testid="wb25-accept-tight-budget-btn" onClick={props.onAccept}>
                  确认紧预算风险
                </button>
              )}
              {preview && (
                <div data-testid="wb25-ab-switch" className="wb2-actions">
                  <button type="button" data-testid="wb25-revert-b" onClick={props.onRevert}>
                    还原
                  </button>
                  <button type="button" data-testid="wb25-promote-b" onClick={props.onPromote}>
                    应用预览
                  </button>
                </div>
              )}
            </div>
          </section>
        </div>
      ) : (
        <div role="alert">
          {report.blockerHeadline}
          <button type="button" onClick={onSettings}>
            修复配置
          </button>
        </div>
      )}
    </section>
  );
}
