import "../../../design/workbench-v25.css";
import "../../../design/workbench-v2.css";
import type React from "react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { type DeploymentSelection, DeploymentStage } from "./v2/deploy/DeploymentStage";
import { hasWebGL2Support, isSaveDataActive, preloadDeploymentScene } from "./v2/scene/deploymentSceneLoader";
import { useWorkbenchController } from "./v25/shell/useWorkbenchController";
import { GLM52_CHALLENGE_ID } from "./workbenchDeployBridge";

export type { WorkbenchView } from "./v25/shell/urlSnapshotResolver";

if (
  typeof window !== "undefined" &&
  import.meta.env.MODE !== "test" &&
  hasWebGL2Support() &&
  !isSaveDataActive()
) {
  void preloadDeploymentScene().catch(() => {});
}

const loadRuntimeStage = () => import("./v2/runtime/RuntimeStage").then((m) => ({ default: m.RuntimeStage }));
const loadSettingsDrawer = () =>
  import("./v25/shell/SettingsDrawer").then((m) => ({ default: m.SettingsDrawer }));

const LazyRuntimeStage = lazy(loadRuntimeStage);
const LazySettingsDrawer = lazy(loadSettingsDrawer);

let EagerRuntimeStage: typeof import("./v2/runtime/RuntimeStage").RuntimeStage | null = null;
let EagerSettingsDrawer: typeof import("./v25/shell/SettingsDrawer").SettingsDrawer | null = null;

if (import.meta.env.MODE === "test") {
  const [runtimeMod, settingsMod] = await Promise.all([
    import("./v2/runtime/RuntimeStage"),
    import("./v25/shell/SettingsDrawer"),
  ]);
  EagerRuntimeStage = runtimeMod.RuntimeStage;
  EagerSettingsDrawer = settingsMod.SettingsDrawer;
}

const PREFETCHERS = {
  loadRuntimeStage,
  loadSettingsDrawer,
  loadDeploymentScene: preloadDeploymentScene,
} as const;

export function InferenceWorkbench(): React.ReactElement {
  const wb = useWorkbenchController(PREFETCHERS);
  const [selection, setSelection] = useState<DeploymentSelection>({
    role: wb.initialPool,
    rank: wb.initialRank,
  });
  const linkedSelection = useRef(selection);
  useEffect(() => {
    if (linkedSelection.current.role === wb.initialPool && linkedSelection.current.rank === wb.initialRank)
      return;
    linkedSelection.current = { role: wb.initialPool, rank: wb.initialRank };
    setSelection(linkedSelection.current);
  }, [wb.initialPool, wb.initialRank]);
  const ResolvedRuntimeStage = EagerRuntimeStage ?? LazyRuntimeStage;
  const ResolvedSettingsDrawer = EagerSettingsDrawer ?? LazySettingsDrawer;
  return (
    <div
      id="main-content"
      tabIndex={-1}
      className="wb25-shell"
      data-workbench="v25"
      data-testid="tools-workbench"
      data-stage={wb.stage}
      data-side={wb.effectiveSide}
      data-topology={wb.activeReport.effectiveConfig.topology}
      data-compact-scroll={wb.viewport.layoutSpec.isCompactScroll ? "true" : "false"}
      style={wb.shellStyle}
      onPointerOverCapture={(e) => wb.handleIntentPrefetch(e.target)}
      onFocusCapture={(e) => wb.handleIntentPrefetch(e.target)}
    >
      <div
        className="wb25-stage-body"
        data-testid="wb25-stage-body"
        data-restore-state={wb.restoreState.kind}
      >
        {wb.restoreState.kind === "unrecoverable" ? (
          <section
            className="wb25-unrecoverable-stage"
            data-testid="wb25-unrecoverable-state"
            role="alert"
            aria-labelledby="restore-title"
            aria-describedby="restore-reason"
          >
            <h2 id="restore-title" className="wb25-unrecoverable-title">
              现场不可复原
            </h2>
            <p
              id="restore-reason"
              className="wb25-unrecoverable-reason"
              data-testid="wb25-unrecoverable-reason"
            >
              {wb.restoreState.reason}
            </p>
            <code>{wb.restoreState.code}</code>
            <button
              type="button"
              className="wb25-primary-btn"
              data-testid="wb25-unrecoverable-reset"
              onClick={wb.handleResetFromUnrecoverable}
            >
              返回 01 默认工作台
            </button>
          </section>
        ) : wb.stage === "deploy" ? (
          <DeploymentStage
            {...(wb.backTarget.fromPage ? { backTarget: wb.backTarget } : {})}
            preserveParams={wb.searchParams}
            connectorNote={wb.connectorNote}
            pdCmdMismatchWarning={wb.pdCmdMismatchWarning}
            urlNotice={wb.urlNotice}
            onDismissUrlNotice={() => wb.setUrlNotice(null)}
            versionProvenance={wb.activeVersionProvenance}
            selection={selection}
            onSelectionChange={setSelection}
            causalSegment={wb.causalSegment}
            onCausalSegmentChange={wb.setCausalSegment}
            experiment={wb.experiment}
            drawer={wb.modelDrawer}
            open={wb.showModelDrawer}
            load={wb.runtimeLoad}
            onLoad={wb.changeLoad}
            custom={!!wb.customJobs}
            report={wb.activeReport}
            night={wb.viewport.theme === "basalt"}
            trigger={wb.paramsButtonRef}
            conditional={wb.isConditionalSim}
            canRun={wb.canEnterLiveFromDeploy && wb.activeReport.canSimulateLive}
            calibrated={!!wb.calibratedOverrides}
            needsConsent={wb.activeProjection.capability?.kind === "requiresConsent"}
            baselineChallenge={
              wb.reportA.model.isChallengePreset &&
              wb.reportA.effectiveConfig.maxModelLen === 70000 &&
              !wb.reportA.canBoot
            }
            hasDraft={wb.hasSideB}
            prescriptions={wb.projectionA.prescriptions}
            onSelectPrescription={wb.handleSelectPrescription}
            onSettings={() => {
              wb.showModelDrawer(false);
              wb.openSettingsDrawer({ tab: "model" });
            }}
            onOpenSettings={(opts) => {
              wb.showModelDrawer(false);
              wb.openSettingsDrawer(opts);
            }}
            onSwitchTopology={wb.handleSwitchTopology}
            onPatch={wb.handlePatchDraftB}
            onAccept={wb.handleAcceptTightBudgetRisk}
            onRevert={wb.handleRevertB}
            onPromote={wb.handlePromoteBToBaseline}
            onImport={wb.handleImportModelSelection}
            onEnter={wb.enterV2}
          />
        ) : (
          <Suspense
            fallback={
              <div className="wb2-pending" role="status">
                正在加载运行时仿真舞台…
              </div>
            }
          >
            <ResolvedRuntimeStage wb={wb} />
          </Suspense>
        )}
      </div>

      {/* Fixed Overlay Settings Drawer (lazy-mounted on first open; stays mounted for focus restore) */}
      {wb.restoreState.kind !== "unrecoverable" && (wb.settingsOpen || wb.settingsMounted) && (
        <Suspense fallback={null}>
          <ResolvedSettingsDrawer
            isOpen={wb.settingsOpen}
            initialTab={wb.settingsInitialTab}
            initialPool={wb.settingsInitialPool}
            focusTarget={wb.settingsFocusTarget}
            highlightedKnobId={wb.highlightedKnobId}
            returnFocusRef={wb.paramsButtonRef}
            modelPresets={wb.modelPresets}
            selectedModelId={wb.modelInput.presetId ?? "custom-hf-config"}
            activeReport={wb.activeReport}
            versionProvenance={wb.activeVersionProvenance}
            scriptText={wb.scriptText}
            rawTrafficCsv={wb.rawTrafficCsv}
            classifiedParams={wb.classifiedParams}
            slo={wb.slo}
            onClose={() => {
              wb.setSettingsOpen(false);
              wb.setHighlightedKnobId(null);
            }}
            onSelectModelPreset={wb.handleSelectModelPreset}
            onPatchDraftB={wb.handlePatchDraftB}
            onSwitchTopology={wb.handleSwitchTopology}
            modern={wb.panel !== "perf" && wb.panel !== "timeline"}
            onLoadGoldenRecipe={wb.handleLoadGoldenRecipe}
            onChangeSlo={(nextSlo) => {
              wb.setSlo(nextSlo);
              wb.setActiveRecipe(null);
              wb.syncUrl({ stage: wb.stage, slo: nextSlo, recipe: null }, "replace");
            }}
            onApplyScript={wb.handleApplyScript}
            onImportConfigJson={wb.handleImportConfigJson}
            onImportTrafficCsv={wb.handleImportTrafficCsv}
            onImportAisBench={wb.handleImportAisBench}
          />
        </Suspense>
      )}
    </div>
  );
}

export { GLM52_CHALLENGE_ID };
