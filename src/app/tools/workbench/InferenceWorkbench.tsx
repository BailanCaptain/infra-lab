import "../../../design/workbench-v25.css";
import "../../../design/workbench-v2.css";
import type React from "react";
import { lazy, Suspense } from "react";
import { DeploymentStage } from "./v2/deploy/DeploymentStage";
import { useWorkbenchController } from "./v25/shell/useWorkbenchController";
import { GLM52_CHALLENGE_ID } from "./workbenchDeployBridge";

export type { WorkbenchView } from "./v25/shell/urlSnapshotResolver";

const loadRuntimeStage = () => import("./v2/runtime/RuntimeStage").then((m) => ({ default: m.RuntimeStage }));
const loadLegacyV25StageHost = () =>
  import("./v25/shell/LegacyV25StageHost").then((m) => ({ default: m.LegacyV25StageHost }));
const loadSettingsDrawer = () =>
  import("./v25/shell/SettingsDrawer").then((m) => ({ default: m.SettingsDrawer }));

const LazyRuntimeStage = lazy(loadRuntimeStage);
const LazyLegacyV25StageHost = lazy(loadLegacyV25StageHost);
const LazySettingsDrawer = lazy(loadSettingsDrawer);

let EagerRuntimeStage: typeof import("./v2/runtime/RuntimeStage").RuntimeStage | null = null;
let EagerLegacyV25StageHost: typeof import("./v25/shell/LegacyV25StageHost").LegacyV25StageHost | null = null;
let EagerSettingsDrawer: typeof import("./v25/shell/SettingsDrawer").SettingsDrawer | null = null;

if (import.meta.env.MODE === "test") {
  const [runtimeMod, legacyHostMod, settingsMod] = await Promise.all([
    import("./v2/runtime/RuntimeStage"),
    import("./v25/shell/LegacyV25StageHost"),
    import("./v25/shell/SettingsDrawer"),
  ]);
  EagerRuntimeStage = runtimeMod.RuntimeStage;
  EagerLegacyV25StageHost = legacyHostMod.LegacyV25StageHost;
  EagerSettingsDrawer = settingsMod.SettingsDrawer;
}

const PREFETCHERS = { loadRuntimeStage, loadSettingsDrawer, loadLegacyV25StageHost } as const;

export function InferenceWorkbench(): React.ReactElement {
  const wb = useWorkbenchController(PREFETCHERS);
  const ResolvedRuntimeStage = EagerRuntimeStage ?? LazyRuntimeStage;
  const ResolvedLegacyV25StageHost = EagerLegacyV25StageHost ?? LazyLegacyV25StageHost;
  const ResolvedSettingsDrawer = EagerSettingsDrawer ?? LazySettingsDrawer;
  const showLegacyV25Host =
    !wb.runtime && (wb.stage !== "deploy" || wb.restoreState.kind === "unrecoverable");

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
      {showLegacyV25Host ? (
        <Suspense
          fallback={
            <div className="wb2-pending" role="status">
              正在加载运行与性能分析舞台…
            </div>
          }
        >
          <ResolvedLegacyV25StageHost wb={wb} />
        </Suspense>
      ) : (
        <div
          className="wb25-stage-body"
          data-testid="wb25-stage-body"
          data-restore-state={wb.restoreState.kind}
        >
          {wb.stage === "deploy" && (
            <DeploymentStage
              {...(wb.backTarget.fromPage ? { backTarget: wb.backTarget } : {})}
              preserveParams={wb.searchParams}
              connectorNote={wb.connectorNote}
              pdCmdMismatchWarning={wb.pdCmdMismatchWarning}
              urlNotice={wb.urlNotice}
              onDismissUrlNotice={() => wb.setUrlNotice(null)}
              versionProvenance={wb.activeVersionProvenance}
              initialRank={wb.initialRank}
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
                wb.setPlaying(false);
                wb.showModelDrawer(false);
                wb.setSettingsInitialTab("model");
                wb.setSettingsOpen(true);
              }}
              onSwitchTopology={wb.handleSwitchTopology}
              onPatch={wb.handlePatchDraftB}
              onAccept={wb.handleAcceptTightBudgetRisk}
              onRevert={wb.handleRevertB}
              onPromote={wb.handlePromoteBToBaseline}
              onImport={wb.handleImportModelSelection}
              onEnter={wb.enterV2}
            />
          )}

          {wb.runtime && (
            <Suspense
              fallback={
                <div className="wb2-pending" role="status">
                  正在加载运行时仿真舞台…
                </div>
              }
            >
              <ResolvedRuntimeStage
                {...(wb.backTarget.fromPage ? { backTarget: wb.backTarget } : {})}
                experiment={wb.experiment}
                load={wb.runtimeLoad}
                onLoad={wb.changeLoad}
                memory={wb.replayMemory}
                custom={!!wb.customJobs}
                settingsOpen={wb.settingsOpen}
                causalSegment={wb.causalSegment}
                onCausalSegmentChange={wb.setCausalSegment}
                deployment={{
                  model: wb.modelInput,
                  scriptText: wb.scriptText,
                  overrides:
                    wb.effectiveSide === "B" && wb.effectiveOverridesB
                      ? wb.effectiveOverridesB
                      : wb.effectiveOverridesA,
                }}
                config={{ ...wb.activeReport.effectiveConfig, load: wb.runtimeLoad }}
                jobs={wb.customJobs}
                revision={wb.revision}
                experimentId={wb.experimentId}
                side={wb.effectiveSide}
                consent={wb.acceptTightBudgetRisk}
                night={wb.viewport.theme === "basalt"}
                trigger={wb.paramsButtonRef}
                modelName={wb.activeReport.model.displayName}
                conditional={wb.isConditionalSim}
                onDeploy={() => {
                  wb.setMeasurement(null);
                  wb.handleSelectStage("deploy");
                }}
                onSettings={() => {
                  wb.setSettingsInitialTab("model");
                  wb.setSettingsOpen(true);
                }}
                onSwitchTopology={wb.handleSwitchTopology}
                onPatch={wb.handlePatchDraftB}
              />
            </Suspense>
          )}
        </div>
      )}

      {/* Fixed Overlay Settings Drawer (lazy-mounted on first open; stays mounted for focus restore) */}
      {(wb.settingsOpen || wb.settingsMounted) && (
        <Suspense fallback={null}>
          <ResolvedSettingsDrawer
            isOpen={wb.settingsOpen}
            initialTab={wb.settingsInitialTab}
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
            modern={wb.modern}
            onClose={() => {
              wb.setSettingsOpen(false);
              wb.setHighlightedKnobId(null);
            }}
            onSelectModelPreset={wb.handleSelectModelPreset}
            onPatchDraftB={wb.handlePatchDraftB}
            onSwitchTopology={wb.handleSwitchTopology}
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
