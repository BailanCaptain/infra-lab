import type React from "react";
import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useSearchParams } from "react-router";
import type { Measurement } from "@/sim/pareto/a3/aisBenchReconcile";
import { resolveLegacyPresetRedirect } from "../../../../../sim/modelspec/legacyRedirects";
import { resolveModelFromHfConfigJsonFast } from "../../../../../sim/modelspec/modelResolution";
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
import type { PoolRole } from "../../../../../sim/pareto/a3/workbenchContracts";
import {
  DUAL_DECODE,
  defaultRuntimeLoad,
  type RuntimeLoad,
} from "../../../../../sim/pareto/a3/workbenchSnapshots";
import type { Side, Slo } from "../../../../../sim/pareto/a3/workbenchV25Contracts";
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
  getLoadedDeploymentScene,
  hasDeploymentSceneLoadFailed,
  hasWebGL2Support,
  isSaveDataActive,
} from "../../v2/scene/deploymentSceneLoader";
import {
  buildClassifiedScriptParams,
  checkWorkbenchDeploymentBounds,
  evaluateWorkbenchDeployment,
  GLM52_CHALLENGE_ID,
  GLM52_SYNTHETIC_TRACE_CSV,
  listWorkbenchModelPresets,
  parseWorkbenchTrafficCsv,
} from "../../workbenchDeployBridge";
import type { SettingsDrawerTabId } from "./SettingsDrawer";
import {
  type ExternalWorkloadV25,
  type GoldenRecipeIdV25,
  type PerfWorkloadPresetV25,
  parseV25UrlParams,
  type RestoreStateV25,
  serializeV25UrlParams,
  validateDeploymentBounds,
  workbenchSessionParams,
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
  type RuntimePanel,
  resolveWorkbenchUrlSnapshot,
  safeParseWorkbenchScript,
  utf8ByteLength,
  type WorkbenchView,
} from "./urlSnapshotResolver";
import { type SyncUrlPatch, useWorkbenchTopologyActions } from "./useWorkbenchTopologyActions";
import { useWorkbenchV25Viewport } from "./useWorkbenchV25Viewport";
import { formatDefaultScriptForPreset } from "./workbenchV25State";

export function useWorkbenchController(prefetchers: {
  readonly loadRuntimeStage: () => Promise<unknown>;
  readonly loadSettingsDrawer: () => Promise<unknown>;
  readonly loadDeploymentScene?: () => Promise<unknown>;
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
  const [anchor, setAnchor] = useState(initialParsed);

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
  const [initialPool, setInitialPool] = useState<"prefill" | "decode" | null>(
    () => initialParsed.initialPool,
  );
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
  const stage = view.stage;
  const panel = view.stage === "live" ? view.panel : undefined;
  const setStage = useCallback((nextStage: "deploy" | "live") => {
    if (
      nextStage === "deploy" &&
      typeof window !== "undefined" &&
      import.meta.env.MODE !== "test" &&
      hasWebGL2Support() &&
      !getLoadedDeploymentScene() &&
      !hasDeploymentSceneLoadFailed()
    ) {
      startTransition(() => {
        setView({ surface: "modern", stage: nextStage });
      });
      return;
    }
    setView({ surface: "modern", stage: nextStage });
  }, []);
  const [loadDraft, setLoadDraft] = useState<RuntimeLoad | null>(() => initialSnapshot.loadDraft);
  const replayMemory = useRef(new Map<string, { clock: number; speed: number }>());
  const [side, setSide] = useState<Side>(() => (initialSnapshot.overridesB ? initialParsed.side : "A"));
  const [restoreState, setRestoreState] = useState<RestoreStateV25>(() => {
    if (initialSnapshot.parseError) {
      return {
        kind: "unrecoverable",
        code: initialSnapshot.parseError.code,
        reason: initialSnapshot.parseError.reason,
      };
    }
    return { kind: "ready" };
  });

  const selectedLayerIndex = initialParsed.layer ?? 33;
  const [selectedPool, setSelectedPool] = useState<PoolRole>("mixed");

  const [modelslimReady, setModelslimReady] = useState<boolean>(() => isModelslimLoaded());
  const [perfWorkloadPreset, setPerfWorkloadPreset] = useState<PerfWorkloadPresetV25>(
    () => initialParsed.workloadPreset ?? "sweep144",
  );
  const [slo, setSlo] = useState<Slo>(() => initialSnapshot.slo);
  const [importedAisBench, setImportedAisBench] = useState<AisBenchImportResult | null>(null);

  const [settingsOpen, setSettingsOpen] = useState<boolean>(() => Boolean(initialParsed.knobId));
  const [settingsMounted, setSettingsMounted] = useState<boolean>(() => Boolean(initialParsed.knobId));
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsDrawerTabId>("model");
  const [settingsInitialPool, setSettingsInitialPool] = useState<"prefill" | "decode">(
    () => initialParsed.initialPool ?? "prefill",
  );
  const [settingsFocusTarget, setSettingsFocusTarget] = useState<"default" | "script">("default");
  const openSettingsDrawer = useCallback(
    (opts?: {
      readonly tab?: SettingsDrawerTabId;
      readonly pool?: "prefill" | "decode";
      readonly focus?: "default" | "script";
    }) => {
      setSettingsInitialTab(opts?.tab ?? "model");
      if (opts?.pool) setSettingsInitialPool(opts.pool);
      setSettingsFocusTarget(opts?.focus ?? "default");
      setSettingsOpen(true);
    },
    [],
  );
  const paramsButtonRef = useRef<HTMLButtonElement | null>(null);
  const prefetchedRuntimeRef = useRef<boolean>(false);
  const prefetchedSettingsRef = useRef<boolean>(false);
  const prefetchedDeploySceneRef = useRef<boolean>(false);
  const [modelDrawer, showModelDrawer] = useState(false);
  const [measurement, setMeasurement] = useState<Measurement | null>(null);

  useEffect(() => {
    if (settingsOpen) setSettingsMounted(true);
  }, [settingsOpen]);

  const prefetchRuntime = useCallback(() => {
    if (!prefetchedRuntimeRef.current) {
      prefetchedRuntimeRef.current = true;
      void prefetchers.loadRuntimeStage().catch(() => {});
    }
  }, [prefetchers]);

  useEffect(() => {
    if (stage === "live" && restoreState.kind === "ready") prefetchRuntime();
  }, [stage, restoreState.kind, prefetchRuntime]);

  const handleIntentPrefetch = useCallback(
    (target: EventTarget | null) => {
      if (!(target instanceof Element)) return;
      if (target.closest('[data-testid="wb25-tab-live"], [data-testid="wb25-enter-live-btn"]'))
        prefetchRuntime();
      if (
        !prefetchedDeploySceneRef.current &&
        prefetchers.loadDeploymentScene &&
        hasWebGL2Support() &&
        !isSaveDataActive() &&
        target.closest('[data-testid="wb25-tab-deploy"]')
      ) {
        prefetchedDeploySceneRef.current = true;
        void prefetchers.loadDeploymentScene().catch(() => {});
      }
      if (
        !prefetchedSettingsRef.current &&
        target.closest(
          '[data-testid="wb25-open-settings"], [data-testid="wb2-tree-open-settings"], [data-testid="wb2-tree-open-script"]',
        )
      ) {
        prefetchedSettingsRef.current = true;
        void prefetchers.loadSettingsDrawer().catch(() => {});
      }
    },
    [prefetchRuntime, prefetchers],
  );

  // Absorb in-app Doctor/CLI handoff payloads ONLY after navigation commits to this destination workbench.
  const handoffSeqParam = searchParams.get("handoffSeq");
  const consumedHandoffSeqRef = useRef<number | null>(null);
  useEffect(() => {
    const applyDoctorPayload = (payload: DoctorHandoffPayload) => {
      const cmd = payload.commandText?.trim();
      const dCmd = payload.decodeCommandText?.trim();
      if (!cmd && !dCmd) return;

      const resolvedCard = payload.cardId ?? hardwareFamilyToCardId(payload.hardwareFamily, cmd || dCmd);
      const decodeCard = hardwareFamilyToCardId(payload.decodeHardwareFamily, dCmd);

      const primaryScript = cmd || dCmd || "";
      const pRes = safeParseWorkbenchScript(primaryScript);
      if (!pRes.ok) {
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
          setRestoreState({
            kind: "unrecoverable",
            code: "INVALID_COMMAND_PARAM",
            reason: `交接的 Decode 启动命令解析失败：${dRes.reason}`,
          });
          return;
        }
        decodeAuditObj = dRes.audit;
        decodeOv = extractDecodeOverridesFromAudit(dRes.audit, pRes.audit);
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
        ...(isPd && decodeCard ? { decodeCardId: decodeCard } : {}),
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
        setRestoreState({
          kind: "unrecoverable",
          code: "DEPLOYMENT_BOUNDS_EXCEEDED",
          reason: resolvedBoundsReason,
        });
        return;
      }

      setRestoreState({ kind: "ready" });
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
        modern: true,
        sessionOnlyImport: false,
        acceptTightBudgetRisk: false,
        existingParams: searchParams,
      });
      serialized.set("wb.surface", "2");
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
    searchParams,
    setSearchParams,
    setStage,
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
    try {
      return evaluateWorkbenchDeployment({
        model: modelInput,
        scriptText,
        overrides: effectiveOverridesA,
        ...(customJobs ? { jobs: customJobs } : {}),
      });
    } catch {
      return evaluateWorkbenchDeployment({
        model: { presetId: GLM52_CHALLENGE_ID },
        scriptText: "",
        overrides: {},
      });
    }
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
    try {
      return evaluateWorkbenchDeployment({
        model: modelInput,
        scriptText,
        overrides: effectiveOverridesB,
        ...(customJobs ? { jobs: customJobs } : {}),
      });
    } catch {
      return null;
    }
  }, [restoreState.kind, modelInput, scriptText, effectiveOverridesB, customJobs, modelslimReady]);

  const hasSideB = overridesB !== null && reportB !== null;
  const effectiveSide: Side = hasSideB ? side : "A";
  const activeReport = effectiveSide === "B" && reportB ? reportB : reportA;
  const runtimeLoad = useMemo(
    () => ({ ...(loadDraft ?? defaultRuntimeLoad(activeReport.effectiveConfig.topology)), slo }),
    [activeReport.effectiveConfig.topology, loadDraft, slo],
  );
  const runtime = stage === "live" && restoreState.kind !== "unrecoverable";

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
        restoreState.kind === "unrecoverable"
      ) {
        return;
      }
      const targetStage = next.stage;
      const targetSide = next.side ?? effectiveSide;
      const targetPanel = next.panel === undefined ? panel : next.panel;
      const targetModel = next.modelInput ?? modelInput;
      const targetOverridesA = next.baseline ?? next.overridesA ?? overridesA;
      const targetOverridesB =
        next.baseline !== undefined ? null : next.overridesB !== undefined ? next.overridesB : overridesB;
      const targetWorkloadPreset = next.workloadPreset ?? perfWorkloadPreset;
      const isPerf = targetStage === "perf" || (targetStage === "live" && targetPanel === "perf");
      const detailed = isPerf || (targetStage === "live" && targetPanel === "timeline");
      const targetAxisKind = next.axisKind ?? anchor.axisKind ?? (isPerf ? "closed" : "trace");
      const targetAxisX = next.axisX === undefined ? anchor.axisX : next.axisX;
      const targetExternalWorkload =
        next.externalWorkload !== undefined ? next.externalWorkload : externalWorkload;
      const targetLoadDraft = next.loadDraft !== undefined ? next.loadDraft : loadDraft;
      const targetSlo = next.slo ?? slo;
      const targetSessionOnlyImport =
        next.sessionOnlyImport !== undefined
          ? next.sessionOnlyImport
          : Boolean(sessionOnlyImport || targetModel.configJson || importedAisBench || measurement);
      const point = next.point;
      const serialized = serializeV25UrlParams({
        stage: isPerf ? "perf" : targetStage,
        side: targetSide,
        experimentId,
        axis: !detailed
          ? null
          : (point?.axis ??
            (targetAxisKind === "closed"
              ? { kind: "closed", concurrency: targetAxisX ?? 24 }
              : targetAxisKind === "open"
                ? { kind: "open", rate: targetAxisX ?? 4, burstiness: 1, clientCap: null }
                : { kind: "trace", traceKey: "current-trace" })),
        pointId: point?.id ?? next.focus?.pointId ?? null,
        runId: next.focus?.runId ?? point?.runId ?? null,
        focus: next.focus ?? null,
        align: "absolute",
        recipe: next.recipe !== undefined ? next.recipe : activeRecipe,
        presetId: targetModel.presetId !== GLM52_CHALLENGE_ID ? (targetModel.presetId ?? null) : null,
        workloadPreset: targetWorkloadPreset,
        overridesA: targetOverridesA,
        overridesB: targetOverridesB,
        externalWorkload: targetExternalWorkload,
        runtimeLoad: targetLoadDraft,
        slo: targetSlo,
        modern: !detailed,
        sessionOnlyImport: targetSessionOnlyImport,
        acceptTightBudgetRisk: next.acceptTightBudgetRisk ?? acceptTightBudgetRisk,
        existingParams: searchParams,
      });
      serialized.set("wb.surface", "2");
      if (targetStage === "live" && targetPanel === "timeline") serialized.set("wb.panel", "timeline");
      if (targetStage === "live" && targetPanel === "compare") serialized.set("stage", "compare");
      if (detailed) setAnchor(parseV25UrlParams(serialized));
      preserveWikiBackParams(serialized, searchParams);
      setSearchParams(serialized, {
        replace: mode === "replace",
        state: { studioSession: stableSessionKeyRef.current },
      });
    },
    [
      restoreState.kind,
      panel,
      anchor,
      effectiveSide,
      experimentId,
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
    syncUrl({ stage }, "replace");
  }, [stage, restoreState.kind, handoffSeqParam, searchParams, syncUrl]);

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
      setAnchor(parsed);
      isRestoringPopRef.current = true;
      if (snap.parseError) {
        setRestoreState({
          kind: "unrecoverable",
          code: snap.parseError.code,
          reason: snap.parseError.reason,
        });
      } else {
        setRestoreState({ kind: "ready" });
        if (
          snap.view.stage === "deploy" &&
          typeof window !== "undefined" &&
          import.meta.env.MODE !== "test" &&
          hasWebGL2Support() &&
          !getLoadedDeploymentScene() &&
          !hasDeploymentSceneLoadFailed()
        ) {
          startTransition(() => {
            setView(snap.view);
          });
        } else {
          setView(snap.view);
        }
        setPdCmdMismatchWarning(snap.pdCmdMismatchWarning);
        setUrlNotice(snap.urlNotice);
        setInitialRank(parsed.initialRank);
        setInitialPool(parsed.initialPool);
        setSettingsInitialPool(parsed.initialPool ?? "prefill");
        setHighlightedKnobId(parsed.knobId);
        if (parsed.knobId) setSettingsOpen(true);
        setSide(snap.overridesB ? parsed.side : "A");
        setActiveRecipe(parsed.recipe);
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
        setRevision((r) => r + 1);
      }
      window.setTimeout(() => {
        isRestoringPopRef.current = false;
      }, 0);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [
    modelPresets,
    sessionOnlyImport,
    modelInput.configJson,
    modelInput.presetId,
    importedAisBench,
    measurement,
    rawTrafficCsv,
  ]);

  const rawActiveVersionProvenance =
    effectiveSide === "B" && overridesB ? versionProvenanceB : versionProvenanceA;
  const activeVersionProvenance =
    rawActiveVersionProvenance &&
    rawActiveVersionProvenance.effectiveVersion === activeReport.effectiveConfig.version
      ? rawActiveVersionProvenance
      : null;

  const topologyActions = useWorkbenchTopologyActions({
    stage,
    runtime,
    effectiveSide,
    restoreState,
    revision,
    modelInput,
    scriptText,
    customJobs,
    overridesA,
    overridesB,
    versionProvenanceB,
    activeVersionProvenance,
    acceptTightBudgetRisk,
    reportA,
    activeReport,
    runtimeLoad,
    measurement,
    pdCmdMismatchWarning,
    canEnterLiveFromDeploy,
    calibratedOverrides,
    syncUrl,
    setStage,
    setSide,
    setRevision,
    setExperimentId,
    setModelInput,
    setOverridesA,
    setOverridesB,
    setVersionProvenanceA,
    setVersionProvenanceB,
    setAcceptTightBudgetRisk,
    setActiveRecipe,
    setPdCmdMismatchWarning,
    setConnectorNote,
    setImportedAisBench,
    setMeasurement,
    showModelDrawer,
  });

  // Fresh sessions discard private imports, stale anchors and worker state together.
  const startSession = useCallback(
    (recipe: GoldenRecipeIdV25 | null) => {
      setSearchParams(workbenchSessionParams(recipe, searchParams), { replace: recipe === null });
    },
    [searchParams, setSearchParams],
  );

  const navigateRuntime = useCallback(
    (
      target: RuntimePanel | null,
      patch: Omit<SyncUrlPatch, "stage" | "panel"> = {},
      mode: "push" | "replace" = "push",
    ) => {
      setView(
        target ? { surface: "modern", stage: "live", panel: target } : { surface: "modern", stage: "live" },
      );
      if (patch.side) setSide(patch.side);
      if (patch.workloadPreset) setPerfWorkloadPreset(patch.workloadPreset);
      if (patch.recipe === null) setActiveRecipe(null);
      syncUrl(
        { ...patch, stage: target === "perf" ? "perf" : "live", panel: target === "perf" ? null : target },
        mode,
      );
    },
    [syncUrl],
  );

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
      setAcceptTightBudgetRisk(false);
      setOverridesB(null);
      setVersionProvenanceA(versionProvenance ?? null);
      setVersionProvenanceB(null);
      setSide("A");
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
    [stage, syncUrl],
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
      setPdCmdMismatchWarning(null);
      setUrlNotice(null);
      setConnectorNote(null);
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
    [stage, syncUrl],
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
      setPdCmdMismatchWarning(scriptBlockers[0] ?? null);
      setImportedAisBench(null);
      setSessionOnlyImport(true);
      setRevision((r) => r + 1);
      syncUrl(
        { stage, modelInput: nextModel, baseline: nextOverrides, sessionOnlyImport: true, recipe: null },
        "replace",
      );
      return null;
    },
    [modelPresets, modelInput, customJobs, stage, syncUrl],
  );

  const handleImportConfigJson = useCallback(
    (jsonText: string): string | null => {
      if (utf8ByteLength(jsonText) > MAX_IMPORT_JSON_BYTES) return "config.json 不能超过 1 MiB。";
      const resolved = resolveModelFromHfConfigJsonFast(jsonText);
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
      setPdCmdMismatchWarning(null);
      setConnectorNote(null);
      setImportedAisBench(null);
      setSessionOnlyImport(true);
      setRevision((r) => r + 1);
      syncUrl(
        { stage, modelInput: nextModel, baseline: {}, sessionOnlyImport: true, recipe: null },
        "replace",
      );
      return null;
    },
    [customJobs, stage, syncUrl],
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
      setImportedAisBench(null);
      setSessionOnlyImport(true);
      setRevision((r) => r + 1);
      syncUrl({ stage, sessionOnlyImport: true, recipe: null }, "replace");
      return null;
    },
    [stage, syncUrl],
  );

  const handleImportAisBench = useCallback(
    (result: AisBenchImportResult) => {
      setImportedAisBench(result);
      setSessionOnlyImport(true);
      setView({ surface: "modern", stage: "live", panel: "perf" });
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
            sessionOnlyImport: true,
          },
          "push",
        );
        setSide("B");
      } else {
        syncUrl({ stage: "perf", sessionOnlyImport: true }, "push");
      }
    },
    [calibratedOverrides, effectiveSide, overridesA, overridesB, syncUrl],
  );

  const classifiedParams = useMemo(() => buildClassifiedScriptParams(activeReport), [activeReport]);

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
    anchor,
    panel,
    navigateRuntime,
    handleLoadGoldenRecipe: startSession,
    handleResetFromUnrecoverable: () => startSession(null),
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
    activeVersionProvenance,
    initialRank,
    initialPool,
    highlightedKnobId,
    setHighlightedKnobId,
    causalSegment,
    setCausalSegment,
    effectiveOverridesA,
    effectiveOverridesB,
    acceptTightBudgetRisk,
    stage,
    effectiveSide,
    hasSideB,
    reportA,
    reportB,
    activeReport,
    runtimeLoad,
    changeLoad,
    replayMemory,
    projectionA,
    projectionB,
    activeProjection,
    canEnterLiveFromDeploy,
    isConditionalSim,
    calibratedOverrides,
    restoreState,
    setRestoreState,
    perfWorkloadPreset,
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
    settingsInitialPool,
    setSettingsInitialPool,
    settingsFocusTarget,
    openSettingsDrawer,
    paramsButtonRef,
    modelDrawer,
    showModelDrawer,
    syncUrl,
    handleIntentPrefetch,
    handleImportModelSelection,
    handleSelectModelPreset,
    handleApplyScript,
    handleImportConfigJson,
    handleImportTrafficCsv,
    handleImportAisBench,
    ...topologyActions,
    classifiedParams,
    shellStyle,
  };
}

export type WorkbenchControllerResult = ReturnType<typeof useWorkbenchController>;
