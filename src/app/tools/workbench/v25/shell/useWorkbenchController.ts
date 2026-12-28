import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useSearchParams } from "react-router";
import type { Measurement } from "@/sim/pareto/a3/aisBenchReconcile";
import { resolveModelFromHfConfigJson } from "../../../../../sim/modelspec/customConfigResolution";
import { resolveLegacyPresetRedirect } from "../../../../../sim/modelspec/legacyRedirects";
import { ensureModelslimLoaded, isModelslimLoaded } from "../../../../../sim/modelspec/modelslim";
import { projectDeployment } from "../../../../../sim/modelspec/workbenchPlacement";
import type { AisBenchImportResult } from "../../../../../sim/pareto/a3/aisBenchImport";
import type { Job } from "../../../../../sim/pareto/a3/events";
import { clearWorkbenchDeploymentCache } from "../../../../../sim/pareto/a3/trace/deploymentEvaluator";
import type {
  ParsedWorkbenchScript,
  WorkbenchConfigOverrides,
  WorkbenchModelInput,
} from "../../../../../sim/pareto/a3/trace/types";
import type { InstanceId, PoolRole, RequestId } from "../../../../../sim/pareto/a3/workbenchContracts";
import {
  DEPLOYMENT_DEFAULTS,
  DUAL_DECODE,
  defaultRuntimeLoad,
  type RuntimeLoad,
} from "../../../../../sim/pareto/a3/workbenchSnapshots";
import type {
  Focus,
  LoadPoint,
  ScoreLayerLensTargetV25,
  Side,
  Slo,
  Stage,
  TimeRange,
} from "../../../../../sim/pareto/a3/workbenchV25Contracts";
import {
  formatVersionProvenanceNotice,
  normalizeAscendTargetVersionInput,
  type VersionProvenance,
} from "../../../../../sim/rules/versionNormalization";
import {
  type DoctorHandoffPayload,
  preserveWikiBackParams,
  resolveToolsBackTarget,
  workbenchHandoffStore,
} from "../../../workbenchHandoffStore";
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
  listWorkbenchModelPresets,
  parseWorkbenchTrafficCsv,
} from "../../workbenchDeployBridge";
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
  hardwareFamilyToCardId,
  isConcreteCliModelArg,
  MAX_IMPORT_CSV_BYTES,
  MAX_IMPORT_JSON_BYTES,
  MAX_IMPORT_SCRIPT_BYTES,
  matchPresetFromScriptArg,
  type ResolvedUrlWorkbenchSnapshot,
  resolveWorkbenchUrlSnapshot,
  safeParseWorkbenchScript,
  utf8ByteLength,
  type WorkbenchView,
} from "./urlSnapshotResolver";
import { type SyncUrlPatch, useWorkbenchTopologyActions } from "./useWorkbenchTopologyActions";
import { useWorkbenchV25Viewport } from "./useWorkbenchV25Viewport";
import { formatDefaultScriptForPreset, formatShortModelBadge } from "./workbenchV25State";

export interface LegacyV25HostUrlMeta {
  readonly activeLoadPoint: LoadPoint | null;
  readonly selectedXValue: number | null;
  readonly activeLiveSourceRunId: string | null;
  readonly activeLiveSourceDurationMs: number;
  readonly clockMs: number;
  readonly focusedReqId: RequestId | null;
  readonly drilledFocus: Focus | null;
}

export interface LegacyV25HostBridge {
  readonly pause: () => void;
  readonly setClockMs: (ms: number) => void;
  readonly clearDrill: () => void;
  readonly setSelectedXValue: (x: number) => void;
  readonly hasValidDrilledSource: () => boolean;
  readonly getUrlMeta: () => LegacyV25HostUrlMeta;
}

export function useWorkbenchController(prefetchers: {
  readonly loadRuntimeStage: () => Promise<unknown>;
  readonly loadSettingsDrawer: () => Promise<unknown>;
  readonly loadLegacyV25StageHost?: () => Promise<unknown>;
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
  const [versionProvenanceA, setVersionProvenanceA] = useState<VersionProvenance | null>(
    () => initialParsed.versionProvenanceA,
  );
  const [versionProvenanceB, setVersionProvenanceB] = useState<VersionProvenance | null>(
    () => initialParsed.versionProvenanceB,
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

  const v25BridgeRef = useRef<LegacyV25HostBridge | null>(null);
  const pendingClockMsRef = useRef<number>(initialParsed.clockMs ?? 0);
  const [focusedReqId, setFocusedReqId] = useState<RequestId | null>(() => initialParsed.reqId);
  const [focusedInstanceId, setFocusedInstanceId] = useState<InstanceId | null>(null);
  const [viewRangeMs, setViewRangeMs] = useState<TimeRange | undefined>(
    () => initialParsed.rangeMs ?? undefined,
  );
  const [layerLensTarget, setLayerLensTarget] = useState<ScoreLayerLensTargetV25 | null>(null);
  const [activeFocusEventId, setActiveFocusEventId] = useState<string | null>(() => initialParsed.eventId);
  const [selectedAxisX, setSelectedAxisX] = useState<number | null>(() => initialParsed.axisX);

  const setPlaying: React.Dispatch<React.SetStateAction<boolean>> = useCallback((next) => {
    const wantPlay = typeof next === "function" ? next(false) : next;
    if (!wantPlay) v25BridgeRef.current?.pause();
  }, []);
  const setClockMs: React.Dispatch<React.SetStateAction<number>> = useCallback((next) => {
    const resolved =
      typeof next === "function"
        ? next(v25BridgeRef.current?.getUrlMeta().clockMs ?? pendingClockMsRef.current)
        : next;
    pendingClockMsRef.current = resolved;
    v25BridgeRef.current?.setClockMs(resolved);
  }, []);
  const clearDrillState = useCallback(() => {
    v25BridgeRef.current?.clearDrill();
  }, []);
  const setSelectedSweepXValue = useCallback((x: number) => {
    setSelectedAxisX(x);
    v25BridgeRef.current?.setSelectedXValue(x);
  }, []);

  const [modelslimReady, setModelslimReady] = useState<boolean>(() => isModelslimLoaded());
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
  const prefetchedLegacyRef = useRef<boolean>(false);
  const [modelDrawer, showModelDrawer] = useState(false);
  const [measurement, setMeasurement] = useState<Measurement | null>(null);

  useEffect(() => {
    if (settingsOpen) setSettingsMounted(true);
  }, [settingsOpen]);

  // Prewarm Stage 02/03 chunks immediately on ?stage= deep links without blocking Stage 01 initial load.
  useEffect(() => {
    if (stage === "live" && modern && !prefetchedRuntimeRef.current) {
      prefetchedRuntimeRef.current = true;
      void prefetchers.loadRuntimeStage();
    } else if (
      (!modern || stage === "perf") &&
      !prefetchedLegacyRef.current &&
      prefetchers.loadLegacyV25StageHost
    ) {
      prefetchedLegacyRef.current = true;
      void prefetchers.loadLegacyV25StageHost();
    }
  }, [stage, modern, prefetchers]);

  const handleIntentPrefetch = useCallback(
    (target: EventTarget | null) => {
      if (!(target instanceof Element)) return;
      if (target.closest('[data-testid="wb25-tab-live"], [data-testid="wb25-enter-live-btn"]')) {
        if (modern) {
          if (!prefetchedRuntimeRef.current) {
            prefetchedRuntimeRef.current = true;
            void prefetchers.loadRuntimeStage();
          }
        } else if (!prefetchedLegacyRef.current && prefetchers.loadLegacyV25StageHost) {
          prefetchedLegacyRef.current = true;
          void prefetchers.loadLegacyV25StageHost();
        }
      }
      if (
        !prefetchedLegacyRef.current &&
        prefetchers.loadLegacyV25StageHost &&
        target.closest('[data-testid="wb25-tab-perf"]')
      ) {
        prefetchedLegacyRef.current = true;
        void prefetchers.loadLegacyV25StageHost();
      }
      if (!prefetchedSettingsRef.current && target.closest('[data-testid="wb25-open-settings"]')) {
        prefetchedSettingsRef.current = true;
        void prefetchers.loadSettingsDrawer();
      }
    },
    [modern, prefetchers],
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
      const pMatched = matchPresetFromScriptArg(pRes.audit.rawModelArg, modelPresets);
      const dMatched = matchPresetFromScriptArg(decodeModelArg, modelPresets);
      const pUnresolved =
        !pMatched && isConcreteCliModelArg(pRes.audit.rawModelArg) ? pRes.audit.rawModelArg!.trim() : null;
      const dUnresolved = !dMatched && isConcreteCliModelArg(decodeModelArg) ? decodeModelArg!.trim() : null;
      const redirectedPayloadModel = resolveLegacyPresetRedirect(payload.modelId, "workbench");
      const candidatePayloadModelId = redirectedPayloadModel?.targetId ?? payload.modelId;
      const explicitPayloadModel =
        candidatePayloadModelId && modelPresets.some((m) => m.id === candidatePayloadModelId)
          ? candidatePayloadModelId
          : null;

      const extraHandoffBlockers: string[] = [];
      let handoffNotice: string | null = null;
      if (explicitPayloadModel) {
        const conflicts: string[] = [];
        if (pMatched && pMatched !== explicitPayloadModel) conflicts.push(pMatched);
        else if (pUnresolved) conflicts.push(pUnresolved);
        if (dMatched && dMatched !== explicitPayloadModel && !conflicts.includes(dMatched)) {
          conflicts.push(dMatched);
        } else if (dUnresolved && !conflicts.includes(dUnresolved)) {
          conflicts.push(dUnresolved);
        }
        if (conflicts.length > 0) {
          handoffNotice = `交接指定的模型预设「${explicitPayloadModel}」与启动命令中的模型（${conflicts.join(" / ")}）不一致，已阻断导出可执行部署包。`;
          extraHandoffBlockers.push(handoffNotice);
        }
      }

      const matchedPreset = explicitPayloadModel ?? pMatched ?? dMatched;

      if (!explicitPayloadModel) {
        const unresolvedArg = pUnresolved ?? dUnresolved;
        if (unresolvedArg) {
          setPlaying(false);
          setRestoreState({
            kind: "unrecoverable",
            code: "UNKNOWN_CLI_MODEL",
            reason: matchedPreset
              ? `交接的 P/D 启动命令包含未知模型标识「${unresolvedArg}」（另一池匹配「${matchedPreset}」），请统一模型或导入对应 config.json。`
              : `交接的启动命令包含未知模型标识「${unresolvedArg}」，请手动选择模型或导入对应 config.json。`,
          });
          return;
        }
      }

      const handoffExportBlockers = collectScriptExportBlockers(
        pRes.audit,
        decodeAuditObj,
        handoffMismatch,
        extraHandoffBlockers,
      );

      const isPd = payload.topology === "pd" || Boolean(cmd && dCmd);
      const handoffVerNorm = payload.version
        ? normalizeAscendTargetVersionInput(payload.version, { source: "command-inferred" })
        : null;
      const handoffVersionProvenance: VersionProvenance | null = handoffVerNorm?.ok
        ? {
            requestedVersion: handoffVerNorm.requestedVersion,
            effectiveVersion: handoffVerNorm.effectiveVersion,
            versionSource: handoffVerNorm.versionSource,
            wasLegacyRedirect: handoffVerNorm.wasLegacyRedirect,
          }
        : null;
      const nextOverrides: WorkbenchConfigOverrides = {
        ...pRes.audit.extractedOverrides,
        topology: isPd ? "pd" : "mixed",
        ...(resolvedCard ? { cardId: resolvedCard } : {}),
        ...(payload.weightPrecision ? { weightPrecision: payload.weightPrecision } : {}),
        ...(handoffVerNorm?.ok ? { version: handoffVerNorm.effectiveVersion } : {}),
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
      setVersionProvenanceA(handoffVersionProvenance);
      setVersionProvenanceB(null);
      setAcceptTightBudgetRisk(false);
      setSide("A");
      setActiveRecipe(null);
      setPdCmdMismatchWarning(handoffMismatch ?? handoffExportBlockers[0] ?? null);
      const handoffRedirectMsg = handoffVersionProvenance
        ? formatVersionProvenanceNotice(handoffVersionProvenance)
        : null;
      setUrlNotice(
        handoffNotice && handoffRedirectMsg
          ? `${handoffNotice} ${handoffRedirectMsg}`
          : (handoffNotice ?? handoffRedirectMsg),
      );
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
        modern,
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
    setPlaying,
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
      const v25Meta = v25BridgeRef.current?.getUrlMeta();
      const targetStage = next.stage;
      const targetSide = next.side ?? effectiveSide;
      const targetModern = next.modern !== undefined ? next.modern : modern;
      const targetModel = next.modelInput ?? modelInput;
      const targetOverridesA = next.baseline ?? next.overridesA ?? overridesA;
      const targetOverridesB =
        next.baseline !== undefined ? null : next.overridesB !== undefined ? next.overridesB : overridesB;
      const targetWorkloadPreset = next.workloadPreset ?? perfWorkloadPreset;
      const targetAxisKind = next.axisKind ?? perfAxisKind;
      const targetAxisX = next.axisX !== undefined ? next.axisX : (v25Meta?.selectedXValue ?? selectedAxisX);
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
          : (v25Meta?.activeLoadPoint ?? null);
      const targetClock = next.clockMs ?? v25Meta?.clockMs ?? pendingClockMsRef.current;
      const targetReq = next.reqId !== undefined ? next.reqId : (v25Meta?.focusedReqId ?? focusedReqId);
      const targetRange = next.rangeMs !== undefined ? next.rangeMs : viewRangeMs;
      const runId = next.baseline ? null : (targetPoint?.runId ?? v25Meta?.activeLiveSourceRunId ?? null);
      const drilledFocus = v25Meta?.drilledFocus ?? null;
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
                rangeMs: targetRange ?? [0, Math.max(1, v25Meta?.activeLiveSourceDurationMs ?? 1)],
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
        modern: targetModern,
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
      selectedAxisX,
      focusedReqId,
      viewRangeMs,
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
        setVersionProvenanceA(parsed.versionProvenanceA);
        setVersionProvenanceB(parsed.versionProvenanceB);
        setPerfWorkloadPreset(parsed.workloadPreset ?? "sweep144");
        setPerfAxisKind(parsed.axisKind ?? (parsed.stage === "perf" ? "closed" : "trace"));
        if (parsed.axisX !== null) setSelectedSweepXValue(parsed.axisX);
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
    setSelectedSweepXValue,
    setPlaying,
    setClockMs,
    modelPresets,
    sessionOnlyImport,
    modelInput.configJson,
    modelInput.presetId,
    importedAisBench,
    measurement,
    rawTrafficCsv,
    clearDrillState,
  ]);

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
    versionProvenanceB,
    acceptTightBudgetRisk,
    reportA,
    activeReport,
    runtimeLoad,
    measurement,
    pdCmdMismatchWarning,
    canEnterLiveFromDeploy,
    hasValidDrilledSource: Boolean(v25BridgeRef.current?.hasValidDrilledSource()),
    calibratedOverrides,
    parsedAnchorRef,
    anchoredRunIdRef,
    setSelectedSweepXValue,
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
    setVersionProvenanceA,
    setVersionProvenanceB,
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
    const defaultResetSlo = defaultRuntimeLoad("pd").slo;
    setSlo(defaultResetSlo);
    setImportedAisBench(null);
    setMeasurement(null);
    setSessionOnlyImport(false);
    setConnectorNote(null);
    setOverridesA(DEPLOYMENT_DEFAULTS);
    setOverridesB(null);
    setVersionProvenanceA(null);
    setVersionProvenanceB(null);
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
      slo: defaultResetSlo,
      modern: true,
      existingParams: searchParams,
    });
    cleanParams.set("wb.surface", "2");
    setSearchParams(cleanParams, { replace: true });
  }, [searchParams, setSearchParams, clearDrillState, setPlaying]);

  const handleImportModelSelection = useCallback(
    ({ model, scriptText: script, overrides, load, jobs, versionProvenance }: ModelSelection) => {
      if (load) {
        setLoadDraft(load);
        setSlo(load.slo);
        setCustomJobs(jobs);
        setExternalWorkload(null);
        showModelDrawer(false);
      } else {
        setCustomJobs(jobs);
        setExternalWorkload(null);
        if (!jobs) setRawTrafficCsv(GLM52_SYNTHETIC_TRACE_CSV);
      }
      setPlaying(false);
      clearDrillState();
      setLayerLensTarget(null);
      setAcceptTightBudgetRisk(false);
      setOverridesB(null);
      setVersionProvenanceA(versionProvenance ?? null);
      setVersionProvenanceB(null);
      setSide("A");
      setActivePrescriptionId(null);
      setModelInput(model);
      setScriptText(script);
      setOverridesA(overrides);
      setActiveRecipe(null);
      setPdCmdMismatchWarning(overrides.exportBlockReasons?.[0] ?? null);
      setUrlNotice(versionProvenance ? formatVersionProvenanceNotice(versionProvenance) : null);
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
          externalWorkload: null,
          recipe: null,
          acceptTightBudgetRisk: false,
          ...(load ? { loadDraft: load, slo: load.slo } : {}),
          sessionOnlyImport: isSessionOnly,
        },
        "replace",
      );
    },
    [stage, clearDrillState, syncUrl, setPlaying, setClockMs],
  );

  const handleSelectModelPreset = useCallback(
    (presetId: string) => {
      const nextModel: WorkbenchModelInput = { presetId };
      const nextOverrides: WorkbenchConfigOverrides = {};
      setModelInput(nextModel);
      setScriptText(formatDefaultScriptForPreset(presetId));
      setOverridesA(nextOverrides);
      setOverridesB(null);
      setCustomJobs(undefined);
      setRawTrafficCsv(GLM52_SYNTHETIC_TRACE_CSV);
      setExternalWorkload(null);
      setAcceptTightBudgetRisk(false);
      setSide("A");
      setActiveRecipe(null);
      setActivePrescriptionId(null);
      setPdCmdMismatchWarning(null);
      setUrlNotice(null);
      setConnectorNote(null);
      clearDrillState();
      setLayerLensTarget(null);
      setImportedAisBench(null);
      setMeasurement(null);
      setSessionOnlyImport(false);
      setRevision((r) => r + 1);
      syncUrl(
        {
          stage,
          side: "A",
          modelInput: nextModel,
          baseline: nextOverrides,
          overridesB: null,
          externalWorkload: null,
          recipe: null,
          acceptTightBudgetRisk: false,
          sessionOnlyImport: false,
        },
        "push",
      );
    },
    [stage, clearDrillState, syncUrl],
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
      setVersionProvenanceA(null);
      setVersionProvenanceB(null);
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

  const rawActiveVersionProvenance =
    effectiveSide === "B" && overridesB ? versionProvenanceB : versionProvenanceA;
  const activeVersionProvenance =
    rawActiveVersionProvenance &&
    rawActiveVersionProvenance.effectiveVersion === activeReport.effectiveConfig.version
      ? rawActiveVersionProvenance
      : null;

  return {
    searchParams,
    initialParsed,
    parsedAnchorRef,
    anchoredRunIdRef,
    v25BridgeRef,
    pendingClockMsRef,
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
    versionProvenanceA,
    versionProvenanceB,
    activeVersionProvenance,
    initialRank,
    highlightedKnobId,
    setHighlightedKnobId,
    causalSegment,
    setCausalSegment,
    effectiveOverridesA,
    effectiveOverridesB,
    acceptTightBudgetRisk,
    stage,
    modern,
    runtime,
    setView,
    effectiveSide,
    hasSideB,
    setSide,
    reportA,
    reportB,
    activeReport,
    runtimeLoad,
    changeLoad,
    replayMemory,
    projectionA,
    projectionB,
    activeProjection,
    activePrescriptionId,
    canEnterLiveFromDeploy,
    isConditionalSim,
    calibratedOverrides,
    coldRestoreActive,
    setColdRestoreActive,
    restoreState,
    setRestoreState,
    selectedPool,
    setSelectedPool,
    selectedAxisX,
    focusedReqId,
    setFocusedReqId,
    focusedInstanceId,
    setFocusedInstanceId,
    viewRangeMs,
    setViewRangeMs,
    activeFocusEventId,
    setActiveFocusEventId,
    layerLensTarget,
    setLayerLensTarget,
    setPlaying,
    setClockMs,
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
    importedAisBench,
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
    deployDeficitLabel,
    shellStyle,
  };
}

export type WorkbenchControllerResult = ReturnType<typeof useWorkbenchController>;
