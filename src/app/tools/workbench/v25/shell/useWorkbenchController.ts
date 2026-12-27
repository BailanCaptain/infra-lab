import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useSearchParams } from "react-router";
import type { Measurement } from "@/sim/pareto/a3/aisBenchReconcile";
import { resolveModelFromHfConfigJson } from "../../../../../sim/modelspec/modelResolution";
import { ensureModelslimLoaded, isModelslimLoaded } from "../../../../../sim/modelspec/modelslim";
import { projectDeployment } from "../../../../../sim/modelspec/workbenchPlacement";
import type { AisBenchImportResult } from "../../../../../sim/pareto/a3/aisBenchImport";
import type { GoodputMigrationAuditMember } from "../../../../../sim/pareto/a3/aisBenchMetrics";
import type {
  MetricQuery,
  SampleRef,
  StatMetric,
  WindowMetric,
} from "../../../../../sim/pareto/a3/aisBenchTypes";
import { locateContributor } from "../../../../../sim/pareto/a3/metricEvidence";
import type { InstanceId, PoolRole, RequestId } from "../../../../../sim/pareto/a3/workbenchContracts";
import {
  DEPLOYMENT_DEFAULTS,
  DUAL_DECODE,
  defaultRuntimeLoad,
  type RuntimeLoad,
} from "../../../../../sim/pareto/a3/workbenchSnapshots";
import {
  clearWorkbenchDeploymentCache,
  type ParsedWorkbenchScript,
} from "../../../../../sim/pareto/a3/workbenchTrace";
import { computeWorkloadIdentityKey } from "../../../../../sim/pareto/a3/workbenchV2Deployment";
import type { WorkbenchPlayableSource } from "../../../../../sim/pareto/a3/workbenchV2Query";
import type {
  Focus,
  LoadPoint,
  ScoreLayerLensTargetV25,
  Side,
  Slo,
  Stage,
  TimeRange,
} from "../../../../../sim/pareto/a3/workbenchV25Contracts";
import { queryScoreAt } from "../../../../../sim/pareto/a3/workbenchV25Selectors";
import { computeSweepConfigKey } from "../../../../../sim/pareto/a3/workloadSweepEngine";
import {
  type DoctorHandoffPayload,
  preserveWikiBackParams,
  resolveToolsBackTarget,
  workbenchHandoffStore,
} from "../../../workbenchHandoffStore";
import { isInteractiveOrEditableTarget } from "../../keyboard";
import { workbenchSessionKey } from "../../sessionKey";
import type { HbmCausalSegment } from "../../v2/deploy/causalHover";
import type { ModelSelection } from "../../v2/deploy/ModelImportDrawer";
import {
  buildClassifiedScriptParams,
  checkWorkbenchDeploymentBounds,
  evaluateWorkbenchDeployment,
  formatPrecisionLabel,
  GLM52_CHALLENGE_ID,
  GLM52_SYNTHETIC_TRACE_CSV,
  type Job,
  listWorkbenchModelPresets,
  parseWorkbenchTrafficCsv,
  type WorkbenchConfigOverrides,
  type WorkbenchModelInput,
} from "../../workbenchSimBridge";
import type { EnterStepLensPayloadV25 } from "../live/ScoreStageV25";
import type { ReportSubView } from "../perf/AisBenchReportTable";
import type { PerformanceViewMode } from "../perf/PerformanceStageV25";
import type { SettingsDrawerTabId } from "./SettingsDrawer";
import {
  type ExternalWorkloadV25,
  type PerfAxisKindV25,
  type PerfWorkloadPresetV25,
  type RestoreStateV25,
  serializeV25UrlParams,
  validateDeploymentBounds,
} from "./urlCodecV25";
import {
  collectScriptExportBlockers,
  detectPdCmdMismatch,
  extractDecodeOverridesFromAudit,
  findStepInPlayableSource,
  hardwareFamilyToCardId,
  isConcreteCliModelArg,
  MAX_IMPORT_CSV_BYTES,
  MAX_IMPORT_JSON_BYTES,
  MAX_IMPORT_SCRIPT_BYTES,
  matchPresetFromScriptArg,
  type ResolvedUrlWorkbenchSnapshot,
  resolvePrimaryViolatingMetric,
  resolveWorkbenchUrlSnapshot,
  safeParseWorkbenchScript,
  utf8ByteLength,
  type WorkbenchView,
} from "./urlSnapshotResolver";
import { type SyncUrlPatch, useWorkbenchTopologyActions } from "./useWorkbenchTopologyActions";
import { useWorkbenchV25Live } from "./useWorkbenchV25Live";
import { useWorkbenchV25Sweep } from "./useWorkbenchV25Sweep";
import { useWorkbenchV25Viewport } from "./useWorkbenchV25Viewport";
import {
  collectEventClockAnchors,
  collectStepClockAnchors,
  formatDefaultScriptForPreset,
  formatShortModelBadge,
  type OriginCellContextV25,
  resolveDefaultLiveAnchorV25,
  stepClockToNeighbor,
} from "./workbenchV25State";

export function useWorkbenchController(prefetchers: {
  readonly loadRuntimeStage: () => Promise<unknown>;
  readonly loadSettingsDrawer: () => Promise<unknown>;
}) {
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const stableSessionKeyRef = useRef<string | null>(null);
  if (stableSessionKeyRef.current === null) {
    stableSessionKeyRef.current = workbenchSessionKey(location);
  }
  const modelPresets = useMemo(() => listWorkbenchModelPresets(), []);
  const backTarget = useMemo(() => resolveToolsBackTarget(searchParams), [searchParams]);
  const initialSnapshotRef = useRef<ResolvedUrlWorkbenchSnapshot | null>(null);
  if (initialSnapshotRef.current === null) {
    initialSnapshotRef.current = resolveWorkbenchUrlSnapshot(searchParams, modelPresets);
  }
  const initialSnapshot = initialSnapshotRef.current;
  const initialParsed = initialSnapshot.parsed;
  const parsedAnchorRef = useRef(initialParsed);

  const viewport = useWorkbenchV25Viewport();

  const [experimentId, setExperimentId] = useState<string>(() => initialParsed.expId ?? "exp-v25-1");
  const [revision, setRevision] = useState<number>(1);
  const [activeRecipe, setActiveRecipe] = useState<string | null>(() => initialParsed.recipe);
  const [modelInput, setModelInput] = useState<WorkbenchModelInput>(() => initialSnapshot.modelInput);
  const [scriptText, setScriptText] = useState<string>(() => initialSnapshot.scriptText);
  const [rawTrafficCsv, setRawTrafficCsv] = useState<string>(GLM52_SYNTHETIC_TRACE_CSV);
  const [customJobs, setCustomJobs] = useState<readonly Job[] | undefined>(() => initialSnapshot.customJobs);
  const [externalWorkload, setExternalWorkload] = useState<ExternalWorkloadV25 | null>(
    () => initialParsed.externalWorkload,
  );
  const [sessionOnlyImport, setSessionOnlyImport] = useState<boolean>(
    () => initialSnapshot.sessionOnlyImport,
  );
  const [connectorNote, setConnectorNote] = useState<string | null>(() => initialParsed.connector);
  const [pdCmdMismatchWarning, setPdCmdMismatchWarning] = useState<string | null>(
    () => initialSnapshot.pdCmdMismatchWarning,
  );
  const [urlNotice, setUrlNotice] = useState<string | null>(() => initialSnapshot.urlNotice);
  const [initialRank, setInitialRank] = useState<number | null>(() => initialParsed.initialRank);
  const [highlightedKnobId, setHighlightedKnobId] = useState<string | null>(() => initialParsed.knobId);
  const [causalSegment, setCausalSegment] = useState<HbmCausalSegment | null>(null);

  const [overridesA, setOverridesA] = useState<WorkbenchConfigOverrides>(() => initialSnapshot.overridesA);
  const [overridesB, setOverridesB] = useState<WorkbenchConfigOverrides | null>(
    () => initialSnapshot.overridesB,
  );
  const [acceptTightBudgetRisk, setAcceptTightBudgetRisk] = useState<boolean>(
    () => initialParsed.acceptTightBudgetRisk,
  );
  const [view, setView] = useState<WorkbenchView>(() => initialSnapshot.view);
  const stage: Stage = view.stage;
  const modern = view.surface === "modern";
  const setStage = useCallback((nextStage: Stage) => {
    setView((prev) => {
      if (nextStage === "perf") return { surface: "v25", stage: "perf" };
      return prev.surface === "modern"
        ? { surface: "modern", stage: nextStage }
        : { surface: "v25", stage: nextStage };
    });
  }, []);
  const [loadDraft, setLoadDraft] = useState<RuntimeLoad | null>(() => initialSnapshot.loadDraft);
  const replayMemory = useRef(new Map<string, { clock: number; speed: number }>());
  const [side, setSide] = useState<Side>(() => (initialSnapshot.overridesB ? initialParsed.side : "A"));
  const [activePrescriptionId, setActivePrescriptionId] = useState<string | null>(null);

  const needsInitialSweepRestore = Boolean(
    initialSnapshot.parseError === null &&
      initialParsed.stage === "live" &&
      (initialParsed.axisKind === "closed" || initialParsed.axisKind === "open") &&
      initialParsed.axisX !== null,
  );
  const [coldRestoreActive, setColdRestoreActive] = useState<boolean>(() => needsInitialSweepRestore);
  const [restoreState, setRestoreState] = useState<RestoreStateV25>(() => {
    if (initialSnapshot.parseError) {
      return {
        kind: "unrecoverable",
        code: initialSnapshot.parseError.code,
        reason: initialSnapshot.parseError.reason,
      };
    }
    if (needsInitialSweepRestore) {
      return {
        kind: "rebuilding",
        pointId:
          initialParsed.pointId ?? `${initialParsed.side}:${initialParsed.axisKind}:${initialParsed.axisX}`,
      };
    }
    return { kind: "ready", focus: null };
  });

  const selectedLayerIndex = initialParsed.layer ?? 33;
  const [selectedPool, setSelectedPool] = useState<PoolRole>("mixed");

  const [clockMs, setClockMs] = useState<number>(() => initialParsed.clockMs ?? 0);
  const [playing, setPlaying] = useState<boolean>(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<0.25 | 0.5 | 1 | 2>(1);
  const [liveMode, setLiveMode] = useState<"fleet" | "follow" | "isolatedCompare">("fleet");
  const [focusedReqId, setFocusedReqId] = useState<RequestId | null>(() => initialParsed.reqId);
  const [focusedInstanceId, setFocusedInstanceId] = useState<InstanceId | null>(null);
  const [viewRangeMs, setViewRangeMs] = useState<TimeRange | undefined>(
    () => initialParsed.rangeMs ?? undefined,
  );
  const [layerLensTarget, setLayerLensTarget] = useState<ScoreLayerLensTargetV25 | null>(null);
  const [activeFocusEventId, setActiveFocusEventId] = useState<string | null>(() => initialParsed.eventId);
  const [drilledLiveState, setDrilledLiveState] = useState<{
    readonly source: WorkbenchPlayableSource;
    readonly contextSig: string;
  } | null>(null);
  const [drilledFocus, setDrilledFocus] = useState<Focus | null>(null);
  const [originContext, setOriginContext] = useState<OriginCellContextV25 | null>(null);
  const clearDrillState = useCallback(() => {
    setDrilledLiveState(null);
    setDrilledFocus(null);
    setOriginContext(null);
  }, []);
  const [modelslimReady, setModelslimReady] = useState<boolean>(() => isModelslimLoaded());
  const pendingRestoreScrollTopRef = useRef<number | null>(null);
  const preIsolatedRestoreRef = useRef<{
    readonly clockMs: number;
    readonly viewRangeMs: TimeRange | undefined;
  } | null>(null);
  const isolatedTriggeredKeyRef = useRef<string | null>(null);
  const coldTraceVerifiedRef = useRef<boolean>(false);
  const coldRestoreSawSweepRef = useRef<boolean>(false);
  const anchoredRunIdRef = useRef<string | null>(null);

  const [perfAxisKind, setPerfAxisKind] = useState<PerfAxisKindV25>(
    () => initialParsed.axisKind ?? (initialParsed.stage === "perf" ? "closed" : "trace"),
  );
  const [perfWorkloadPreset, setPerfWorkloadPreset] = useState<PerfWorkloadPresetV25>(
    () => initialParsed.workloadPreset ?? "sweep144",
  );
  const [perfViewMode, setPerfViewMode] = useState<PerformanceViewMode>("curves");
  const [reportSubView, setReportSubView] = useState<ReportSubView>("samples");
  const [slo, setSlo] = useState<Slo>(() => initialSnapshot.slo);
  const [importedAisBench, setImportedAisBench] = useState<AisBenchImportResult | null>(null);

  const [settingsOpen, setSettingsOpen] = useState<boolean>(() => Boolean(initialParsed.knobId));
  const [settingsMounted, setSettingsMounted] = useState<boolean>(() => Boolean(initialParsed.knobId));
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsDrawerTabId>("model");
  const paramsButtonRef = useRef<HTMLButtonElement | null>(null);
  const prefetchedRuntimeRef = useRef<boolean>(false);
  const prefetchedSettingsRef = useRef<boolean>(false);
  const [modelDrawer, showModelDrawer] = useState(false);
  const [measurement, setMeasurement] = useState<Measurement | null>(null);

  useEffect(() => {
    if (settingsOpen) setSettingsMounted(true);
  }, [settingsOpen]);

  const handleIntentPrefetch = useCallback(
    (target: EventTarget | null) => {
      if (!(target instanceof Element)) return;
      if (
        !prefetchedRuntimeRef.current &&
        target.closest('[data-testid="wb25-tab-live"], [data-testid="wb25-enter-live-btn"]')
      ) {
        prefetchedRuntimeRef.current = true;
        void prefetchers.loadRuntimeStage();
      }
      if (!prefetchedSettingsRef.current && target.closest('[data-testid="wb25-open-settings"]')) {
        prefetchedSettingsRef.current = true;
        void prefetchers.loadSettingsDrawer();
      }
    },
    [prefetchers],
  );

  // Absorb in-app Doctor/CLI handoff payloads ONLY after navigation commits to this destination workbench.
  const handoffSeqParam = searchParams.get("handoffSeq");
  const consumedHandoffSeqRef = useRef<number | null>(null);
  useEffect(() => {
    const applyDoctorPayload = (payload: DoctorHandoffPayload) => {
      const cmd = payload.commandText?.trim();
      const dCmd = payload.decodeCommandText?.trim();
      if (!cmd && !dCmd) return;

      const resolvedCard = payload.cardId ?? hardwareFamilyToCardId(payload.hardwareFamily);
      const decodeCard = hardwareFamilyToCardId(payload.decodeHardwareFamily);
      if (decodeCard && resolvedCard && decodeCard !== resolvedCard) {
        setPlaying(false);
        setRestoreState({
          kind: "unrecoverable",
          code: "UNSUPPORTED_DUAL_HARDWARE",
          reason: "当前统一工作台暂不支持 P/D 异构机型混部（Prefill 与 Decode 机型不同），请统一机型后重试。",
        });
        return;
      }

      const primaryScript = cmd || dCmd || "";
      const pRes = safeParseWorkbenchScript(primaryScript);
      if (!pRes.ok) {
        setPlaying(false);
        setRestoreState({
          kind: "unrecoverable",
          code: "INVALID_COMMAND_PARAM",
          reason: `交接的启动命令解析失败：${pRes.reason}`,
        });
        return;
      }

      let decodeOv: Partial<WorkbenchConfigOverrides> = {};
      let decodeModelArg: string | null = null;
      let decodeAuditObj: ParsedWorkbenchScript | null = null;
      if (dCmd && cmd) {
        const dRes = safeParseWorkbenchScript(dCmd);
        if (!dRes.ok) {
          setPlaying(false);
          setRestoreState({
            kind: "unrecoverable",
            code: "INVALID_COMMAND_PARAM",
            reason: `交接的 Decode 启动命令解析失败：${dRes.reason}`,
          });
          return;
        }
        decodeAuditObj = dRes.audit;
        decodeOv = extractDecodeOverridesFromAudit(dRes.audit);
        decodeModelArg = dRes.audit.rawModelArg;
      }

      const handoffMismatch = detectPdCmdMismatch(pRes.audit, decodeAuditObj, modelPresets);
      const handoffExportBlockers = collectScriptExportBlockers(pRes.audit, decodeAuditObj, handoffMismatch);

      const matchedPreset =
        (payload.modelId && modelPresets.some((m) => m.id === payload.modelId) ? payload.modelId : null) ??
        matchPresetFromScriptArg(pRes.audit.rawModelArg, modelPresets) ??
        matchPresetFromScriptArg(decodeModelArg, modelPresets);

      if (!matchedPreset) {
        const unresolvedArg = pRes.audit.rawModelArg ?? decodeModelArg ?? null;
        if (isConcreteCliModelArg(unresolvedArg)) {
          setPlaying(false);
          setRestoreState({
            kind: "unrecoverable",
            code: "UNKNOWN_CLI_MODEL",
            reason: `交接的启动命令包含未知模型标识「${unresolvedArg}」，请手动选择模型或导入对应 config.json。`,
          });
          return;
        }
      }

      const isPd = payload.topology === "pd" || Boolean(cmd && dCmd);
      const nextOverrides: WorkbenchConfigOverrides = {
        ...pRes.audit.extractedOverrides,
        topology: isPd ? "pd" : "mixed",
        ...(resolvedCard ? { cardId: resolvedCard } : {}),
        ...(payload.weightPrecision ? { weightPrecision: payload.weightPrecision } : {}),
        ...(payload.version ? { version: payload.version } : {}),
        ...decodeOv,
        ...(handoffExportBlockers.length > 0 ? { exportBlockReasons: handoffExportBlockers } : {}),
      };
      const nextModel: WorkbenchModelInput = matchedPreset ? { presetId: matchedPreset } : modelInput;
      const explicitBoundsErr = validateDeploymentBounds(nextOverrides, pRes.audit.extractedOverrides);
      const resolvedBoundsReason =
        explicitBoundsErr?.reason ??
        checkWorkbenchDeploymentBounds({
          model: nextModel,
          scriptText: primaryScript,
          overrides: nextOverrides,
        });
      if (resolvedBoundsReason) {
        setPlaying(false);
        setRestoreState({
          kind: "unrecoverable",
          code: "DEPLOYMENT_BOUNDS_EXCEEDED",
          reason: resolvedBoundsReason,
        });
        return;
      }

      setPlaying(false);
      setRestoreState({ kind: "ready", focus: null });
      setModelInput(nextModel);
      setScriptText(primaryScript);
      setOverridesA(nextOverrides);
      setOverridesB(null);
      setAcceptTightBudgetRisk(false);
      setSide("A");
      setActiveRecipe(null);
      setPdCmdMismatchWarning(handoffMismatch ?? handoffExportBlockers[0] ?? null);
      clearDrillState();
      setLayerLensTarget(null);
      setImportedAisBench(null);
      setSessionOnlyImport(false);
      setStage("deploy");
      setRevision((r) => r + 1);
      const serialized = serializeV25UrlParams({
        stage: "deploy",
        side: "A",
        experimentId,
        axis: null,
        pointId: null,
        runId: null,
        focus: null,
        align: "absolute",
        recipe: null,
        presetId: nextModel.presetId !== GLM52_CHALLENGE_ID ? (nextModel.presetId ?? null) : null,
        workloadPreset: perfWorkloadPreset,
        overridesA: nextOverrides,
        overridesB: null,
        externalWorkload: null,
        runtimeLoad: null,
        slo,
        sessionOnlyImport: false,
        acceptTightBudgetRisk: false,
        existingParams: searchParams,
      });
      if (modern) serialized.set("wb.surface", "2");
      serialized.delete("handoffSeq");
      preserveWikiBackParams(serialized, searchParams);
      setSearchParams(serialized, {
        replace: true,
        state: { studioSession: stableSessionKeyRef.current },
      });
    };

    const navKey = location.key;
    const expectedSeq =
      handoffSeqParam && /^\d+$/.test(handoffSeqParam) ? Number(handoffSeqParam) : undefined;
    if (expectedSeq === undefined || consumedHandoffSeqRef.current === expectedSeq) return;
    const next = workbenchHandoffStore.consumeDoctor(expectedSeq);
    if (next && navKey !== undefined) {
      consumedHandoffSeqRef.current = expectedSeq;
      applyDoctorPayload(next);
    } else if (
      !next &&
      !searchParams.get("cmd")?.trim() &&
      !searchParams.get("pcmd")?.trim() &&
      !searchParams.get("dcmd")?.trim() &&
      !searchParams.get("preset")?.trim() &&
      !searchParams.get("customModel")?.trim() &&
      !searchParams.get("wb.cfg")?.trim()
    ) {
      setPlaying(false);
      setRestoreState({
        kind: "unrecoverable",
        code: "HANDOFF_EXPIRED",
        reason: "该站内交接链接对应的启动命令已被消费或原会话已结束，请返回知识页重新点击「带入工作台」。",
      });
    }
  }, [
    location.key,
    handoffSeqParam,
    modelPresets,
    modelInput,
    experimentId,
    perfWorkloadPreset,
    slo,
    modern,
    searchParams,
    setSearchParams,
    setStage,
    clearDrillState,
  ]);

  const needsModelslim = Boolean(
    modelInput.weightRevision || overridesA.weightRevision || overridesB?.weightRevision || settingsOpen,
  );
  useEffect(() => {
    if (!needsModelslim || modelslimReady) return;
    let alive = true;
    void ensureModelslimLoaded()
      .then(() => {
        if (!alive) return;
        clearWorkbenchDeploymentCache();
        setModelslimReady(true);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [needsModelslim, modelslimReady]);

  const effectiveOverridesA: WorkbenchConfigOverrides = useMemo(
    () => (acceptTightBudgetRisk ? { ...overridesA, allowTightBudgetConditional: true } : overridesA),
    [overridesA, acceptTightBudgetRisk],
  );

  const effectiveOverridesB: WorkbenchConfigOverrides | null = useMemo(
    () =>
      overridesB
        ? acceptTightBudgetRisk
          ? { ...overridesB, allowTightBudgetConditional: true }
          : overridesB
        : null,
    [overridesB, acceptTightBudgetRisk],
  );

  const reportA = useMemo(() => {
    const _modelslimLoaded = modelslimReady || isModelslimLoaded();
    void _modelslimLoaded;
    if (
      restoreState.kind === "unrecoverable" ||
      validateDeploymentBounds(effectiveOverridesA) !== null ||
      checkWorkbenchDeploymentBounds({
        model: modelInput,
        scriptText,
        overrides: effectiveOverridesA,
      }) !== null
    ) {
      return evaluateWorkbenchDeployment({
        model: { presetId: GLM52_CHALLENGE_ID },
        scriptText: "",
        overrides: {},
      });
    }
    return evaluateWorkbenchDeployment({
      model: modelInput,
      scriptText,
      overrides: effectiveOverridesA,
      ...(customJobs ? { jobs: customJobs } : {}),
    });
  }, [restoreState.kind, modelInput, scriptText, effectiveOverridesA, customJobs, modelslimReady]);

  const reportB = useMemo(() => {
    const _modelslimLoaded = modelslimReady || isModelslimLoaded();
    void _modelslimLoaded;
    if (
      !effectiveOverridesB ||
      restoreState.kind === "unrecoverable" ||
      validateDeploymentBounds(effectiveOverridesB) !== null ||
      checkWorkbenchDeploymentBounds({
        model: modelInput,
        scriptText,
        overrides: effectiveOverridesB,
      }) !== null
    ) {
      return null;
    }
    return evaluateWorkbenchDeployment({
      model: modelInput,
      scriptText,
      overrides: effectiveOverridesB,
      ...(customJobs ? { jobs: customJobs } : {}),
    });
  }, [restoreState.kind, modelInput, scriptText, effectiveOverridesB, customJobs, modelslimReady]);

  const hasSideB = overridesB !== null && reportB !== null;
  const effectiveSide: Side = hasSideB ? side : "A";
  const activeReport = effectiveSide === "B" && reportB ? reportB : reportA;
  const runtimeLoad = useMemo(
    () => ({ ...(loadDraft ?? defaultRuntimeLoad(activeReport.effectiveConfig.topology)), slo }),
    [activeReport.effectiveConfig.topology, loadDraft, slo],
  );
  const runtime = view.surface === "modern" && view.stage === "live" && restoreState.kind !== "unrecoverable";

  useEffect(() => {
    const topo = activeReport.effectiveConfig.topology;
    setSelectedPool((prev) => {
      if (topo === "pd" && prev === "mixed") return "prefill";
      if (topo === "mixed" && prev !== "mixed") return "mixed";
      return prev;
    });
  }, [activeReport.effectiveConfig.topology]);

  const projectionA = useMemo(
    () =>
      projectDeployment(reportA, {
        revision,
        selectedLayerIndex,
        selectedPool,
      }),
    [reportA, revision, selectedLayerIndex, selectedPool],
  );

  const projectionB = useMemo(
    () =>
      reportB
        ? projectDeployment(reportB, {
            revision,
            selectedLayerIndex,
            selectedPool,
            baselineReport: reportA,
          })
        : null,
    [reportA, reportB, revision, selectedLayerIndex, selectedPool],
  );

  const activeProjection = effectiveSide === "B" && projectionB ? projectionB : projectionA;
  const canEnterLiveFromDeploy = activeProjection.capability
    ? activeProjection.capability.kind === "sim"
    : activeProjection.capabilityTier === "sim";
  const isConditionalSim = Boolean(
    activeProjection.capability?.kind === "sim" && activeProjection.capability.conditional,
  );
  const calibratedOverrides = useMemo(() => {
    if (
      activeReport.blockerKind !== "unsupported-clock" ||
      !activeReport.canBoot ||
      !activeReport.roles.some(
        (r) => r.role === "decode" && r.nodesPerInstance === 2 && r.plan.inputSummary.epWorldSize === 32,
      )
    )
      return null;
    const candidate = { ...(effectiveSide === "B" && overridesB ? overridesB : overridesA), ...DUAL_DECODE };
    const checked = evaluateWorkbenchDeployment({
      model: modelInput,
      scriptText,
      overrides: candidate,
      ...(customJobs ? { jobs: customJobs } : {}),
    });
    return checked.canSimulateLive ? candidate : null;
  }, [activeReport, modelInput, scriptText, overridesA, overridesB, effectiveSide, customJobs]);

  const coldRestoreTarget = useMemo(() => {
    if (!coldRestoreActive || restoreState.kind === "unrecoverable") return null;
    if (initialParsed.axisKind !== "closed" && initialParsed.axisKind !== "open") return null;
    if (initialParsed.axisX === null) return null;
    return {
      side: initialParsed.side,
      axisKind: initialParsed.axisKind,
      xValue: initialParsed.axisX,
    } as const;
  }, [coldRestoreActive, restoreState.kind, initialParsed.side, initialParsed.axisKind, initialParsed.axisX]);

  const live = useWorkbenchV25Live({
    stage,
    side: effectiveSide,
    revision,
    modelInput,
    scriptText,
    customJobs,
    overridesA: effectiveOverridesA,
    overridesB: effectiveOverridesB,
    reportA,
    reportB,
    acceptTightBudgetRisk,
    disabled: runtime || restoreState.kind === "unrecoverable" || coldRestoreTarget !== null,
  });

  const sweep = useWorkbenchV25Sweep({
    stage,
    activeSide: effectiveSide,
    onChangeSide: (nextSide) => {
      setPlaying(false);
      setSide(nextSide);
    },
    experimentId,
    revision,
    modelInput,
    scriptText,
    rawTrafficCsv,
    customJobs,
    overridesA: effectiveOverridesA,
    overridesB: effectiveOverridesB,
    acceptTightBudgetRisk,
    conditionalA: Boolean(projectionA.capability?.kind === "sim" && projectionA.capability.conditional),
    conditionalB: Boolean(projectionB?.capability?.kind === "sim" && projectionB.capability.conditional),
    slo,
    perfAxisKind,
    perfWorkloadPreset,
    initialAxisX: initialParsed.axisX,
    liveSourceA: live.liveSourceA,
    liveSourceB: live.liveSourceB,
    importedAisBench,
    coldRestoreTarget,
    keepPinnedPointId: drilledFocus?.pointId ?? null,
    disabled: restoreState.kind === "unrecoverable",
  });

  const drillWorkloadSig = useMemo(
    () => (customJobs ? computeWorkloadIdentityKey(customJobs) : `csv:${rawTrafficCsv.length}`),
    [customJobs, rawTrafficCsv],
  );
  const activeDrillContextSig = useMemo(
    () => `${computeSweepConfigKey(activeReport)}|${drillWorkloadSig}`,
    [activeReport, drillWorkloadSig],
  );
  const validDrilledLiveSource: WorkbenchPlayableSource | null = useMemo(() => {
    if (!drilledLiveState) return null;
    if (!activeReport.canSimulateLive) return null;
    if (drilledLiveState.contextSig !== activeDrillContextSig) return null;
    return drilledLiveState.source;
  }, [drilledLiveState, activeReport.canSimulateLive, activeDrillContextSig]);

  const activeLiveSource: WorkbenchPlayableSource | null = useMemo(() => {
    if (validDrilledLiveSource) return validDrilledLiveSource;
    return effectiveSide === "B" ? live.liveSourceB : live.liveSourceA;
  }, [validDrilledLiveSource, effectiveSide, live.liveSourceA, live.liveSourceB]);

  const comparisonLiveSource: WorkbenchPlayableSource | null = useMemo(() => {
    if (validDrilledLiveSource) return null;
    if (!live.liveSourceA || !live.liveSourceB) return null;
    return effectiveSide === "A" ? live.liveSourceB : live.liveSourceA;
  }, [validDrilledLiveSource, effectiveSide, live.liveSourceA, live.liveSourceB]);

  useEffect(() => {
    if (!coldRestoreTarget || restoreState.kind === "unrecoverable") return;
    if (sweep.isSweeping) coldRestoreSawSweepRef.current = true;
    const targetEntry = coldRestoreTarget.side === "B" ? sweep.activeEntryB : sweep.activeEntryA;
    const targetSource = coldRestoreTarget.side === "B" ? sweep.activeSourceB : sweep.activeSourceA;
    if (!targetEntry) {
      if (coldRestoreSawSweepRef.current && !sweep.isSweeping) {
        setColdRestoreActive(false);
        setRestoreState({
          kind: "unrecoverable",
          code: "POINT_REBUILD_FAILED",
          reason: `无法按配方重建目标负载档位（${coldRestoreTarget.side} · ${coldRestoreTarget.axisKind}=${coldRestoreTarget.xValue}）。`,
        });
      }
      return;
    }
    if (targetEntry.point.evidence.kind !== "sim") {
      setColdRestoreActive(false);
      setRestoreState({
        kind: "unrecoverable",
        code: "POINT_NOT_SIMULATABLE",
        reason: "该负载点无逐事件离散仿真现场，无法恢复运行现场。",
      });
      return;
    }
    if (!targetSource) return;

    if (initialParsed.runId && initialParsed.runId !== targetSource.identity.runId) {
      setColdRestoreActive(false);
      setRestoreState({
        kind: "unrecoverable",
        code: "RUN_ID_MISMATCH",
        reason: `重建运行身份不匹配（期望 ${initialParsed.runId}，实际 ${targetSource.identity.runId}）。`,
      });
      return;
    }
    if (initialParsed.reqId !== null && !targetSource.requests.some((r) => r.id === initialParsed.reqId)) {
      setColdRestoreActive(false);
      setRestoreState({
        kind: "unrecoverable",
        code: "INVALID_REQ_ID",
        reason: `目标运行中不存在请求编号 #${initialParsed.reqId + 1}。`,
      });
      return;
    }

    const matchedStep =
      initialParsed.stepIndex !== null
        ? findStepInPlayableSource(
            targetSource,
            initialParsed.stepIndex,
            initialParsed.lane,
            initialParsed.reqId,
          )
        : null;
    if (initialParsed.stepIndex !== null && !matchedStep) {
      setColdRestoreActive(false);
      setRestoreState({
        kind: "unrecoverable",
        code: "INVALID_STEP_INDEX",
        reason: `目标运行中不存在计算步 Step ${initialParsed.stepIndex}。`,
      });
      return;
    }

    const fallbackAnchor = resolveDefaultLiveAnchorV25(targetSource, {
      reqId: initialParsed.reqId,
      clockMs: initialParsed.clockMs,
    });
    const exactClockMs =
      initialParsed.clockMs !== null
        ? Math.max(0, Math.min(targetSource.playbackEndMs, initialParsed.clockMs))
        : matchedStep
          ? matchedStep.startMs + (matchedStep.frameEndMs - matchedStep.startMs) / 2
          : fallbackAnchor.clockMs;
    const restoredRange: TimeRange = initialParsed.rangeMs ?? [0, Math.max(1, targetSource.playbackEndMs)];
    const restoredFocus: Focus = {
      pointId: targetEntry.point.id,
      runId: targetSource.identity.runId,
      reqId: initialParsed.reqId ?? fallbackAnchor.reqId,
      eventId: initialParsed.eventId,
      intervalIndex: initialParsed.intervalIndex,
      lane: matchedStep?.lane ?? initialParsed.lane,
      stepIndex: matchedStep?.stepIndex ?? null,
      rank: null,
      layer: matchedStep ? (initialParsed.layer ?? 33) : initialParsed.layer,
      opIndex: initialParsed.opIndex,
      clockMs: exactClockMs,
      rangeMs: restoredRange,
    };

    anchoredRunIdRef.current = targetSource.identity.runId;
    const restoredDep = coldRestoreTarget.side === "B" && reportB ? reportB : reportA;
    setDrilledLiveState({
      source: targetSource,
      contextSig: `${computeSweepConfigKey(restoredDep)}|${drillWorkloadSig}`,
    });
    setDrilledFocus(restoredFocus);
    setSide(coldRestoreTarget.side);
    setClockMs(exactClockMs);
    setFocusedReqId(restoredFocus.reqId);
    setViewRangeMs(initialParsed.rangeMs ?? undefined);
    setActiveFocusEventId(initialParsed.eventId);

    if (matchedStep) {
      const dur = Math.max(1e-6, matchedStep.frameEndMs - matchedStep.startMs);
      const parentSpan = Math.max(1e-6, restoredRange[1] - restoredRange[0]);
      setLayerLensTarget(
        Object.freeze({
          runId: targetSource.identity.runId,
          lane: matchedStep.lane,
          stepIndex: matchedStep.stepIndex,
          stepRangeMs: [matchedStep.startMs, matchedStep.frameEndMs] as const,
          parentRangeMs: restoredRange,
          zoomScale: dur < 1 ? "us" : dur < 1000 ? "ms" : "s",
          zoomFactor: Math.max(1, parentSpan / dur),
          layerIndex: initialParsed.layer ?? 33,
          opIndex: initialParsed.opIndex,
          reqId: restoredFocus.reqId,
          intervalIndex: initialParsed.intervalIndex,
        }),
      );
    }

    setColdRestoreActive(false);
    setRestoreState({ kind: "ready", focus: restoredFocus });
  }, [
    coldRestoreTarget,
    restoreState.kind,
    sweep.activeEntryA,
    sweep.activeEntryB,
    sweep.activeSourceA,
    sweep.activeSourceB,
    sweep.isSweeping,
    initialParsed,
    reportA,
    reportB,
    drillWorkloadSig,
  ]);

  useEffect(() => {
    if (
      coldTraceVerifiedRef.current ||
      coldRestoreTarget !== null ||
      restoreState.kind === "unrecoverable" ||
      !initialParsed.isV25DeepLink ||
      initialParsed.stage !== "live" ||
      !activeLiveSource
    ) {
      return;
    }
    coldTraceVerifiedRef.current = true;
    if (initialParsed.runId && initialParsed.runId !== activeLiveSource.identity.runId) {
      setRestoreState({
        kind: "unrecoverable",
        code: "RUN_ID_MISMATCH",
        reason: `链接指向的运行身份 ${initialParsed.runId} 与当前重建结果不一致。`,
      });
      return;
    }
    if (
      initialParsed.reqId !== null &&
      !activeLiveSource.requests.some((r) => r.id === initialParsed.reqId)
    ) {
      setRestoreState({
        kind: "unrecoverable",
        code: "INVALID_REQ_ID",
        reason: `当前运行中不存在请求 #${initialParsed.reqId + 1}。`,
      });
      return;
    }
    if (initialParsed.stepIndex !== null) {
      const matched = findStepInPlayableSource(
        activeLiveSource,
        initialParsed.stepIndex,
        initialParsed.lane,
        initialParsed.reqId,
      );
      if (!matched) {
        setRestoreState({
          kind: "unrecoverable",
          code: "INVALID_STEP_INDEX",
          reason: `当前运行中不存在计算步 Step ${initialParsed.stepIndex}。`,
        });
        return;
      }
      const range: TimeRange = initialParsed.rangeMs ?? [0, Math.max(1, activeLiveSource.playbackEndMs)];
      const dur = Math.max(1e-6, matched.frameEndMs - matched.startMs);
      setLayerLensTarget(
        Object.freeze({
          runId: activeLiveSource.identity.runId,
          lane: matched.lane,
          stepIndex: matched.stepIndex,
          stepRangeMs: [matched.startMs, matched.frameEndMs] as const,
          parentRangeMs: range,
          zoomScale: dur < 1 ? "us" : dur < 1000 ? "ms" : "s",
          zoomFactor: Math.max(1, (range[1] - range[0]) / dur),
          layerIndex: initialParsed.layer ?? 33,
          opIndex: initialParsed.opIndex,
          reqId: initialParsed.reqId,
          intervalIndex: initialParsed.intervalIndex,
        }),
      );
    }
  }, [coldRestoreTarget, restoreState.kind, initialParsed, activeLiveSource]);

  useEffect(() => {
    if (!activeLiveSource) return;
    if (anchoredRunIdRef.current === activeLiveSource.identity.runId) return;
    anchoredRunIdRef.current = activeLiveSource.identity.runId;
    if (drilledFocus && drilledFocus.runId === activeLiveSource.identity.runId) {
      setClockMs(drilledFocus.clockMs);
      setFocusedReqId(drilledFocus.reqId);
      setViewRangeMs(drilledFocus.rangeMs);
      return;
    }
    const anchorCfg = parsedAnchorRef.current;
    const anchor = resolveDefaultLiveAnchorV25(activeLiveSource, {
      reqId: anchorCfg.reqId,
      clockMs: anchorCfg.clockMs,
    });
    setClockMs(anchor.clockMs);
    setFocusedReqId(anchor.reqId);
    setViewRangeMs(anchorCfg.rangeMs ?? undefined);
  }, [activeLiveSource, drilledFocus]);

  const effectiveRenderAnchor = useMemo(() => {
    if (!activeLiveSource) return { clockMs, reqId: focusedReqId };
    if (anchoredRunIdRef.current === activeLiveSource.identity.runId) {
      return { clockMs, reqId: focusedReqId };
    }
    if (drilledFocus && drilledFocus.runId === activeLiveSource.identity.runId) {
      return { clockMs: drilledFocus.clockMs, reqId: drilledFocus.reqId };
    }
    const anchorCfg = parsedAnchorRef.current;
    return resolveDefaultLiveAnchorV25(activeLiveSource, {
      reqId: anchorCfg.reqId,
      clockMs: anchorCfg.clockMs,
    });
  }, [activeLiveSource, clockMs, focusedReqId, drilledFocus]);

  const displayClockMs = effectiveRenderAnchor.clockMs;
  const displayFocusedReqId = effectiveRenderAnchor.reqId;

  const isolatedBaselineSource = useMemo(() => {
    if (!activeLiveSource || displayFocusedReqId === null) return null;
    return sweep.isolatedCache[`${activeLiveSource.identity.runId}:${displayFocusedReqId}`] ?? null;
  }, [activeLiveSource, displayFocusedReqId, sweep.isolatedCache]);

  const handleRequestIsolatedRerun = useCallback(
    (reqId: RequestId) => {
      if (!activeLiveSource) return;
      const sideOv = effectiveSide === "B" && effectiveOverridesB ? effectiveOverridesB : effectiveOverridesA;
      isolatedTriggeredKeyRef.current = `${activeLiveSource.identity.runId}:${reqId}`;
      void sweep.runIsolatedSingleRequest(activeLiveSource, reqId, effectiveSide, sideOv);
    },
    [activeLiveSource, effectiveSide, effectiveOverridesA, effectiveOverridesB, sweep],
  );

  useEffect(() => {
    if (
      stage !== "live" ||
      liveMode !== "isolatedCompare" ||
      !activeLiveSource ||
      displayFocusedReqId === null ||
      isolatedBaselineSource !== null
    ) {
      return;
    }
    const key = `${activeLiveSource.identity.runId}:${displayFocusedReqId}`;
    if (isolatedTriggeredKeyRef.current === key) return;
    isolatedTriggeredKeyRef.current = key;
    const sideOv = effectiveSide === "B" && effectiveOverridesB ? effectiveOverridesB : effectiveOverridesA;
    void sweep.runIsolatedSingleRequest(activeLiveSource, displayFocusedReqId, effectiveSide, sideOv);
  }, [
    stage,
    liveMode,
    activeLiveSource,
    displayFocusedReqId,
    isolatedBaselineSource,
    effectiveSide,
    effectiveOverridesA,
    effectiveOverridesB,
    sweep,
  ]);

  const handleChangeLiveMode = useCallback(
    (nextMode: "fleet" | "follow" | "isolatedCompare") => {
      setLiveMode((prevMode) => {
        if (nextMode === "isolatedCompare" && prevMode !== "isolatedCompare") {
          preIsolatedRestoreRef.current = {
            clockMs: displayClockMs,
            viewRangeMs,
          };
        } else if (prevMode === "isolatedCompare" && nextMode !== "isolatedCompare") {
          const saved = preIsolatedRestoreRef.current;
          preIsolatedRestoreRef.current = null;
          if (saved) {
            setClockMs(saved.clockMs);
            setViewRangeMs(saved.viewRangeMs);
          }
        }
        return nextMode;
      });
      if (nextMode === "isolatedCompare" && displayFocusedReqId !== null && !isolatedBaselineSource) {
        handleRequestIsolatedRerun(displayFocusedReqId);
      }
    },
    [displayClockMs, viewRangeMs, displayFocusedReqId, isolatedBaselineSource, handleRequestIsolatedRerun],
  );

  const isRestoringPopRef = useRef<boolean>(false);
  const syncUrl = useCallback(
    (next: SyncUrlPatch, mode: "push" | "replace") => {
      if (
        typeof window === "undefined" ||
        isRestoringPopRef.current ||
        (!next.ignoreUnrecoverable && restoreState.kind === "unrecoverable")
      ) {
        return;
      }
      const targetStage = next.stage;
      const targetSide = next.side ?? effectiveSide;
      const targetModern = next.modern !== undefined ? next.modern : modern;
      const targetModel = next.modelInput ?? modelInput;
      const targetOverridesA = next.baseline ?? next.overridesA ?? overridesA;
      const targetOverridesB =
        next.baseline !== undefined ? null : next.overridesB !== undefined ? next.overridesB : overridesB;
      const targetWorkloadPreset = next.workloadPreset ?? perfWorkloadPreset;
      const targetAxisKind = next.axisKind ?? perfAxisKind;
      const targetAxisX = next.axisX !== undefined ? next.axisX : sweep.selectedXValue;
      const targetExternalWorkload =
        next.externalWorkload !== undefined ? next.externalWorkload : externalWorkload;
      const targetLoadDraft = next.loadDraft !== undefined ? next.loadDraft : loadDraft;
      const targetSlo = next.slo ?? slo;
      const targetSessionOnlyImport =
        next.sessionOnlyImport !== undefined
          ? next.sessionOnlyImport
          : Boolean(sessionOnlyImport || targetModel.configJson || importedAisBench || measurement);
      const targetPoint = next.baseline
        ? null
        : next.point !== undefined
          ? next.point
          : sweep.activeLoadPoint;
      const targetClock = next.clockMs ?? displayClockMs;
      const targetReq = next.reqId !== undefined ? next.reqId : displayFocusedReqId;
      const targetRange = next.rangeMs !== undefined ? next.rangeMs : viewRangeMs;
      const runId = next.baseline ? null : (targetPoint?.runId ?? activeLiveSource?.identity.runId ?? null);
      const focusObj: Focus | null =
        next.focus !== undefined
          ? next.focus
          : targetStage === "live" && runId
            ? {
                pointId: targetPoint?.id ?? drilledFocus?.pointId ?? `live-${targetSide}`,
                runId,
                reqId: targetReq,
                eventId: activeFocusEventId,
                intervalIndex: layerLensTarget?.intervalIndex ?? drilledFocus?.intervalIndex ?? null,
                lane: layerLensTarget?.lane ?? drilledFocus?.lane ?? null,
                stepIndex: layerLensTarget?.stepIndex ?? drilledFocus?.stepIndex ?? null,
                rank: drilledFocus?.rank ?? null,
                layer: layerLensTarget?.layerIndex ?? drilledFocus?.layer ?? null,
                opIndex: layerLensTarget?.opIndex ?? drilledFocus?.opIndex ?? null,
                clockMs: targetClock,
                rangeMs: targetRange ?? [0, Math.max(1, activeLiveSource?.playbackEndMs ?? 1)],
              }
            : null;

      const serialized = serializeV25UrlParams({
        stage: targetStage,
        side: targetSide,
        experimentId,
        axis:
          targetPoint?.axis ??
          (targetAxisKind === "closed"
            ? { kind: "closed", concurrency: targetAxisX ?? 24 }
            : targetAxisKind === "open"
              ? { kind: "open", rate: targetAxisX ?? 4, burstiness: 1, clientCap: null }
              : { kind: "trace", traceKey: "current-trace" }),
        pointId: targetPoint?.id ?? null,
        runId,
        focus: focusObj,
        align: "absolute",
        recipe: next.recipe !== undefined ? next.recipe : activeRecipe,
        presetId: targetModel.presetId !== GLM52_CHALLENGE_ID ? (targetModel.presetId ?? null) : null,
        workloadPreset: targetWorkloadPreset,
        overridesA: targetOverridesA,
        overridesB: targetOverridesB,
        externalWorkload: targetExternalWorkload,
        runtimeLoad: targetLoadDraft,
        slo: targetSlo,
        sessionOnlyImport: targetSessionOnlyImport,
        acceptTightBudgetRisk: next.acceptTightBudgetRisk ?? acceptTightBudgetRisk,
        existingParams: searchParams,
      });
      if (targetModern) serialized.set("wb.surface", "2");
      preserveWikiBackParams(serialized, searchParams);
      setSearchParams(serialized, {
        replace: mode === "replace",
        state: { studioSession: stableSessionKeyRef.current },
      });
    },
    [
      restoreState.kind,
      modern,
      effectiveSide,
      sweep.activeLoadPoint,
      sweep.selectedXValue,
      displayClockMs,
      displayFocusedReqId,
      viewRangeMs,
      activeLiveSource,
      drilledFocus,
      activeFocusEventId,
      layerLensTarget,
      experimentId,
      perfAxisKind,
      perfWorkloadPreset,
      overridesA,
      overridesB,
      externalWorkload,
      loadDraft,
      slo,
      sessionOnlyImport,
      importedAisBench,
      measurement,
      acceptTightBudgetRisk,
      activeRecipe,
      modelInput,
      searchParams,
      setSearchParams,
    ],
  );

  const changeLoad = useCallback(
    (next: RuntimeLoad) => {
      setLoadDraft(next);
      setSlo(next.slo);
      setActiveRecipe(null);
      syncUrl({ stage, loadDraft: next, slo: next.slo, recipe: null }, "replace");
    },
    [stage, syncUrl],
  );

  const lastCanonicalizedSearchRef = useRef<string>("");
  useEffect(() => {
    if (restoreState.kind === "unrecoverable" || handoffSeqParam) return;
    const searchKey = searchParams.toString();
    if (!searchKey || lastCanonicalizedSearchRef.current === searchKey) return;
    const hasSensitiveOrConsumedInbound =
      searchParams.has("cmd") ||
      searchParams.has("pcmd") ||
      searchParams.has("dcmd") ||
      searchParams.has("hint");
    if (!hasSensitiveOrConsumedInbound) return;
    lastCanonicalizedSearchRef.current = searchKey;
    syncUrl({ stage: parsedAnchorRef.current.stage }, "replace");
  }, [restoreState.kind, handoffSeqParam, searchParams, syncUrl]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onPopState = () => {
      const hash = window.location.hash;
      const qIdx = hash.indexOf("?");
      const qs = qIdx >= 0 ? hash.slice(qIdx + 1) : window.location.search.replace(/^\?/, "");
      const params = new URLSearchParams(qs);
      const hasImportedSourceParam = Boolean(params.get("wb.source"));
      const sameSession = window.history.state?.usr?.studioSession === stableSessionKeyRef.current;
      if (sameSession && (sessionOnlyImport || modelInput.configJson || importedAisBench || measurement)) {
        params.delete("wb.source");
      }
      const snap = resolveWorkbenchUrlSnapshot(params, modelPresets);
      const parsed = snap.parsed;
      parsedAnchorRef.current = parsed;
      isRestoringPopRef.current = true;
      setPlaying(false);
      if (snap.parseError) {
        setRestoreState({
          kind: "unrecoverable",
          code: snap.parseError.code,
          reason: snap.parseError.reason,
        });
      } else {
        setRestoreState({ kind: "ready", focus: null });
        setColdRestoreActive(false);
        setView(snap.view);
        setPdCmdMismatchWarning(snap.pdCmdMismatchWarning);
        setUrlNotice(snap.urlNotice);
        setInitialRank(parsed.initialRank);
        setHighlightedKnobId(parsed.knobId);
        if (parsed.knobId) setSettingsOpen(true);
        setSide(snap.overridesB ? parsed.side : "A");
        setActiveRecipe(parsed.recipe);
        setActivePrescriptionId(null);
        const keepSameSessionCustomModel =
          sameSession && Boolean(modelInput.configJson) && !parsed.customModelJson && !parsed.presetId;
        const modelChanged =
          !keepSameSessionCustomModel &&
          (snap.modelInput.presetId !== modelInput.presetId ||
            snap.modelInput.configJson !== modelInput.configJson);
        if (!keepSameSessionCustomModel) {
          setModelInput(snap.modelInput);
          setScriptText(snap.scriptText);
        }
        if (!hasImportedSourceParam || !sameSession || modelChanged) {
          setImportedAisBench(null);
          setMeasurement(null);
        }
        setOverridesA(snap.overridesA);
        setOverridesB(snap.overridesB);
        setPerfWorkloadPreset(parsed.workloadPreset ?? "sweep144");
        setPerfAxisKind(parsed.axisKind ?? (parsed.stage === "perf" ? "closed" : "trace"));
        if (parsed.axisX !== null) sweep.setSelectedXValue(parsed.axisX);
        setLoadDraft(snap.loadDraft);
        setSlo(snap.slo);
        setExternalWorkload(parsed.externalWorkload);
        const keepSameSessionCsv =
          sameSession && rawTrafficCsv !== GLM52_SYNTHETIC_TRACE_CSV && !parsed.externalWorkload;
        if (!keepSameSessionCsv) {
          setCustomJobs(snap.customJobs);
        }
        setConnectorNote(parsed.connector);
        setAcceptTightBudgetRisk(parsed.acceptTightBudgetRisk);
        setClockMs(parsed.clockMs ?? 0);
        setFocusedReqId(parsed.reqId);
        setViewRangeMs(parsed.rangeMs ?? undefined);
        setActiveFocusEventId(parsed.eventId);
        clearDrillState();
        if (parsed.stepIndex === null) setLayerLensTarget(null);
        anchoredRunIdRef.current = null;
        setRevision((r) => r + 1);
      }
      window.setTimeout(() => {
        isRestoringPopRef.current = false;
      }, 0);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [
    sweep,
    modelPresets,
    sessionOnlyImport,
    modelInput.configJson,
    modelInput.presetId,
    importedAisBench,
    measurement,
    rawTrafficCsv,
    clearDrillState,
  ]);

  const durationMs = Math.max(1, activeLiveSource?.playbackEndMs ?? 1);
  useEffect(() => {
    if (
      !playing ||
      stage !== "live" ||
      !activeLiveSource ||
      restoreState.kind !== "ready" ||
      typeof window === "undefined"
    ) {
      return;
    }
    let rafId = 0;
    let lastTs = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(100, Math.max(0, now - lastTs));
      lastTs = now;
      setClockMs((prev) => {
        const next = prev + dt * playbackSpeed;
        if (next >= durationMs) {
          setPlaying(false);
          return durationMs;
        }
        return next;
      });
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [playing, stage, activeLiveSource, restoreState.kind, playbackSpeed, durationMs]);

  const eventAnchors = useMemo(() => collectEventClockAnchors(activeLiveSource), [activeLiveSource]);
  const stepAnchors = useMemo(() => collectStepClockAnchors(activeLiveSource), [activeLiveSource]);

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      runtime ||
      stage !== "live" ||
      settingsOpen ||
      restoreState.kind !== "ready" ||
      !activeLiveSource
    ) {
      return;
    }
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (isInteractiveOrEditableTarget(ev.target)) return;
      if (ev.code === "Space") {
        ev.preventDefault();
        setPlaying((p) => !p);
      } else if (ev.key === "ArrowLeft" || ev.key === "ArrowRight") {
        ev.preventDefault();
        setPlaying(false);
        const dir: -1 | 1 = ev.key === "ArrowRight" ? 1 : -1;
        const anchors = ev.shiftKey ? stepAnchors : eventAnchors;
        setClockMs((prev) => stepClockToNeighbor(anchors, prev, dir));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [runtime, stage, settingsOpen, restoreState.kind, activeLiveSource, eventAnchors, stepAnchors]);

  const liveSnapshot = useMemo(() => {
    if (stage !== "live" || !activeLiveSource || restoreState.kind === "unrecoverable") return null;
    const effectiveRange: TimeRange = viewRangeMs ?? [0, durationMs];
    const spanMs = Math.max(1e-6, effectiveRange[1] - effectiveRange[0]);
    const subPixelThresholdMs = (spanMs * 1.5) / Math.max(1, viewport.layoutSpec.timeWidth);
    return queryScoreAt(activeLiveSource, displayClockMs, {
      ...(sweep.activeLoadPoint?.id ? { pointId: sweep.activeLoadPoint.id } : {}),
      mode: liveMode,
      focusedReqId: displayFocusedReqId,
      focusedInstanceId,
      viewRangeMs: effectiveRange,
      layerLensTarget,
      isolatedBaselineSource,
      subPixelThresholdMs,
    });
  }, [
    stage,
    activeLiveSource,
    restoreState.kind,
    displayClockMs,
    sweep.activeLoadPoint?.id,
    liveMode,
    displayFocusedReqId,
    focusedInstanceId,
    viewRangeMs,
    durationMs,
    viewport.layoutSpec.timeWidth,
    layerLensTarget,
    isolatedBaselineSource,
  ]);

  useEffect(() => {
    if (stage !== "perf" || pendingRestoreScrollTopRef.current === null || typeof window === "undefined") {
      return;
    }
    const targetTop = pendingRestoreScrollTopRef.current;
    pendingRestoreScrollTopRef.current = null;
    window.requestAnimationFrame(() => {
      const scrollEl =
        document.querySelector<HTMLElement>(".wb25-ais-scroll") ??
        document.querySelector<HTMLElement>(".wb25-perf-stage");
      if (scrollEl) scrollEl.scrollTop = targetTop;
    });
  }, [stage]);

  const topologyActions = useWorkbenchTopologyActions({
    stage,
    modern,
    runtime,
    effectiveSide,
    restoreState,
    revision,
    activeRecipe,
    modelInput,
    scriptText,
    customJobs,
    overridesA,
    overridesB,
    reportA,
    activeReport,
    runtimeLoad,
    measurement,
    pdCmdMismatchWarning,
    canEnterLiveFromDeploy,
    hasValidDrilledSource: Boolean(validDrilledLiveSource),
    calibratedOverrides,
    anchoredRunIdRef,
    setSelectedSweepXValue: sweep.setSelectedXValue,
    syncUrl,
    setStage,
    setView,
    setSide,
    setPlaying,
    setRevision,
    setExperimentId,
    setModelInput,
    setScriptText,
    setCustomJobs,
    setOverridesA,
    setOverridesB,
    setAcceptTightBudgetRisk,
    setActiveRecipe,
    setActivePrescriptionId,
    setPdCmdMismatchWarning,
    setConnectorNote,
    setExternalWorkload,
    setLoadDraft,
    setSlo,
    setImportedAisBench,
    setMeasurement,
    setSessionOnlyImport,
    setRestoreState,
    setColdRestoreActive,
    setPerfAxisKind,
    setPerfWorkloadPreset,
    setFocusedReqId,
    setClockMs,
    setViewRangeMs,
    setActiveFocusEventId,
    setLayerLensTarget,
    showModelDrawer,
    clearDrillState,
  });

  const capturePerfScrollTop = useCallback((): number => {
    if (typeof document === "undefined") return 0;
    const scrollEl =
      document.querySelector<HTMLElement>(".wb25-ais-scroll") ??
      document.querySelector<HTMLElement>(".wb25-perf-stage");
    return scrollEl ? scrollEl.scrollTop : 0;
  }, []);

  const handleLocateFromPerf = useCallback(
    (ref: SampleRef, metric: StatMetric | WindowMetric, query: MetricQuery | null) => {
      let targetSide: Side = effectiveSide;
      if (sweep.reportB && (ref.runId === sweep.reportB.runId || query?.runId === sweep.reportB.runId)) {
        targetSide = "B";
      } else if (
        sweep.reportA &&
        (ref.runId === sweep.reportA.runId || query?.runId === sweep.reportA.runId)
      ) {
        targetSide = "A";
      }
      const targetSource = targetSide === "B" ? sweep.activeSourceB : sweep.activeSourceA;
      const targetReport = targetSide === "B" ? sweep.reportB : sweep.reportA;
      if (!targetSource || !targetReport) return;

      const located = locateContributor(ref, metric, {
        pointId: targetReport.pointId,
        runId: targetReport.runId,
        evidence: targetReport.evidence,
        runBoundsMs: [0, targetSource.playbackEndMs],
        playableSource: targetSource,
      });
      if (!located) return;

      setPlaying(false);
      setLayerLensTarget(null);
      setOriginContext({
        pointId: targetReport.pointId,
        metric,
        column: query?.cell.stat ?? "value",
        scrollTop: capturePerfScrollTop(),
        perfViewMode,
        reportSubView,
        axisKind: perfAxisKind,
        side: targetSide,
        selectedXValue: sweep.selectedXValue,
      });
      const targetDepReport = targetSide === "B" && reportB ? reportB : reportA;
      setDrilledLiveState({
        source: targetSource,
        contextSig: `${computeSweepConfigKey(targetDepReport)}|${drillWorkloadSig}`,
      });
      setDrilledFocus(located.focus);
      setActiveFocusEventId(located.focus.eventId);
      setSide(targetSide);
      setFocusedReqId(located.focus.reqId);
      setClockMs(located.focus.clockMs);
      setViewRangeMs(located.focus.rangeMs);
      anchoredRunIdRef.current = targetSource.identity.runId;
      setView({ surface: "v25", stage: "live" });
      syncUrl(
        {
          stage: "live",
          modern: false,
          side: targetSide,
          focus: located.focus,
          clockMs: located.focus.clockMs,
          reqId: located.focus.reqId,
          rangeMs: located.focus.rangeMs,
        },
        "push",
      );
    },
    [
      sweep,
      effectiveSide,
      capturePerfScrollTop,
      perfViewMode,
      reportSubView,
      perfAxisKind,
      syncUrl,
      reportA,
      reportB,
      drillWorkloadSig,
    ],
  );

  const handleSelectMigrationReq = useCallback(
    (reqId: RequestId, kind: "lost" | "gained", member?: GoodputMigrationAuditMember) => {
      if (member?.targetRef && member.targetPointId && member.targetRunId) {
        handleLocateFromPerf(member.targetRef, member.primaryMetric, {
          pointId: member.targetPointId,
          runId: member.targetRunId,
          cell: { scope: "samples", metric: member.primaryMetric, stat: "Avg" },
        });
        return;
      }
      const targetSide: Side = kind === "lost" ? "B" : "A";
      const targetSource = targetSide === "B" ? sweep.activeSourceB : sweep.activeSourceA;
      const targetReport = targetSide === "B" ? sweep.reportB : sweep.reportA;
      if (!targetSource || !targetReport) return;
      const lc = targetSource.requests.find((r) => r.id === reqId);
      if (!lc) return;
      const primaryMetric = resolvePrimaryViolatingMetric(lc, slo);
      handleLocateFromPerf(
        {
          runId: targetReport.runId,
          reqId: lc.id,
          sourceKey: member?.sourceKey ?? `req:${lc.id}`,
          intervalIndex: null,
          eventId: null,
          lane: null,
          stepIndex: null,
          rangeMs: null,
          value: 0,
          weight: 1,
        },
        primaryMetric,
        {
          pointId: targetReport.pointId,
          runId: targetReport.runId,
          cell: { scope: "samples", metric: primaryMetric, stat: "Avg" },
        },
      );
    },
    [sweep, slo, handleLocateFromPerf],
  );

  const handleJumpToLivePoint = useCallback(
    async (point: LoadPoint) => {
      if (point.evidence.kind !== "sim") return;
      let targetSource: WorkbenchPlayableSource | null =
        point.side === "B" ? sweep.activeSourceB : sweep.activeSourceA;
      if (!targetSource) {
        const entry = point.side === "B" ? sweep.activeEntryB : sweep.activeEntryA;
        if (entry) targetSource = await sweep.hydrateEntry(entry);
      }
      if (!targetSource) return;
      const anchor = resolveDefaultLiveAnchorV25(targetSource);
      setPlaying(false);
      setLayerLensTarget(null);
      setActiveFocusEventId(null);
      setOriginContext({
        pointId: point.id,
        metric: "Goodput",
        column: "value",
        scrollTop: capturePerfScrollTop(),
        perfViewMode,
        reportSubView,
        axisKind: perfAxisKind,
        side: point.side,
        selectedXValue: sweep.selectedXValue,
      });
      const targetDepReport = point.side === "B" && reportB ? reportB : reportA;
      setDrilledLiveState({
        source: targetSource,
        contextSig: `${computeSweepConfigKey(targetDepReport)}|${drillWorkloadSig}`,
      });
      setDrilledFocus(null);
      setSide(point.side);
      setClockMs(anchor.clockMs);
      setFocusedReqId(anchor.reqId);
      setViewRangeMs(undefined);
      anchoredRunIdRef.current = targetSource.identity.runId;
      setView({ surface: "v25", stage: "live" });
      syncUrl(
        {
          stage: "live",
          modern: false,
          side: point.side,
          point,
          clockMs: anchor.clockMs,
          reqId: anchor.reqId,
        },
        "push",
      );
    },
    [
      sweep,
      capturePerfScrollTop,
      perfViewMode,
      reportSubView,
      perfAxisKind,
      syncUrl,
      reportA,
      reportB,
      drillWorkloadSig,
    ],
  );

  const handleReturnToOriginCell = useCallback(() => {
    setPlaying(false);
    setLayerLensTarget(null);
    const savedOrigin = originContext;
    clearDrillState();
    if (savedOrigin) {
      setPerfViewMode(savedOrigin.perfViewMode);
      setReportSubView(savedOrigin.reportSubView);
      setPerfAxisKind(savedOrigin.axisKind);
      setSide(savedOrigin.side);
      if (savedOrigin.selectedXValue !== null) {
        sweep.setSelectedXValue(savedOrigin.selectedXValue);
      }
      pendingRestoreScrollTopRef.current = savedOrigin.scrollTop;
    }
    setView({ surface: "v25", stage: "perf" });
    syncUrl(
      {
        stage: "perf",
        modern: false,
        ...(savedOrigin ? { side: savedOrigin.side } : {}),
      },
      "push",
    );
  }, [originContext, sweep, syncUrl, clearDrillState]);

  const handleEnterStepLens = useCallback(
    (payload: EnterStepLensPayloadV25) => {
      setPlaying(false);
      setClockMs(payload.clockMs);
      setFocusedReqId(payload.reqId);
      const runId = activeLiveSource?.identity.runId ?? sweep.activeLoadPoint?.runId ?? null;
      if (runId) {
        const nextFocus: Focus = {
          pointId: sweep.activeLoadPoint?.id ?? drilledFocus?.pointId ?? `live-${effectiveSide}`,
          runId,
          reqId: payload.reqId,
          eventId: activeFocusEventId,
          intervalIndex: payload.intervalIndex,
          lane: payload.lane,
          stepIndex: payload.stepIndex,
          rank: null,
          layer: payload.layerIndex,
          opIndex: null,
          clockMs: payload.clockMs,
          rangeMs: payload.parentRangeMs,
        };
        syncUrl(
          {
            stage: "live",
            clockMs: payload.clockMs,
            reqId: payload.reqId,
            focus: nextFocus,
          },
          "replace",
        );
      }
    },
    [activeLiveSource, sweep.activeLoadPoint, drilledFocus, effectiveSide, activeFocusEventId, syncUrl],
  );

  const handleResetFromUnrecoverable = useCallback(() => {
    setPlaying(false);
    setColdRestoreActive(false);
    setRestoreState({ kind: "ready", focus: null });
    clearDrillState();
    setLayerLensTarget(null);
    setActiveFocusEventId(null);
    setAcceptTightBudgetRisk(false);
    setModelInput({ presetId: GLM52_CHALLENGE_ID });
    setScriptText(formatDefaultScriptForPreset(GLM52_CHALLENGE_ID));
    setCustomJobs(undefined);
    setExternalWorkload(null);
    setLoadDraft(null);
    setSlo(defaultRuntimeLoad("pd").slo);
    setImportedAisBench(null);
    setMeasurement(null);
    setSessionOnlyImport(false);
    setConnectorNote(null);
    setOverridesA(DEPLOYMENT_DEFAULTS);
    setOverridesB(null);
    setSide("A");
    setActiveRecipe(null);
    setPdCmdMismatchWarning(null);
    setUrlNotice(null);
    setHighlightedKnobId(null);
    setView({ surface: "modern", stage: "deploy" });
    const cleanParams = serializeV25UrlParams({
      stage: "deploy",
      side: "A",
      experimentId: "exp-v25-1",
      axis: { kind: "trace", traceKey: "current-trace" },
      pointId: null,
      runId: null,
      focus: null,
      align: "absolute",
      recipe: null,
      overridesA: DEPLOYMENT_DEFAULTS,
      existingParams: searchParams,
    });
    cleanParams.set("wb.surface", "2");
    setSearchParams(cleanParams, { replace: true });
  }, [searchParams, setSearchParams, clearDrillState]);

  const handleImportModelSelection = useCallback(
    ({ model, scriptText: script, overrides, load, jobs }: ModelSelection) => {
      if (load) {
        setLoadDraft(load);
        setSlo(load.slo);
        setCustomJobs(jobs);
        showModelDrawer(false);
      }
      setPlaying(false);
      clearDrillState();
      setLayerLensTarget(null);
      setAcceptTightBudgetRisk(false);
      setOverridesB(null);
      setSide("A");
      setActivePrescriptionId(null);
      setModelInput(model);
      setScriptText(script);
      setOverridesA(overrides);
      setActiveRecipe(null);
      setPdCmdMismatchWarning(overrides.exportBlockReasons?.[0] ?? null);
      setUrlNotice(null);
      setImportedAisBench(null);
      setMeasurement(null);
      const isSessionOnly = Boolean(model.configJson || jobs);
      setSessionOnlyImport(isSessionOnly);
      setFocusedReqId(null);
      setClockMs(0);
      setRevision((r) => r + 1);
      syncUrl(
        {
          stage,
          side: "A",
          modelInput: model,
          baseline: overrides,
          overridesB: null,
          recipe: null,
          acceptTightBudgetRisk: false,
          ...(load ? { loadDraft: load, slo: load.slo } : {}),
          sessionOnlyImport: isSessionOnly,
        },
        "replace",
      );
    },
    [stage, clearDrillState, syncUrl],
  );

  const handleSelectModelPreset = useCallback(
    (presetId: string) => {
      setModelInput({ presetId });
      setScriptText(formatDefaultScriptForPreset(presetId));
      setOverridesA({});
      setOverridesB(null);
      setCustomJobs(undefined);
      setExternalWorkload(null);
      setAcceptTightBudgetRisk(false);
      setSide("A");
      setActiveRecipe(null);
      setActivePrescriptionId(null);
      setPdCmdMismatchWarning(null);
      setConnectorNote(null);
      clearDrillState();
      setLayerLensTarget(null);
      setImportedAisBench(null);
      setSessionOnlyImport(false);
      setRevision((r) => r + 1);
    },
    [clearDrillState],
  );

  const handleApplyScript = useCallback(
    (nextScript: string): string | null => {
      if (utf8ByteLength(nextScript) > MAX_IMPORT_SCRIPT_BYTES) {
        return "启动脚本超出 64 KiB 限制，请精简后重试。";
      }
      const parsed = safeParseWorkbenchScript(nextScript);
      if (!parsed.ok) return `启动脚本解析失败：${parsed.reason}`;
      const boundsErr = validateDeploymentBounds(parsed.audit.extractedOverrides);
      if (boundsErr) return boundsErr.reason;
      const matchedPreset = matchPresetFromScriptArg(parsed.audit.rawModelArg, modelPresets);
      if (!matchedPreset && isConcreteCliModelArg(parsed.audit.rawModelArg)) {
        return `启动脚本中的模型标识「${parsed.audit.rawModelArg}」未匹配到已知预设，请先在模型页签选择预设或导入对应 config.json。`;
      }
      const nextModel: WorkbenchModelInput = matchedPreset ? { presetId: matchedPreset } : modelInput;
      const scriptBlockers = collectScriptExportBlockers(parsed.audit, null, null);
      const nextOverrides: WorkbenchConfigOverrides = {
        ...parsed.audit.extractedOverrides,
        ...(scriptBlockers.length > 0 ? { exportBlockReasons: scriptBlockers } : {}),
      };
      const resolvedBounds = checkWorkbenchDeploymentBounds({
        model: nextModel,
        scriptText: nextScript,
        overrides: nextOverrides,
      });
      if (resolvedBounds) return resolvedBounds;
      try {
        evaluateWorkbenchDeployment({
          model: nextModel,
          scriptText: nextScript,
          overrides: nextOverrides,
          ...(customJobs ? { jobs: customJobs } : {}),
        });
      } catch (err) {
        return err instanceof Error ? err.message : "启动脚本预检失败，已保留原配置。";
      }
      setModelInput(nextModel);
      setScriptText(nextScript);
      setOverridesA(nextOverrides);
      setOverridesB(null);
      setAcceptTightBudgetRisk(false);
      setSide("A");
      setActiveRecipe(null);
      setActivePrescriptionId(null);
      setPdCmdMismatchWarning(scriptBlockers[0] ?? null);
      clearDrillState();
      setLayerLensTarget(null);
      setImportedAisBench(null);
      setSessionOnlyImport(true);
      setRevision((r) => r + 1);
      return null;
    },
    [modelPresets, modelInput, customJobs, clearDrillState],
  );

  const handleImportConfigJson = useCallback(
    (jsonText: string): string | null => {
      if (utf8ByteLength(jsonText) > MAX_IMPORT_JSON_BYTES) return "config.json 不能超过 1 MiB。";
      const resolved = resolveModelFromHfConfigJson(jsonText);
      if (!resolved.ok) return `config.json 校验失败：${resolved.error}`;
      const nextModel: WorkbenchModelInput = {
        configJson: jsonText,
        displayName: resolved.resolved.displayName || "自定义 HF 模型",
      };
      try {
        evaluateWorkbenchDeployment({
          model: nextModel,
          scriptText: "",
          overrides: {},
          ...(customJobs ? { jobs: customJobs } : {}),
        });
      } catch (err) {
        return err instanceof Error ? err.message : "自定义模型预检失败，已保留原配置。";
      }
      setModelInput(nextModel);
      setScriptText("");
      setOverridesA({});
      setOverridesB(null);
      setAcceptTightBudgetRisk(false);
      setSide("A");
      setActiveRecipe(null);
      setActivePrescriptionId(null);
      setPdCmdMismatchWarning(null);
      setConnectorNote(null);
      clearDrillState();
      setLayerLensTarget(null);
      setImportedAisBench(null);
      setSessionOnlyImport(true);
      setRevision((r) => r + 1);
      return null;
    },
    [customJobs, clearDrillState],
  );

  const handleImportTrafficCsv = useCallback(
    (csvText: string): string | null => {
      if (utf8ByteLength(csvText) > MAX_IMPORT_CSV_BYTES) return "请求轨迹 CSV 不能超过 2 MiB。";
      let parsedJobs: readonly Job[];
      try {
        parsedJobs = parseWorkbenchTrafficCsv(csvText);
      } catch (err) {
        return err instanceof Error ? `请求轨迹 CSV 解析失败：${err.message}` : "请求轨迹 CSV 解析失败。";
      }
      if (parsedJobs.length === 0) return "请求轨迹 CSV 未包含有效请求行。";
      if (parsedJobs.length > 4096)
        return `请求轨迹包含 ${parsedJobs.length} 条记录，超出工作台上限（4096 条）。`;
      setRawTrafficCsv(csvText);
      setExternalWorkload(null);
      setCustomJobs(parsedJobs);
      clearDrillState();
      setLayerLensTarget(null);
      setImportedAisBench(null);
      setSessionOnlyImport(true);
      setRevision((r) => r + 1);
      return null;
    },
    [clearDrillState],
  );

  const handleImportAisBench = useCallback(
    (result: AisBenchImportResult) => {
      setImportedAisBench(result);
      setSessionOnlyImport(true);
      setPerfViewMode("report");
      setView({ surface: "v25", stage: "perf" });
      setSettingsOpen(false);
      if (calibratedOverrides) {
        const measuredA = effectiveSide === "B" && overridesB ? overridesB : overridesA;
        setOverridesA(measuredA);
        setOverridesB(calibratedOverrides);
        syncUrl(
          {
            stage: "perf",
            side: "B",
            overridesA: measuredA,
            overridesB: calibratedOverrides,
            modern: false,
            sessionOnlyImport: true,
          },
          "push",
        );
        setSide("B");
      } else {
        syncUrl({ stage: "perf", modern: false, sessionOnlyImport: true }, "push");
      }
    },
    [calibratedOverrides, effectiveSide, overridesA, overridesB, syncUrl],
  );

  const modelShortLabel = useMemo(
    () =>
      formatShortModelBadge(
        activeReport.model.displayName,
        formatPrecisionLabel(activeReport.effectiveConfig.weightPrecision),
      ),
    [activeReport.model.displayName, activeReport.effectiveConfig.weightPrecision],
  );

  const topologySummary = useMemo(() => {
    const c = activeReport.effectiveConfig;
    const par = [
      `TP${c.tpSize}`,
      c.dpSize > 1 ? `DP${c.dpSize}` : null,
      c.ppSize > 1 ? `PP${c.ppSize}` : null,
      c.enableEp ? "EP" : null,
    ]
      .filter(Boolean)
      .join("·");
    return `${par} · ${activeProjection.totalPhysicalCards}卡 ${activeProjection.totalLogicalDevices} Die`;
  }, [
    activeReport.effectiveConfig,
    activeProjection.totalPhysicalCards,
    activeProjection.totalLogicalDevices,
  ]);

  const classifiedParams = useMemo(() => buildClassifiedScriptParams(activeReport), [activeReport]);
  const canJumpLiveFromPerf = Boolean(sweep.activeLoadPoint && sweep.activeLoadPoint.evidence.kind === "sim");
  const perfJumpDisabledReason = useMemo(() => {
    const ev = sweep.activeLoadPoint?.evidence;
    if (!ev) return "请先选择有效负载点";
    if (ev.kind === "physics") return "模型估算 · 无逐事件运行现场";
    if (ev.kind === "measured" && ev.detail === "summary") return "仅汇总导入 · 无逐请求事件明细";
    if (ev.kind === "blocked" || ev.kind === "unsupported") return "当前配置不可仿真";
    if (ev.kind === "interpolation") return "插值点 · 无逐事件现场";
    return null;
  }, [sweep.activeLoadPoint]);

  const perfDeltaSummary = useMemo(() => {
    if (importedAisBench) {
      return `已导入实测：${importedAisBench.importedReport.tool.sourceKey}`;
    }
    if (sweep.isSweeping && sweep.seriesA.length === 0) {
      return "正在后台 Worker 扫描负载档位…";
    }
    const ptA = sweep.seriesA.find((p) => p.xValue === sweep.selectedXValue) ?? null;
    const ptB = sweep.seriesB.find((p) => p.xValue === sweep.selectedXValue) ?? null;
    if (ptA && ptB && ptA.summary.outputTokPerSec !== null && ptB.summary.outputTokPerSec !== null) {
      const gpA = ptA.summary.goodputReqPerSec;
      const gpB = ptB.summary.goodputReqPerSec;
      const gpPart =
        gpA !== null && gpB !== null ? ` · Goodput ${gpA.toFixed(3)}→${gpB.toFixed(3)} req/s` : "";
      return `A→B 输出 ${ptA.summary.outputTokPerSec.toFixed(1)}→${ptB.summary.outputTokPerSec.toFixed(1)} tok/s${gpPart}`;
    }
    const singlePt = effectiveSide === "B" ? ptB : ptA;
    if (singlePt && singlePt.summary.outputTokPerSec !== null) {
      return `输出 ${singlePt.summary.outputTokPerSec.toFixed(1)} tok/s${
        singlePt.summary.goodputReqPerSec !== null
          ? ` · Goodput ${singlePt.summary.goodputReqPerSec.toFixed(3)} req/s`
          : ""
      }`;
    }
    return "03 性能与 AISBench 统计对账";
  }, [importedAisBench, sweep.isSweeping, sweep.seriesA, sweep.seriesB, sweep.selectedXValue, effectiveSide]);

  const deployDeficitLabel = useMemo(() => {
    const kv = activeProjection.kvAdmission;
    if (kv.deficitBlocks > 0) return `差 ${kv.deficitBlocks} 块`;
    return activeProjection.capabilityReason;
  }, [activeProjection.kvAdmission, activeProjection.capabilityReason]);

  const shellStyle = useMemo(
    () =>
      ({
        "--wb25-site-nav-raw": `${viewport.siteNavRawHeight}px`,
        "--wb25-site-nav-gap": `${viewport.layoutSpec.siteNavTopGapHeight}px`,
        "--wb25-margin-x": `${viewport.layoutSpec.marginX}px`,
      }) as React.CSSProperties,
    [viewport.siteNavRawHeight, viewport.layoutSpec.siteNavTopGapHeight, viewport.layoutSpec.marginX],
  );

  return {
    searchParams,
    modelPresets,
    backTarget,
    viewport,
    experimentId,
    revision,
    modelInput,
    scriptText,
    rawTrafficCsv,
    customJobs,
    connectorNote,
    pdCmdMismatchWarning,
    urlNotice,
    setUrlNotice,
    initialRank,
    highlightedKnobId,
    setHighlightedKnobId,
    causalSegment,
    setCausalSegment,
    effectiveOverridesA,
    effectiveOverridesB,
    acceptTightBudgetRisk,
    stage,
    runtime,
    effectiveSide,
    hasSideB,
    setSide,
    reportA,
    activeReport,
    runtimeLoad,
    changeLoad,
    replayMemory,
    projectionA,
    activeProjection,
    activePrescriptionId,
    canEnterLiveFromDeploy,
    isConditionalSim,
    calibratedOverrides,
    restoreState,
    selectedPool,
    setSelectedPool,
    liveMode,
    displayClockMs,
    displayFocusedReqId,
    focusedInstanceId,
    setFocusedReqId,
    setFocusedInstanceId,
    setClockMs,
    viewRangeMs,
    setViewRangeMs,
    playing,
    setPlaying,
    playbackSpeed,
    setPlaybackSpeed,
    durationMs,
    layerLensTarget,
    setLayerLensTarget,
    live,
    sweep,
    activeLiveSource,
    validDrilledLiveSource,
    comparisonLiveSource,
    isolatedBaselineSource,
    liveSnapshot,
    liveMetricsSoFar: liveSnapshot?.metricsSoFar ?? null,
    originContext,
    perfAxisKind,
    setPerfAxisKind,
    perfWorkloadPreset,
    setPerfWorkloadPreset,
    perfViewMode,
    setPerfViewMode,
    reportSubView,
    setReportSubView,
    slo,
    setSlo,
    importedTelemetryMeta: importedAisBench?.telemetryMeta ?? null,
    setImportedAisBench,
    setMeasurement,
    setActiveRecipe,
    settingsOpen,
    setSettingsOpen,
    settingsMounted,
    settingsInitialTab,
    setSettingsInitialTab,
    paramsButtonRef,
    modelDrawer,
    showModelDrawer,
    clearDrillState,
    syncUrl,
    setStage,
    handleIntentPrefetch,
    handleChangeLiveMode,
    handleRequestIsolatedRerun,
    handleLocateFromPerf,
    handleSelectMigrationReq,
    handleJumpToLivePoint,
    handleReturnToOriginCell,
    handleEnterStepLens,
    handleResetFromUnrecoverable,
    handleImportModelSelection,
    handleSelectModelPreset,
    handleApplyScript,
    handleImportConfigJson,
    handleImportTrafficCsv,
    handleImportAisBench,
    ...topologyActions,
    modelShortLabel,
    topologySummary,
    classifiedParams,
    canJumpLiveFromPerf,
    perfJumpDisabledReason,
    perfDeltaSummary,
    deployDeficitLabel,
    shellStyle,
  };
}
