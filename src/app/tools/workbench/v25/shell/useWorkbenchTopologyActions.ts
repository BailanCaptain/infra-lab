import { startTransition, useCallback, useRef } from "react";
import type { Measurement } from "@/sim/pareto/a3/aisBenchReconcile";
import type { AisBenchImportResult } from "../../../../../sim/pareto/a3/aisBenchImport";
import type { Job } from "../../../../../sim/pareto/a3/events";
import type { PdGatewayPolicy } from "../../../../../sim/pareto/a3/pdEvents";
import type {
  WorkbenchConfigOverrides,
  WorkbenchDeploymentReport,
  WorkbenchModelInput,
} from "../../../../../sim/pareto/a3/trace/types";
import { DUAL_DECODE, type RuntimeLoad } from "../../../../../sim/pareto/a3/workbenchSnapshots";
import type {
  DeploymentPrescriptionV25,
  Focus,
  LoadPoint,
  Side,
  Slo,
  Stage,
} from "../../../../../sim/pareto/a3/workbenchV25Contracts";
import type { VersionProvenance } from "../../../../../sim/rules/versionNormalization";
import type { ExperimentActions } from "../../v2/ExperimentMenu";
import {
  getLoadedDeploymentScene,
  hasDeploymentSceneLoadFailed,
  hasWebGL2Support,
} from "../../v2/scene/deploymentSceneLoader";
import {
  buildCleanTopologySwitchOverrides,
  buildPdGatewayAbOverrides,
  checkWorkbenchDeploymentBounds,
  evaluateWorkbenchDeployment,
  extractCleanPdPoolOverrides,
} from "../../workbenchDeployBridge";
import {
  type ExternalWorkloadV25,
  type PerfAxisKindV25,
  type PerfWorkloadPresetV25,
  type RestoreStateV25,
  validateDeploymentBounds,
} from "./urlCodecV25";
import { areOverridesEqual } from "./workbenchV25State";

export interface SyncUrlPatch {
  readonly stage: Stage;
  readonly side?: Side;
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
  readonly panel?: "timeline" | "compare" | null;
  readonly externalWorkload?: ExternalWorkloadV25 | null;
  readonly loadDraft?: RuntimeLoad | null;
  readonly slo?: Slo;
  readonly sessionOnlyImport?: boolean;
}

export interface WorkbenchTopologyActionsInput {
  readonly stage: Stage;
  readonly runtime: boolean;
  readonly effectiveSide: Side;
  readonly restoreState: RestoreStateV25;
  readonly revision: number;
  readonly modelInput: WorkbenchModelInput;
  readonly scriptText: string;
  readonly customJobs: readonly Job[] | undefined;
  readonly overridesA: WorkbenchConfigOverrides;
  readonly overridesB: WorkbenchConfigOverrides | null;
  readonly versionProvenanceB?: VersionProvenance | null;
  readonly activeVersionProvenance?: VersionProvenance | null;
  readonly acceptTightBudgetRisk: boolean;
  readonly reportA: WorkbenchDeploymentReport;
  readonly activeReport: WorkbenchDeploymentReport;
  readonly runtimeLoad: RuntimeLoad;
  readonly measurement: Measurement | null;
  readonly pdCmdMismatchWarning: string | null;
  readonly canEnterLiveFromDeploy: boolean;
  readonly calibratedOverrides: WorkbenchConfigOverrides | null;
  readonly syncUrl: (next: SyncUrlPatch, mode: "push" | "replace") => void;
  readonly setStage: (nextStage: "deploy" | "live") => void;
  readonly setSide: React.Dispatch<React.SetStateAction<Side>>;
  readonly setRevision: React.Dispatch<React.SetStateAction<number>>;
  readonly setExperimentId: React.Dispatch<React.SetStateAction<string>>;
  readonly setModelInput: React.Dispatch<React.SetStateAction<WorkbenchModelInput>>;
  readonly setOverridesA: React.Dispatch<React.SetStateAction<WorkbenchConfigOverrides>>;
  readonly setOverridesB: React.Dispatch<React.SetStateAction<WorkbenchConfigOverrides | null>>;
  readonly setVersionProvenanceA?: React.Dispatch<React.SetStateAction<VersionProvenance | null>>;
  readonly setVersionProvenanceB?: React.Dispatch<React.SetStateAction<VersionProvenance | null>>;
  readonly setAcceptTightBudgetRisk: React.Dispatch<React.SetStateAction<boolean>>;
  readonly setActiveRecipe: React.Dispatch<React.SetStateAction<string | null>>;
  readonly setPdCmdMismatchWarning: React.Dispatch<React.SetStateAction<string | null>>;
  readonly setConnectorNote: React.Dispatch<React.SetStateAction<string | null>>;
  readonly setImportedAisBench: React.Dispatch<React.SetStateAction<AisBenchImportResult | null>>;
  readonly setMeasurement: React.Dispatch<React.SetStateAction<Measurement | null>>;
  readonly showModelDrawer: React.Dispatch<React.SetStateAction<boolean>>;
}

export function useWorkbenchTopologyActions(input: WorkbenchTopologyActionsInput) {
  const {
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
  } = input;

  const lastPdPoolRef = useRef<{
    modelKey: string;
    pool: Partial<WorkbenchConfigOverrides>;
  } | null>(null);
  const currentModelKey = activeReport.model.id;

  const handleSelectStage = useCallback(
    (nextStage: "deploy" | "live") => {
      if (restoreState.kind === "unrecoverable") return;
      if (nextStage === "live" && !canEnterLiveFromDeploy) return;
      if (
        nextStage === "deploy" &&
        typeof window !== "undefined" &&
        import.meta.env.MODE !== "test" &&
        hasWebGL2Support() &&
        !getLoadedDeploymentScene() &&
        !hasDeploymentSceneLoadFailed()
      ) {
        startTransition(() => {
          setStage(nextStage);
          syncUrl({ stage: nextStage }, "push");
        });
        return;
      }
      setStage(nextStage);
      syncUrl({ stage: nextStage }, "push");
    },
    [restoreState.kind, canEnterLiveFromDeploy, syncUrl, setStage],
  );

  const handleAcceptTightBudgetRisk = useCallback(() => {
    setAcceptTightBudgetRisk(true);
    setRevision((r) => r + 1);
    syncUrl({ stage, acceptTightBudgetRisk: true }, "replace");
  }, [stage, syncUrl, setAcceptTightBudgetRisk, setRevision]);

  const tryEvaluateOverrides = useCallback(
    (candidate: WorkbenchConfigOverrides): WorkbenchDeploymentReport | null => {
      if (
        validateDeploymentBounds(candidate) !== null ||
        checkWorkbenchDeploymentBounds({
          model: modelInput,
          scriptText,
          overrides: candidate,
        }) !== null
      ) {
        return null;
      }
      try {
        return evaluateWorkbenchDeployment({
          model: modelInput,
          scriptText,
          overrides: candidate,
          ...(customJobs ? { jobs: customJobs } : {}),
        });
      } catch {
        return null;
      }
    },
    [modelInput, scriptText, customJobs],
  );

  const handlePatchDraftB = useCallback(
    (patch: Partial<WorkbenchConfigOverrides>) => {
      const prevBase = overridesB ?? overridesA;
      const rawMerged = { ...prevBase, ...patch } as Record<string, unknown>;
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined) delete rawMerged[k];
      }
      const merged = rawMerged as WorkbenchConfigOverrides;
      const nextB = areOverridesEqual(overridesA, merged) ? null : merged;
      let nextEvalWithoutConsent: WorkbenchDeploymentReport | null = null;
      if (nextB !== null) {
        nextEvalWithoutConsent = tryEvaluateOverrides({
          ...nextB,
          allowTightBudgetConditional: false,
        });
        if (!nextEvalWithoutConsent) {
          return;
        }
      }
      setImportedAisBench(null);
      setActiveRecipe(null);
      let accepted = acceptTightBudgetRisk;
      if (acceptTightBudgetRisk && nextB !== null && nextEvalWithoutConsent !== null) {
        try {
          const prevEval = evaluateWorkbenchDeployment({
            model: modelInput,
            scriptText,
            overrides: { ...prevBase, allowTightBudgetConditional: false },
            ...(customJobs ? { jobs: customJobs } : {}),
          });
          const prevKv = prevEval.kvCapacity;
          const nextKv = nextEvalWithoutConsent.kvCapacity;
          const pressureIncreased =
            nextKv.usableBlocksPerDpLane < prevKv.usableBlocksPerDpLane ||
            nextKv.blocksNeededForMaxModelLen > prevKv.blocksNeededForMaxModelLen ||
            nextKv.singleSeqBlockDeficit > prevKv.singleSeqBlockDeficit ||
            !nextEvalWithoutConsent.canBoot;
          if (pressureIncreased) {
            accepted = false;
          }
        } catch {
          accepted = false;
        }
      }
      setAcceptTightBudgetRisk(accepted);
      setOverridesB(nextB);
      setSide(nextB ? "B" : "A");
      syncUrl(
        {
          stage,
          side: nextB ? "B" : "A",
          overridesB: nextB,
          recipe: null,
          acceptTightBudgetRisk: accepted,
        },
        "replace",
      );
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
      setImportedAisBench,
      setActiveRecipe,
      setAcceptTightBudgetRisk,
      setOverridesB,
      setSide,
      setRevision,
      tryEvaluateOverrides,
    ],
  );

  const handleSelectPrescription = useCallback(
    (rx: DeploymentPrescriptionV25) => {
      if (!rx.enabled) return;
      const target: WorkbenchConfigOverrides = rx.targetOverrides
        ? { ...rx.targetOverrides }
        : { ...overridesA, ...rx.patch };
      if (!tryEvaluateOverrides(target)) return;
      setImportedAisBench(null);
      setActiveRecipe(null);
      if (overridesB && areOverridesEqual(overridesB, target)) {
        setSide("B");
        syncUrl({ stage, side: "B", overridesB: target, recipe: null }, "replace");
        return;
      }
      setOverridesB(target);
      setSide("B");
      syncUrl({ stage, side: "B", overridesB: target, recipe: null }, "replace");
      setRevision((r) => r + 1);
    },
    [
      overridesA,
      overridesB,
      stage,
      syncUrl,
      setImportedAisBench,
      setActiveRecipe,
      setOverridesB,
      setSide,
      setRevision,
      tryEvaluateOverrides,
    ],
  );

  const handleRevertB = useCallback(() => {
    setAcceptTightBudgetRisk(false);
    setOverridesB(null);
    setSide("A");
    setActiveRecipe(null);
    setRevision((r) => r + 1);
    syncUrl({ stage, side: "A", overridesB: null, recipe: null, acceptTightBudgetRisk: false }, "replace");
  }, [stage, syncUrl, setAcceptTightBudgetRisk, setOverridesB, setSide, setActiveRecipe, setRevision]);

  const handlePromoteBToBaseline = useCallback(() => {
    if (!overridesB) return;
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
    setModelInput,
    setOverridesA,
    setOverridesB,
    setVersionProvenanceA,
    setVersionProvenanceB,
    setSide,
    setActiveRecipe,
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
      let checkedReport = tryEvaluateOverrides(nextOv);
      if (!checkedReport && topology === "pd") {
        const pinnedDecode: WorkbenchConfigOverrides = {
          ...nextOv,
          decodePpSize: savedPdPool?.decodePpSize ?? 1,
          decodePcpSize: savedPdPool?.decodePcpSize ?? 1,
        };
        checkedReport = tryEvaluateOverrides(pinnedDecode);
        if (checkedReport) {
          nextOv = pinnedDecode;
        }
      }
      if (!checkedReport && topology === "pd" && savedPdPool) {
        const freshPd = buildCleanTopologySwitchOverrides("pd", preservedMaxLen, current, undefined);
        checkedReport = tryEvaluateOverrides(freshPd);
        if (checkedReport) {
          nextOv = freshPd;
        }
      }
      if (!checkedReport) {
        const resetParallel = buildCleanTopologySwitchOverrides(
          topology,
          preservedMaxLen,
          { ...current, ppSize: 1, pcpSize: 1 },
          undefined,
        );
        checkedReport = tryEvaluateOverrides(resetParallel);
        if (checkedReport) {
          nextOv = resetParallel;
        }
      }
      if (!checkedReport) return;
      if (topology === "pd" && stage === "live" && !checkedReport.canSimulateLive) {
        const liveCandidate: WorkbenchConfigOverrides = { ...nextOv, ...DUAL_DECODE };
        const promotedCheck = tryEvaluateOverrides(liveCandidate);
        if (promotedCheck?.canSimulateLive) {
          nextOv = liveCandidate;
        }
      }
      setConnectorNote(null);
      const nextB = areOverridesEqual(overridesA, nextOv) ? null : nextOv;
      setOverridesB(nextB);
      setSide(nextB ? "B" : "A");
      syncUrl({ stage, side: nextB ? "B" : "A", overridesB: nextB, recipe: null }, "replace");
      setActiveRecipe(null);
      setRevision((r) => r + 1);
    },
    [
      effectiveSide,
      overridesA,
      overridesB,
      activeReport.effectiveConfig.maxModelLen,
      activeReport.effectiveConfig.topology,
      currentModelKey,
      syncUrl,
      stage,
      setConnectorNote,
      setOverridesB,
      setSide,
      setActiveRecipe,
      setRevision,
      tryEvaluateOverrides,
    ],
  );

  const handleToggleGatewayPolicy = useCallback(
    (nextPolicy: PdGatewayPolicy) => {
      const basePolicy = overridesA.pdGatewayPolicy ?? reportA.effectiveConfig.pdGatewayPolicy;
      if (nextPolicy === basePolicy) {
        syncUrl({ stage, side: "A" }, "replace");
        setSide("A");
        return;
      }
      const ab = buildPdGatewayAbOverrides(
        overridesA,
        overridesA.pdGatewayApiReplicas ?? reportA.effectiveConfig.pdGatewayApiReplicas,
      );
      const nextB: WorkbenchConfigOverrides =
        nextPolicy === "motor-kv-aware" ? ab.b : { ...ab.a, pdGatewayPolicy: nextPolicy };
      setImportedAisBench(null);
      setActiveRecipe(null);
      setOverridesB(nextB);
      syncUrl({ stage, side: "B", overridesB: nextB, recipe: null }, "replace");
      setSide("B");
      setRevision((r) => r + 1);
    },
    [
      overridesA,
      stage,
      syncUrl,
      reportA.effectiveConfig.pdGatewayPolicy,
      reportA.effectiveConfig.pdGatewayApiReplicas,
      setSide,
      setImportedAisBench,
      setActiveRecipe,
      setOverridesB,
      setRevision,
    ],
  );

  const enterV2 = useCallback(() => {
    showModelDrawer(false);
    if (!calibratedOverrides) {
      if (restoreState.kind === "unrecoverable") return;
      if (!canEnterLiveFromDeploy) return;
      setStage("live");
      syncUrl({ stage: "live" }, "push");
      return;
    }
    handleRevertB();
    setActiveRecipe(null);
    setOverridesA(calibratedOverrides);
    setStage("live");
    setImportedAisBench(null);
    syncUrl(
      {
        stage: "live",
        side: "A",
        baseline: calibratedOverrides,
        recipe: null,
        acceptTightBudgetRisk: false,
      },
      "push",
    );
  }, [
    showModelDrawer,
    calibratedOverrides,
    restoreState.kind,
    canEnterLiveFromDeploy,
    handleRevertB,
    setActiveRecipe,
    setOverridesA,
    setStage,
    setImportedAisBench,
    syncUrl,
  ]);

  const experiment: ExperimentActions = {
    model: modelInput,
    report: activeReport,
    baselineReport: effectiveSide === "B" && overridesB ? reportA : null,
    jobs: customJobs,
    load: runtimeLoad,
    measurement,
    versionProvenance: activeVersionProvenance ?? null,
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
          setStage("live");
          setImportedAisBench(null);
          syncUrl(
            {
              stage: "live",
              side: "B",
              overridesA: measuredA,
              overridesB: calibratedOverrides,
              recipe: null,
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
    handleToggleGatewayPolicy,
    enterV2,
    experiment,
  };
}
