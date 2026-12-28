import { useCallback, useRef } from "react";
import type { Measurement } from "@/sim/pareto/a3/aisBenchReconcile";
import type { AisBenchImportResult } from "../../../../../sim/pareto/a3/aisBenchImport";
import type { Job } from "../../../../../sim/pareto/a3/events";
import type { PdGatewayPolicy } from "../../../../../sim/pareto/a3/pdEvents";
import type {
  WorkbenchConfigOverrides,
  WorkbenchDeploymentReport,
  WorkbenchModelInput,
} from "../../../../../sim/pareto/a3/trace/types";
import type { RequestId } from "../../../../../sim/pareto/a3/workbenchContracts";
import {
  DUAL_DECODE,
  defaultRuntimeLoad,
  type RuntimeLoad,
} from "../../../../../sim/pareto/a3/workbenchSnapshots";
import {
  DEFAULT_V25_SLO,
  type DeploymentPrescriptionV25,
  type Focus,
  type LoadPoint,
  type ScoreLayerLensTargetV25,
  type Side,
  type Slo,
  type Stage,
  type TimeRange,
} from "../../../../../sim/pareto/a3/workbenchV25Contracts";
import type { VersionProvenance } from "../../../../../sim/rules/versionNormalization";
import type { ExperimentActions } from "../../v2/ExperimentMenu";
import {
  buildCleanTopologySwitchOverrides,
  buildPdGatewayAbOverrides,
  evaluateWorkbenchDeployment,
  extractCleanPdPoolOverrides,
  GLM52_CHALLENGE_ID,
} from "../../workbenchDeployBridge";
import {
  type ExternalWorkloadV25,
  GOLDEN_RECIPE_CONFIGS_V25,
  type GoldenRecipeIdV25,
  type ParsedV25UrlState,
  type PerfAxisKindV25,
  type PerfWorkloadPresetV25,
  type RestoreStateV25,
  validateDeploymentBounds,
} from "./urlCodecV25";
import type { WorkbenchView } from "./urlSnapshotResolver";
import { areOverridesEqual, formatDefaultScriptForPreset } from "./workbenchV25State";

export interface SyncUrlPatch {
  readonly stage: Stage;
  readonly side?: Side;
  readonly clockMs?: number;
  readonly reqId?: RequestId | null;
  readonly rangeMs?: TimeRange | undefined;
  readonly focus?: Focus | null;
  readonly point?: LoadPoint | null;
  readonly recipe?: string | null;
  readonly acceptTightBudgetRisk?: boolean;
  readonly baseline?: WorkbenchConfigOverrides;
  readonly overridesA?: WorkbenchConfigOverrides;
  readonly overridesB?: WorkbenchConfigOverrides | null;
  readonly modelInput?: WorkbenchModelInput;
  readonly workloadPreset?: PerfWorkloadPresetV25;
  readonly axisKind?: PerfAxisKindV25;
  readonly axisX?: number | null;
  readonly modern?: boolean;
  readonly externalWorkload?: ExternalWorkloadV25 | null;
  readonly loadDraft?: RuntimeLoad | null;
  readonly slo?: Slo;
  readonly sessionOnlyImport?: boolean;
  readonly ignoreUnrecoverable?: boolean;
}

export interface WorkbenchTopologyActionsInput {
  readonly stage: Stage;
  readonly modern: boolean;
  readonly runtime: boolean;
  readonly effectiveSide: Side;
  readonly restoreState: RestoreStateV25;
  readonly revision: number;
  readonly activeRecipe: string | null;
  readonly modelInput: WorkbenchModelInput;
  readonly scriptText: string;
  readonly customJobs: readonly Job[] | undefined;
  readonly overridesA: WorkbenchConfigOverrides;
  readonly overridesB: WorkbenchConfigOverrides | null;
  readonly versionProvenanceB?: VersionProvenance | null;
  readonly acceptTightBudgetRisk: boolean;
  readonly reportA: WorkbenchDeploymentReport;
  readonly activeReport: WorkbenchDeploymentReport;
  readonly runtimeLoad: RuntimeLoad;
  readonly measurement: Measurement | null;
  readonly pdCmdMismatchWarning: string | null;
  readonly canEnterLiveFromDeploy: boolean;
  readonly hasValidDrilledSource: boolean;
  readonly calibratedOverrides: WorkbenchConfigOverrides | null;
  readonly parsedAnchorRef: React.MutableRefObject<ParsedV25UrlState>;
  readonly anchoredRunIdRef: React.MutableRefObject<string | null>;
  readonly setSelectedSweepXValue: (x: number) => void;
  readonly syncUrl: (next: SyncUrlPatch, mode: "push" | "replace") => void;
  readonly setStage: (nextStage: Stage) => void;
  readonly setView: React.Dispatch<React.SetStateAction<WorkbenchView>>;
  readonly setSide: React.Dispatch<React.SetStateAction<Side>>;
  readonly setPlaying: React.Dispatch<React.SetStateAction<boolean>>;
  readonly setRevision: React.Dispatch<React.SetStateAction<number>>;
  readonly setExperimentId: React.Dispatch<React.SetStateAction<string>>;
  readonly setModelInput: React.Dispatch<React.SetStateAction<WorkbenchModelInput>>;
  readonly setScriptText: React.Dispatch<React.SetStateAction<string>>;
  readonly setCustomJobs: React.Dispatch<React.SetStateAction<readonly Job[] | undefined>>;
  readonly setOverridesA: React.Dispatch<React.SetStateAction<WorkbenchConfigOverrides>>;
  readonly setOverridesB: React.Dispatch<React.SetStateAction<WorkbenchConfigOverrides | null>>;
  readonly setVersionProvenanceA?: React.Dispatch<React.SetStateAction<VersionProvenance | null>>;
  readonly setVersionProvenanceB?: React.Dispatch<React.SetStateAction<VersionProvenance | null>>;
  readonly setAcceptTightBudgetRisk: React.Dispatch<React.SetStateAction<boolean>>;
  readonly setActiveRecipe: React.Dispatch<React.SetStateAction<string | null>>;
  readonly setActivePrescriptionId: React.Dispatch<React.SetStateAction<string | null>>;
  readonly setPdCmdMismatchWarning: React.Dispatch<React.SetStateAction<string | null>>;
  readonly setConnectorNote: React.Dispatch<React.SetStateAction<string | null>>;
  readonly setExternalWorkload: React.Dispatch<React.SetStateAction<ExternalWorkloadV25 | null>>;
  readonly setLoadDraft: React.Dispatch<React.SetStateAction<RuntimeLoad | null>>;
  readonly setSlo: React.Dispatch<React.SetStateAction<Slo>>;
  readonly setImportedAisBench: React.Dispatch<React.SetStateAction<AisBenchImportResult | null>>;
  readonly setMeasurement: React.Dispatch<React.SetStateAction<Measurement | null>>;
  readonly setSessionOnlyImport: React.Dispatch<React.SetStateAction<boolean>>;
  readonly setRestoreState: React.Dispatch<React.SetStateAction<RestoreStateV25>>;
  readonly setColdRestoreActive: React.Dispatch<React.SetStateAction<boolean>>;
  readonly setPerfAxisKind: React.Dispatch<React.SetStateAction<PerfAxisKindV25>>;
  readonly setPerfWorkloadPreset: React.Dispatch<React.SetStateAction<PerfWorkloadPresetV25>>;
  readonly setFocusedReqId: React.Dispatch<React.SetStateAction<RequestId | null>>;
  readonly setClockMs: React.Dispatch<React.SetStateAction<number>>;
  readonly setViewRangeMs: React.Dispatch<React.SetStateAction<TimeRange | undefined>>;
  readonly setActiveFocusEventId: React.Dispatch<React.SetStateAction<string | null>>;
  readonly setLayerLensTarget: React.Dispatch<React.SetStateAction<ScoreLayerLensTargetV25 | null>>;
  readonly showModelDrawer: React.Dispatch<React.SetStateAction<boolean>>;
  readonly clearDrillState: () => void;
}

export function useWorkbenchTopologyActions(input: WorkbenchTopologyActionsInput) {
  const {
    stage,
    modern,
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
    acceptTightBudgetRisk,
    reportA,
    activeReport,
    runtimeLoad,
    measurement,
    pdCmdMismatchWarning,
    canEnterLiveFromDeploy,
    hasValidDrilledSource,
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
  } = input;

  const lastPdPoolRef = useRef<{
    modelKey: string;
    pool: Partial<WorkbenchConfigOverrides>;
  } | null>(null);
  const currentModelKey = activeReport.model.id;

  const handleSelectStage = useCallback(
    (nextStage: Stage) => {
      setPlaying(false);
      if (restoreState.kind === "unrecoverable") return;
      if (nextStage === "live") {
        if (!canEnterLiveFromDeploy && !hasValidDrilledSource) return;
      }
      const nextModern = nextStage === "perf" ? false : modern;
      setStage(nextStage);
      syncUrl({ stage: nextStage, modern: nextModern }, "push");
    },
    [restoreState.kind, canEnterLiveFromDeploy, hasValidDrilledSource, modern, syncUrl, setStage, setPlaying],
  );

  const handleAcceptTightBudgetRisk = useCallback(() => {
    setPlaying(false);
    setAcceptTightBudgetRisk(true);
    setRevision((r) => r + 1);
    syncUrl({ stage, acceptTightBudgetRisk: true }, "replace");
  }, [stage, syncUrl, setPlaying, setAcceptTightBudgetRisk, setRevision]);

  const handlePatchDraftB = useCallback(
    (patch: Partial<WorkbenchConfigOverrides>) => {
      setPlaying(false);
      clearDrillState();
      setLayerLensTarget(null);
      setImportedAisBench(null);
      setActivePrescriptionId(null);
      setActiveRecipe(null);
      const prevBase = overridesB ?? overridesA;
      const rawMerged = { ...prevBase, ...patch } as Record<string, unknown>;
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined) delete rawMerged[k];
      }
      const merged = rawMerged as WorkbenchConfigOverrides;
      const nextB = areOverridesEqual(overridesA, merged) ? null : merged;
      if (acceptTightBudgetRisk && nextB !== null && validateDeploymentBounds(nextB) === null) {
        try {
          const prevEval = evaluateWorkbenchDeployment({
            model: modelInput,
            scriptText,
            overrides: { ...prevBase, allowTightBudgetConditional: false },
            ...(customJobs ? { jobs: customJobs } : {}),
          });
          const nextEval = evaluateWorkbenchDeployment({
            model: modelInput,
            scriptText,
            overrides: { ...nextB, allowTightBudgetConditional: false },
            ...(customJobs ? { jobs: customJobs } : {}),
          });
          const prevKv = prevEval.kvCapacity;
          const nextKv = nextEval.kvCapacity;
          const pressureIncreased =
            nextKv.usableBlocksPerDpLane < prevKv.usableBlocksPerDpLane ||
            nextKv.blocksNeededForMaxModelLen > prevKv.blocksNeededForMaxModelLen ||
            nextKv.singleSeqBlockDeficit > prevKv.singleSeqBlockDeficit ||
            !nextEval.canBoot;
          if (pressureIncreased) {
            setAcceptTightBudgetRisk(false);
            syncUrl({ stage, acceptTightBudgetRisk: false }, "replace");
          }
        } catch {
          setAcceptTightBudgetRisk(false);
        }
      }
      setOverridesB(nextB);
      setSide("B");
      setRevision((r) => r + 1);
    },
    [
      overridesA,
      overridesB,
      acceptTightBudgetRisk,
      modelInput,
      scriptText,
      customJobs,
      stage,
      syncUrl,
      clearDrillState,
      setPlaying,
      setLayerLensTarget,
      setImportedAisBench,
      setActivePrescriptionId,
      setActiveRecipe,
      setAcceptTightBudgetRisk,
      setOverridesB,
      setSide,
      setRevision,
    ],
  );

  const handleSelectPrescription = useCallback(
    (rx: DeploymentPrescriptionV25) => {
      if (!rx.enabled) return;
      const target: WorkbenchConfigOverrides = rx.targetOverrides
        ? { ...rx.targetOverrides }
        : { ...overridesA, ...rx.patch };
      setPlaying(false);
      clearDrillState();
      setLayerLensTarget(null);
      setImportedAisBench(null);
      setActivePrescriptionId(rx.id);
      setActiveRecipe(null);
      if (overridesB && areOverridesEqual(overridesB, target)) {
        setSide("B");
        return;
      }
      setOverridesB(target);
      setSide("B");
      setRevision((r) => r + 1);
    },
    [
      overridesA,
      overridesB,
      clearDrillState,
      setPlaying,
      setLayerLensTarget,
      setImportedAisBench,
      setActivePrescriptionId,
      setActiveRecipe,
      setOverridesB,
      setSide,
      setRevision,
    ],
  );

  const handleRevertB = useCallback(() => {
    setPlaying(false);
    clearDrillState();
    setLayerLensTarget(null);
    setAcceptTightBudgetRisk(false);
    setOverridesB(null);
    setSide("A");
    setActiveRecipe(null);
    setActivePrescriptionId(null);
    setRevision((r) => r + 1);
    syncUrl({ stage, side: "A", overridesB: null, recipe: null, acceptTightBudgetRisk: false }, "replace");
  }, [
    stage,
    syncUrl,
    clearDrillState,
    setPlaying,
    setLayerLensTarget,
    setAcceptTightBudgetRisk,
    setOverridesB,
    setSide,
    setActiveRecipe,
    setActivePrescriptionId,
    setRevision,
  ]);

  const handlePromoteBToBaseline = useCallback(() => {
    if (!overridesB) return;
    setPlaying(false);
    clearDrillState();
    let promotedBaseline: WorkbenchConfigOverrides = overridesB;
    let nextModelInput = modelInput;
    if (overridesB.weightRevision === "") {
      const { weightRevision: _dropRev, ...restOv } = overridesB;
      promotedBaseline = restOv;
      if (modelInput.weightRevision !== undefined) {
        const { weightRevision: _dropModelRev, ...restModel } = modelInput;
        nextModelInput = restModel;
        setModelInput(restModel);
      }
    }
    setOverridesA(promotedBaseline);
    setOverridesB(null);
    setVersionProvenanceA?.(versionProvenanceB ?? null);
    setVersionProvenanceB?.(null);
    setSide("A");
    setActiveRecipe(null);
    setActivePrescriptionId(null);
    setPdCmdMismatchWarning(promotedBaseline.exportBlockReasons?.[0] ?? null);
    setExperimentId(`exp-v25-${revision + 1}`);
    setRevision((r) => r + 1);
    syncUrl(
      { stage, side: "A", modelInput: nextModelInput, baseline: promotedBaseline, recipe: null },
      "replace",
    );
  }, [
    overridesB,
    versionProvenanceB,
    modelInput,
    revision,
    stage,
    syncUrl,
    clearDrillState,
    setPlaying,
    setModelInput,
    setOverridesA,
    setOverridesB,
    setVersionProvenanceA,
    setVersionProvenanceB,
    setSide,
    setActiveRecipe,
    setActivePrescriptionId,
    setPdCmdMismatchWarning,
    setExperimentId,
    setRevision,
  ]);

  const handleSwitchTopology = useCallback(
    (topology: "mixed" | "pd") => {
      const current = effectiveSide === "B" && overridesB ? overridesB : overridesA;
      const preservedMaxLen = current.maxModelLen ?? activeReport.effectiveConfig.maxModelLen;
      if (topology === "mixed" && activeReport.effectiveConfig.topology === "pd") {
        lastPdPoolRef.current = {
          modelKey: currentModelKey,
          pool: extractCleanPdPoolOverrides(current),
        };
      }
      const savedPdPool =
        topology === "pd" && lastPdPoolRef.current?.modelKey === currentModelKey
          ? lastPdPoolRef.current.pool
          : undefined;
      let nextOv = buildCleanTopologySwitchOverrides(topology, preservedMaxLen, current, savedPdPool);
      if (topology === "pd" && stage === "live") {
        const directCheck = evaluateWorkbenchDeployment({
          model: modelInput,
          scriptText,
          overrides: nextOv,
          ...(customJobs ? { jobs: customJobs } : {}),
        });
        if (!directCheck.canSimulateLive) {
          const liveCandidate: WorkbenchConfigOverrides = { ...nextOv, ...DUAL_DECODE };
          const promotedCheck = evaluateWorkbenchDeployment({
            model: modelInput,
            scriptText,
            overrides: liveCandidate,
            ...(customJobs ? { jobs: customJobs } : {}),
          });
          if (promotedCheck.canSimulateLive) {
            nextOv = liveCandidate;
          }
        }
      }
      setPlaying(false);
      clearDrillState();
      setConnectorNote(null);
      if (areOverridesEqual(overridesA, nextOv)) {
        setOverridesB(null);
        setSide("A");
      } else {
        setOverridesB(nextOv);
        setSide("B");
      }
      setActiveRecipe(null);
      setActivePrescriptionId(null);
      setRevision((r) => r + 1);
    },
    [
      effectiveSide,
      overridesA,
      overridesB,
      activeReport.effectiveConfig.maxModelLen,
      activeReport.effectiveConfig.topology,
      currentModelKey,
      stage,
      modelInput,
      scriptText,
      customJobs,
      clearDrillState,
      setPlaying,
      setConnectorNote,
      setOverridesB,
      setSide,
      setActiveRecipe,
      setActivePrescriptionId,
      setRevision,
    ],
  );

  const handleLoadGoldenRecipe = useCallback(
    (recipeId: GoldenRecipeIdV25) => {
      const cfg = GOLDEN_RECIPE_CONFIGS_V25[recipeId];
      const nextModel: WorkbenchModelInput = { presetId: GLM52_CHALLENGE_ID };
      const nextOverridesA = { ...cfg.overridesA };
      const nextOverridesB = cfg.overridesB ? { ...cfg.overridesB } : null;
      // S1 opens on modern Act 01 deployment; S2–S4 carry legacy ScoreStageV25 focus/divergence anchors.
      const nextModern = recipeId === "s1";
      const nextTopo: "mixed" | "pd" = nextOverridesA.topology === "pd" ? "pd" : "mixed";
      const nextSlo: Slo = nextModern ? defaultRuntimeLoad(nextTopo).slo : { ...DEFAULT_V25_SLO };
      setPlaying(false);
      clearDrillState();
      lastPdPoolRef.current = null;
      setLayerLensTarget(null);
      setActiveFocusEventId(null);
      setImportedAisBench(null);
      setMeasurement(null);
      setSessionOnlyImport(false);
      setConnectorNote(null);
      setExternalWorkload(null);
      setLoadDraft(null);
      setSlo(nextSlo);
      setAcceptTightBudgetRisk(false);
      setRestoreState({ kind: "ready", focus: null });
      setColdRestoreActive(false);
      setModelInput(nextModel);
      setScriptText(formatDefaultScriptForPreset(GLM52_CHALLENGE_ID));
      setCustomJobs(undefined);
      setOverridesA(nextOverridesA);
      setOverridesB(nextOverridesB);
      setSide(cfg.side);
      setActivePrescriptionId(null);
      setPerfAxisKind(cfg.axisKind);
      setPerfWorkloadPreset(cfg.workloadPreset);
      if (cfg.axisX !== null) setSelectedSweepXValue(cfg.axisX);
      setFocusedReqId(cfg.defaultFocusReqId);
      setClockMs(cfg.defaultClockMs ?? 0);
      setViewRangeMs(undefined);
      setActiveRecipe(recipeId);
      setView(
        nextModern
          ? { surface: "modern", stage: cfg.stage === "live" ? "live" : "deploy" }
          : { surface: "v25", stage: cfg.stage },
      );
      parsedAnchorRef.current = {
        ...parsedAnchorRef.current,
        recipe: recipeId,
        reqId: cfg.defaultFocusReqId,
        clockMs: cfg.defaultClockMs,
        rangeMs: null,
      };
      anchoredRunIdRef.current = null;
      setRevision((r) => r + 1);
      syncUrl(
        {
          stage: cfg.stage,
          side: cfg.side,
          recipe: recipeId,
          modelInput: nextModel,
          overridesA: nextOverridesA,
          overridesB: nextOverridesB,
          workloadPreset: cfg.workloadPreset,
          axisKind: cfg.axisKind,
          axisX: cfg.axisX,
          modern: nextModern,
          loadDraft: null,
          slo: nextSlo,
          sessionOnlyImport: false,
          point: null,
          focus: null,
          reqId: cfg.defaultFocusReqId,
          clockMs: cfg.defaultClockMs ?? 0,
          acceptTightBudgetRisk: false,
          ignoreUnrecoverable: true,
        },
        "push",
      );
    },
    [
      parsedAnchorRef,
      anchoredRunIdRef,
      setSelectedSweepXValue,
      syncUrl,
      clearDrillState,
      setPlaying,
      setLayerLensTarget,
      setActiveFocusEventId,
      setImportedAisBench,
      setMeasurement,
      setSessionOnlyImport,
      setConnectorNote,
      setExternalWorkload,
      setLoadDraft,
      setSlo,
      setAcceptTightBudgetRisk,
      setRestoreState,
      setColdRestoreActive,
      setModelInput,
      setScriptText,
      setCustomJobs,
      setOverridesA,
      setOverridesB,
      setSide,
      setActivePrescriptionId,
      setPerfAxisKind,
      setPerfWorkloadPreset,
      setFocusedReqId,
      setClockMs,
      setViewRangeMs,
      setActiveRecipe,
      setView,
      setRevision,
    ],
  );

  const handleToggleGatewayPolicy = useCallback(
    (nextPolicy: PdGatewayPolicy) => {
      const basePolicy = overridesA.pdGatewayPolicy ?? reportA.effectiveConfig.pdGatewayPolicy;
      if (nextPolicy === basePolicy) {
        setPlaying(false);
        setSide("A");
        return;
      }
      const ab = buildPdGatewayAbOverrides(
        overridesA,
        overridesA.pdGatewayApiReplicas ?? reportA.effectiveConfig.pdGatewayApiReplicas,
      );
      const nextB: WorkbenchConfigOverrides =
        nextPolicy === "motor-kv-aware" ? ab.b : { ...ab.a, pdGatewayPolicy: nextPolicy };
      setPlaying(false);
      clearDrillState();
      setLayerLensTarget(null);
      setImportedAisBench(null);
      setActiveRecipe(null);
      setActivePrescriptionId(null);
      setOverridesB(areOverridesEqual(overridesA, nextB) ? null : nextB);
      setSide("B");
      setRevision((r) => r + 1);
    },
    [
      overridesA,
      reportA.effectiveConfig.pdGatewayPolicy,
      reportA.effectiveConfig.pdGatewayApiReplicas,
      clearDrillState,
      setPlaying,
      setSide,
      setLayerLensTarget,
      setImportedAisBench,
      setActiveRecipe,
      setActivePrescriptionId,
      setOverridesB,
      setRevision,
    ],
  );

  const enterV2 = useCallback(() => {
    showModelDrawer(false);
    if (!calibratedOverrides) {
      setPlaying(false);
      if (restoreState.kind === "unrecoverable") return;
      if (!canEnterLiveFromDeploy && !hasValidDrilledSource) return;
      setView({ surface: "modern", stage: "live" });
      syncUrl({ stage: "live", modern: true }, "push");
      return;
    }
    handleRevertB();
    setActiveRecipe(null);
    setOverridesA(calibratedOverrides);
    setView({ surface: "modern", stage: "live" });
    setClockMs(0);
    setImportedAisBench(null);
    syncUrl(
      {
        stage: "live",
        side: "A",
        baseline: calibratedOverrides,
        recipe: null,
        modern: true,
        acceptTightBudgetRisk: false,
      },
      "push",
    );
  }, [
    showModelDrawer,
    calibratedOverrides,
    restoreState.kind,
    canEnterLiveFromDeploy,
    hasValidDrilledSource,
    handleRevertB,
    setPlaying,
    setActiveRecipe,
    setOverridesA,
    setView,
    setClockMs,
    setImportedAisBench,
    syncUrl,
  ]);

  const experiment: ExperimentActions = {
    model: modelInput,
    report: activeReport,
    jobs: customJobs,
    load: runtimeLoad,
    measurement,
    exportBlockedReason: pdCmdMismatchWarning ?? activeReport.effectiveConfig.exportBlockReasons?.[0] ?? null,
    openModel: () => {
      setMeasurement(null);
      showModelDrawer(true);
      if (runtime) handleSelectStage("deploy");
    },
    reconcile: (m) => {
      if (m && !runtime) {
        if (!calibratedOverrides && !(canEnterLiveFromDeploy && activeReport.canSimulateLive)) {
          throw Error("请先修复部署并确认时钟，再与推演结果对账。");
        }
        if (calibratedOverrides) {
          const measuredA = effectiveSide === "B" && overridesB ? overridesB : overridesA;
          showModelDrawer(false);
          setActiveRecipe(null);
          setOverridesA(measuredA);
          setOverridesB(calibratedOverrides);
          setSide("B");
          setView({ surface: "modern", stage: "live" });
          setClockMs(0);
          setImportedAisBench(null);
          syncUrl(
            {
              stage: "live",
              side: "B",
              overridesA: measuredA,
              overridesB: calibratedOverrides,
              recipe: null,
              modern: true,
              acceptTightBudgetRisk: false,
            },
            "push",
          );
        } else {
          enterV2();
        }
      }
      setMeasurement(m);
    },
  };

  return {
    handleSelectStage,
    handleAcceptTightBudgetRisk,
    handlePatchDraftB,
    handleSelectPrescription,
    handleRevertB,
    handlePromoteBToBaseline,
    handleSwitchTopology,
    handleLoadGoldenRecipe,
    handleToggleGatewayPolicy,
    enterV2,
    experiment,
  };
}
