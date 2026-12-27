import "../../../design/workbench-v25.css";
import "../../../design/workbench-v2.css";
import type React from "react";
import { lazy, Suspense } from "react";
import { DeploymentStage } from "./v2/deploy/DeploymentStage";
import { TransportBar } from "./v25/shell/TransportBar";
import { useWorkbenchController } from "./v25/shell/useWorkbenchController";
import { WorkbenchBar } from "./v25/shell/WorkbenchBar";
import { GLM52_CHALLENGE_ID } from "./workbenchSimBridge";

export type { WorkbenchView } from "./v25/shell/urlSnapshotResolver";

const loadRuntimeStage = () => import("./v2/runtime/RuntimeStage").then((m) => ({ default: m.RuntimeStage }));
const loadScoreStageV25 = () =>
  import("./v25/live/ScoreStageV25").then((m) => ({ default: m.ScoreStageV25 }));
const loadPerformanceStageV25 = () =>
  import("./v25/perf/PerformanceStageV25").then((m) => ({ default: m.PerformanceStageV25 }));
const loadSettingsDrawer = () =>
  import("./v25/shell/SettingsDrawer").then((m) => ({ default: m.SettingsDrawer }));

const LazyRuntimeStage = lazy(loadRuntimeStage);
const LazyScoreStageV25 = lazy(loadScoreStageV25);
const LazyPerformanceStageV25 = lazy(loadPerformanceStageV25);
const LazySettingsDrawer = lazy(loadSettingsDrawer);

let EagerRuntimeStage: typeof import("./v2/runtime/RuntimeStage").RuntimeStage | null = null;
let EagerScoreStageV25: typeof import("./v25/live/ScoreStageV25").ScoreStageV25 | null = null;
let EagerPerformanceStageV25: typeof import("./v25/perf/PerformanceStageV25").PerformanceStageV25 | null =
  null;
let EagerSettingsDrawer: typeof import("./v25/shell/SettingsDrawer").SettingsDrawer | null = null;

if (import.meta.env.MODE === "test") {
  const [runtimeMod, scoreMod, perfMod, settingsMod] = await Promise.all([
    import("./v2/runtime/RuntimeStage"),
    import("./v25/live/ScoreStageV25"),
    import("./v25/perf/PerformanceStageV25"),
    import("./v25/shell/SettingsDrawer"),
  ]);
  EagerRuntimeStage = runtimeMod.RuntimeStage;
  EagerScoreStageV25 = scoreMod.ScoreStageV25;
  EagerPerformanceStageV25 = perfMod.PerformanceStageV25;
  EagerSettingsDrawer = settingsMod.SettingsDrawer;
}

const PREFETCHERS = { loadRuntimeStage, loadSettingsDrawer } as const;

export function InferenceWorkbench(): React.ReactElement {
  const wb = useWorkbenchController(PREFETCHERS);
  const ResolvedRuntimeStage = EagerRuntimeStage ?? LazyRuntimeStage;
  const ResolvedScoreStageV25 = EagerScoreStageV25 ?? LazyScoreStageV25;
  const ResolvedPerformanceStageV25 = EagerPerformanceStageV25 ?? LazyPerformanceStageV25;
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
      {/* Level-1 Zone 2: Single-Row WorkbenchBar (48px) */}
      {!wb.runtime && (wb.stage !== "deploy" || wb.restoreState.kind === "unrecoverable") && (
        <WorkbenchBar
          {...(wb.backTarget.fromPage ? { backTarget: wb.backTarget } : {})}
          stage={wb.stage}
          side={wb.effectiveSide}
          hasSideB={wb.hasSideB}
          modelShortLabel={wb.modelShortLabel}
          topologySummary={wb.topologySummary}
          isPdTopology={wb.activeReport.effectiveConfig.topology === "pd"}
          selectedPool={wb.selectedPool}
          liveMode={wb.liveMode}
          focusedReqId={wb.displayFocusedReqId}
          totalRequests={wb.activeLiveSource?.requests.length ?? 0}
          liveTabDisabled={!wb.canEnterLiveFromDeploy && !wb.validDrilledLiveSource}
          liveTabDisabledReason={wb.activeProjection.capabilityReason}
          isConditionalSim={wb.isConditionalSim}
          perfAxisKind={wb.perfAxisKind}
          perfWorkloadPreset={wb.perfWorkloadPreset}
          perfViewMode={wb.perfViewMode}
          settingsOpen={wb.settingsOpen}
          paramsButtonRef={wb.paramsButtonRef}
          onSelectStage={wb.handleSelectStage}
          onSelectSide={(nextSide) => {
            wb.setPlaying(false);
            wb.clearDrillState();
            wb.setLayerLensTarget(null);
            wb.setSide(nextSide);
          }}
          onRevertB={wb.handleRevertB}
          onPromoteBToBaseline={wb.handlePromoteBToBaseline}
          onSelectPool={wb.setSelectedPool}
          onChangeLiveMode={wb.handleChangeLiveMode}
          onSearchRequest={(id) => {
            wb.setFocusedReqId(id);
            if (id !== null && wb.activeLiveSource) {
              const lc = wb.activeLiveSource.requests.find((r) => r.id === id);
              if (lc) wb.setClockMs(Number.isFinite(lc.prefillEndMs) ? lc.prefillEndMs : lc.arrivalMs);
            }
          }}
          onChangePerfAxisKind={(axis) => {
            wb.setImportedAisBench(null);
            wb.setPerfAxisKind(axis);
          }}
          onChangePerfWorkloadPreset={(preset) => {
            wb.setImportedAisBench(null);
            wb.setPerfWorkloadPreset(preset);
          }}
          onChangePerfViewMode={wb.setPerfViewMode}
          onOpenSettings={() => {
            wb.setPlaying(false);
            wb.setSettingsInitialTab("model");
            wb.setSettingsOpen(true);
          }}
        />
      )}

      {/* Level-1 Zone 3: Active Stage Content (Hc = H - N - 96) */}
      <div
        className="wb25-stage-body"
        data-testid="wb25-stage-body"
        data-restore-state={wb.restoreState.kind}
      >
        {wb.restoreState.kind === "unrecoverable" ? (
          <section className="wb25-unrecoverable-stage" data-testid="wb25-unrecoverable-state" role="alert">
            <h2 className="wb25-unrecoverable-title">现场不可复原</h2>
            <p className="wb25-unrecoverable-reason" data-testid="wb25-unrecoverable-reason">
              {wb.restoreState.reason}
            </p>
            <button
              type="button"
              className="wb25-primary-btn"
              data-testid="wb25-unrecoverable-reset"
              onClick={wb.handleResetFromUnrecoverable}
            >
              返回 01 默认工作台
            </button>
          </section>
        ) : (
          <>
            {wb.stage === "deploy" && (
              <DeploymentStage
                {...(wb.backTarget.fromPage ? { backTarget: wb.backTarget } : {})}
                preserveParams={wb.searchParams}
                connectorNote={wb.connectorNote}
                pdCmdMismatchWarning={wb.pdCmdMismatchWarning}
                urlNotice={wb.urlNotice}
                onDismissUrlNotice={() => wb.setUrlNotice(null)}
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

            {wb.stage === "live" && !wb.runtime && (
              <Suspense
                fallback={
                  <div className="wb2-pending" role="status">
                    正在加载运行总览…
                  </div>
                }
              >
                <ResolvedScoreStageV25
                  source={wb.activeLiveSource}
                  clockMs={wb.displayClockMs}
                  width={wb.viewport.width}
                  height={wb.viewport.height}
                  siteNavHeight={wb.viewport.siteNavRawHeight}
                  layoutSpec={wb.viewport.layoutSpec}
                  theme={wb.viewport.theme}
                  activeSide={wb.effectiveSide}
                  sourceA={wb.validDrilledLiveSource ? null : wb.live.liveSourceA}
                  sourceB={wb.validDrilledLiveSource ? null : wb.live.liveSourceB}
                  mode={wb.liveMode}
                  focusedReqId={wb.displayFocusedReqId}
                  focusedInstanceId={wb.focusedInstanceId}
                  {...(wb.viewRangeMs ? { viewRangeMs: wb.viewRangeMs } : {})}
                  isolatedBaselineSource={wb.isolatedBaselineSource}
                  isolatedStatus={wb.sweep.isolatedStatus}
                  comparisonSourceB={wb.comparisonLiveSource}
                  precomputedSnapshot={wb.liveSnapshot}
                  layerLensTarget={wb.layerLensTarget}
                  reducedMotion={wb.viewport.reducedMotion}
                  onChangeMode={wb.handleChangeLiveMode}
                  onChangeFocusedReqId={wb.setFocusedReqId}
                  onChangeFocusedInstanceId={wb.setFocusedInstanceId}
                  onChangeViewRangeMs={wb.setViewRangeMs}
                  onChangeLayerLensTarget={wb.setLayerLensTarget}
                  onEnterStepLens={wb.handleEnterStepLens}
                  onSeekClock={(nextMs) => {
                    wb.setPlaying(false);
                    wb.setClockMs(nextMs);
                  }}
                  onToggleGatewayPolicy={wb.handleToggleGatewayPolicy}
                  onRequestIsolatedRerun={wb.handleRequestIsolatedRerun}
                />
              </Suspense>
            )}

            {wb.stage === "perf" && (
              <div className="wb25-perf-wrapper" data-testid="wb25-perf-wrapper">
                <Suspense
                  fallback={
                    <div className="wb2-pending" role="status">
                      正在加载性能曲线与压测报表…
                    </div>
                  }
                >
                  <ResolvedPerformanceStageV25
                    seriesA={wb.sweep.seriesA}
                    seriesB={wb.sweep.seriesB}
                    allAxisSlots={wb.sweep.allAxisSlots}
                    slo={wb.slo}
                    activeLoadPoint={wb.sweep.activeLoadPoint}
                    activeSide={wb.effectiveSide}
                    hasSideB={wb.hasSideB}
                    isReportPending={wb.sweep.isReportPending}
                    reportA={wb.sweep.reportA}
                    reportB={wb.sweep.reportB}
                    importedTelemetryMeta={wb.importedTelemetryMeta}
                    migration={wb.sweep.migration}
                    viewMode={wb.perfViewMode}
                    reportSubView={wb.reportSubView}
                    viewportWidth={wb.viewport.width}
                    viewportContentHeight={wb.viewport.layoutSpec.contentHeight}
                    onChangeSide={(nextSide) => {
                      wb.setPlaying(false);
                      wb.setSide(nextSide);
                    }}
                    onChangeViewMode={wb.setPerfViewMode}
                    onChangeReportSubView={wb.setReportSubView}
                    onSelectLoadPoint={wb.sweep.selectLoadPoint}
                    onLocateContributor={wb.handleLocateFromPerf}
                    onSelectMigrationReq={wb.handleSelectMigrationReq}
                    onJumpToLivePoint={(pt) => {
                      void wb.handleJumpToLivePoint(pt);
                    }}
                  />
                </Suspense>
              </div>
            )}
          </>
        )}
      </div>

      {/* Level-1 Zone 4: Single-Row TransportBar (48px) */}
      {wb.stage !== "deploy" && !wb.runtime && (
        <TransportBar
          stage={wb.stage}
          prescriptions={wb.activeProjection.prescriptions}
          activePrescriptionId={wb.activePrescriptionId}
          deployCapabilityTier={wb.activeProjection.capabilityTier}
          deployCapability={wb.activeProjection.capability}
          deployDeficitLabel={wb.deployDeficitLabel}
          hasSideB={wb.hasSideB}
          isOpeningLive={wb.live.isOpeningLive}
          onSelectPrescription={wb.handleSelectPrescription}
          onAcceptTightBudgetRisk={wb.handleAcceptTightBudgetRisk}
          onEnterLiveFromDeploy={() => wb.handleSelectStage("live")}
          onEnterPerfFromDeploy={() => wb.handleSelectStage("perf")}
          clockMs={wb.displayClockMs}
          durationMs={wb.durationMs}
          playing={wb.playing}
          playbackDisabled={wb.restoreState.kind !== "ready" || !wb.activeLiveSource}
          playbackSpeed={wb.playbackSpeed}
          metricsSoFar={wb.liveMetricsSoFar}
          originContext={wb.originContext}
          onTogglePlay={() => wb.setPlaying((p) => !p)}
          onScrubStart={() => wb.setPlaying(false)}
          onScrubChange={(nextMs) => {
            wb.setPlaying(false);
            wb.setClockMs(nextMs);
          }}
          onScrubEnd={(finalMs) => {
            wb.setPlaying(false);
            wb.setClockMs(finalMs);
            wb.syncUrl({ stage: "live", clockMs: finalMs }, "replace");
          }}
          onChangeSpeed={wb.setPlaybackSpeed}
          onJumpToPerfMetric={() => {
            wb.setPlaying(false);
            wb.setPerfViewMode("report");
            wb.setStage("perf");
            wb.syncUrl({ stage: "perf" }, "push");
          }}
          onReturnToOriginCell={wb.handleReturnToOriginCell}
          activeLoadPoint={wb.sweep.activeLoadPoint}
          perfDeltaSummary={wb.perfDeltaSummary}
          slo={wb.slo}
          canJumpLiveFromPerf={wb.canJumpLiveFromPerf}
          perfJumpDisabledReason={wb.perfJumpDisabledReason}
          onJumpToLiveFromPerf={() => {
            if (wb.sweep.activeLoadPoint) void wb.handleJumpToLivePoint(wb.sweep.activeLoadPoint);
          }}
        />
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
