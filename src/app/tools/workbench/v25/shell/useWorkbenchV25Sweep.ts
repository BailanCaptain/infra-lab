import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AisBenchImportResult } from "../../../../../sim/pareto/a3/aisBenchImport";
import {
  type AisBenchPerfReport,
  buildAisBenchReport,
  clientSamplesFromPlayableSource,
  computeGoodputMigration,
  type GoodputMigrationSummary,
} from "../../../../../sim/pareto/a3/aisBenchMetrics";
import type { Job } from "../../../../../sim/pareto/a3/events";
import type { CompiledStepClock } from "../../../../../sim/pareto/a3/stepLayerClock";
import type { LaneKey, RequestId } from "../../../../../sim/pareto/a3/workbenchContracts";
import type {
  WorkbenchConfigOverrides,
  WorkbenchModelInput,
} from "../../../../../sim/pareto/a3/workbenchTrace";
import { laneKeyString } from "../../../../../sim/pareto/a3/workbenchV2Ledger";
import {
  createPlayableSourceFromSummary,
  type WorkbenchPlayableSource,
} from "../../../../../sim/pareto/a3/workbenchV2Query";
import type {
  Axis,
  IsolatedCompareStateV25,
  LoadPoint,
  Side,
  Slo,
  SweepInput,
  SweepPointSummary,
  SweepReply,
} from "../../../../../sim/pareto/a3/workbenchV25Contracts";
import {
  createEmptySweepPointSummary,
  DEFAULT_CLOSED_CONCURRENCIES,
  DEFAULT_OPEN_RATES,
} from "../../../../../sim/pareto/a3/workbenchV25Contracts";
import type { SweepCurvePoint } from "../../../../../viz2d/workbench/perf/sweepPlotMath";
import {
  acquireSharedSweepClient,
  allocateSharedSweepRevision,
  type HydratedSweepBundle,
  releaseSharedSweepClient,
  type WorkbenchSweepClient,
} from "../../worker/workbenchSweepClient";
import type { PerfAxisKindV25, PerfWorkloadPresetV25 } from "./urlCodecV25";
import {
  buildSweepCurvePoint,
  buildV25SweepAxes,
  buildV25SweepJobs,
  defaultAxisXForKind,
  extractXSlotForAxis,
  formatAisBenchStageForAxis,
  resolveParentJobsForIsolated,
} from "./workbenchV25State";

interface UseWorkbenchV25SweepArgs {
  readonly activeSide: Side;
  readonly experimentId: string;
  readonly revision: number;
  readonly modelInput: WorkbenchModelInput;
  readonly scriptText: string;
  readonly rawTrafficCsv: string;
  readonly customJobs: readonly Job[] | undefined;
  readonly overridesA: WorkbenchConfigOverrides;
  readonly overridesB: WorkbenchConfigOverrides | null;
  readonly acceptTightBudgetRisk: boolean;
  readonly conditionalA: boolean;
  readonly conditionalB: boolean;
  readonly slo: Slo;
  readonly perfAxisKind: PerfAxisKindV25;
  readonly perfWorkloadPreset: PerfWorkloadPresetV25;
  readonly initialAxisX: number | null;
  readonly liveSourceA: WorkbenchPlayableSource | null;
  readonly liveSourceB: WorkbenchPlayableSource | null;
  readonly importedAisBench: AisBenchImportResult | null;
  readonly canSimulateTraceA?: boolean | undefined;
  readonly canSimulateTraceB?: boolean | undefined;
  readonly traceError?: string | null | undefined;
}

interface SweepPointEntry {
  readonly jobId: string;
  readonly revision: number;
  readonly point: LoadPoint;
  readonly summary: SweepPointSummary;
}

function summaryFromReport(report: AisBenchPerfReport): SweepPointSummary {
  return {
    ...createEmptySweepPointSummary(),
    outputTokPerSec: report.totals.OutputTokenThroughput.scalar.value,
    goodputReqPerSec: report.totals.Goodput.scalar.value,
    ttftP95Ms: report.sampleRows.TTFT.cells.P95.value,
    tpotP95Ms: report.sampleRows.TPOT.cells.P95.value,
    e2elP95Ms: report.sampleRows.E2EL.cells.P95.value,
    itlP95Ms: report.sampleRows.ITL.cells.P95.value,
    itlP99Ms: report.sampleRows.ITL.cells.P99.value,
    passed: report.counts.passed,
    failed: report.counts.failed,
    preemptions: report.totals.Preemptions.scalar.value,
    peakBlocks: null,
  };
}

function buildTraceSyntheticEntry(
  source: WorkbenchPlayableSource,
  side: Side,
  experimentId: string,
  slo: Slo,
  conditional: boolean,
  sourceKeys?: readonly string[],
): {
  readonly curvePoint: SweepCurvePoint;
  readonly report: AisBenchPerfReport;
  readonly samples: ReturnType<typeof clientSamplesFromPlayableSource>;
} {
  const pointId = `trace-${side}-${source.identity.runId}`;
  const evidence = {
    kind: "sim" as const,
    ledgerKey: `trace-ledger-${source.identity.runId}`,
    clockRev: "v25.1",
    conditional,
  };
  const samples = clientSamplesFromPlayableSource(source, sourceKeys);
  const report = buildAisBenchReport({
    pointId,
    runId: source.identity.runId,
    evidence,
    samples,
    slo,
    stage: "trace",
  });
  const point: LoadPoint = {
    id: pointId,
    experimentId,
    runId: source.identity.runId,
    side,
    axis: { kind: "trace", traceKey: "current-trace" },
    tier: "full",
    n: samples.length,
    configKey: source.identity.effectiveInputKey,
    workloadKey: "current-trace",
    evidence,
    reportKey: `rep-${pointId}`,
  };
  return {
    curvePoint: buildSweepCurvePoint(point, summaryFromReport(report)),
    report,
    samples,
  };
}

export function useWorkbenchV25Sweep({
  activeSide,
  experimentId,
  revision,
  modelInput,
  scriptText,
  rawTrafficCsv,
  customJobs,
  overridesA,
  overridesB,
  acceptTightBudgetRisk,
  conditionalA,
  conditionalB,
  slo,
  perfAxisKind,
  perfWorkloadPreset,
  initialAxisX,
  liveSourceA,
  liveSourceB,
  importedAisBench,
  canSimulateTraceA = true,
  canSimulateTraceB = true,
  traceError = null,
}: UseWorkbenchV25SweepArgs) {
  const sweepClientRef = useRef<WorkbenchSweepClient | null>(null);
  const mountedRef = useRef<boolean>(true);
  const ownedPointCountsRef = useRef<Map<string, number>>(new Map());
  const inFlightHydrateRef = useRef<Map<string, Promise<WorkbenchPlayableSource | null>>>(new Map());
  const inFlightIsolatedRef = useRef<Map<string, Promise<WorkbenchPlayableSource | null>>>(new Map());
  const pinnedPointRef = useRef<{ A: string | null; B: string | null }>({ A: null, B: null });

  const getSweepClient = useCallback((): WorkbenchSweepClient => {
    if (!sweepClientRef.current || sweepClientRef.current.isDisposed()) {
      sweepClientRef.current = acquireSharedSweepClient();
    }
    return sweepClientRef.current;
  }, []);

  const recordAcquiredPoint = useCallback((pointId: string) => {
    ownedPointCountsRef.current.set(pointId, (ownedPointCountsRef.current.get(pointId) ?? 0) + 1);
  }, []);

  const releaseOwnedPoint = useCallback((client: WorkbenchSweepClient, pointId: string) => {
    const cur = ownedPointCountsRef.current.get(pointId) ?? 0;
    if (cur <= 0) return;
    if (cur === 1) ownedPointCountsRef.current.delete(pointId);
    else ownedPointCountsRef.current.set(pointId, cur - 1);
    client.releasePoint(pointId);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const client = sweepClientRef.current;
      if (client) {
        for (const [pointId, count] of ownedPointCountsRef.current.entries()) {
          for (let i = 0; i < count; i++) {
            client.releasePoint(pointId);
          }
        }
        ownedPointCountsRef.current.clear();
        pinnedPointRef.current = { A: null, B: null };
        inFlightHydrateRef.current.clear();
        inFlightIsolatedRef.current.clear();
        releaseSharedSweepClient(client);
        sweepClientRef.current = null;
      }
    };
  }, []);

  const [entriesA, setEntriesA] = useState<readonly SweepPointEntry[]>([]);
  const [entriesB, setEntriesB] = useState<readonly SweepPointEntry[]>([]);
  const [selectedXValue, setSelectedXValue] = useState<number | null>(
    () => initialAxisX ?? defaultAxisXForKind(perfAxisKind),
  );
  const selectedXValueRef = useRef<number | null>(selectedXValue);
  selectedXValueRef.current = selectedXValue;
  const [isSweeping, setIsSweeping] = useState(perfAxisKind !== "trace" && !importedAisBench);
  const [failure, setFailure] = useState<string | null>(null);
  const [hydratedByPointId, setHydratedByPointId] = useState<
    Readonly<Record<string, WorkbenchPlayableSource>>
  >({});
  const [isolatedCache, setIsolatedCache] = useState<Readonly<Record<string, WorkbenchPlayableSource>>>({});
  const [isolatedStatus, setIsolatedStatus] = useState<IsolatedCompareStateV25>({ kind: "idle" });
  const sweepClockCacheRef = useRef<Map<string, CompiledStepClock | null>>(new Map());
  const inFlightSweepClockRef = useRef<Set<string>>(new Set());
  const [, setSweepClockRev] = useState<number>(0);

  const sweepJobs = useMemo(
    () => buildV25SweepJobs(rawTrafficCsv, customJobs, perfWorkloadPreset, perfAxisKind),
    [rawTrafficCsv, customJobs, perfWorkloadPreset, perfAxisKind],
  );
  const sweepSourceKeys = useMemo(() => sweepJobs.map((j) => j.sourceKey), [sweepJobs]);
  const traceSourceKeys = useMemo(
    () => buildV25SweepJobs(rawTrafficCsv, customJobs, "trace36", "trace").map((j) => j.sourceKey),
    [rawTrafficCsv, customJobs],
  );

  const makeSweepClockResolver = useCallback(
    (ledgerKey: string) =>
      (lane: LaneKey, stepIndex: number): CompiledStepClock | null => {
        const key = `${ledgerKey}@${laneKeyString(lane)}@${stepIndex}`;
        const cache = sweepClockCacheRef.current;
        if (cache.has(key)) return cache.get(key) ?? null;
        if (typeof window !== "undefined" && !inFlightSweepClockRef.current.has(key)) {
          inFlightSweepClockRef.current.add(key);
          const client = getSweepClient();
          void client
            .compilePointStepClock(ledgerKey, lane, stepIndex, { prefetchAdjacent: true })
            .then((res) => {
              inFlightSweepClockRef.current.delete(key);
              if (client.isDisposed()) return;
              cache.set(key, res.primary);
              for (const entry of res.clocks) {
                cache.set(`${ledgerKey}@${laneKeyString(entry.lane)}@${entry.stepIndex}`, entry.clock);
              }
              setSweepClockRev((r) => r + 1);
            })
            .catch(() => {
              inFlightSweepClockRef.current.delete(key);
            });
        }
        return null;
      },
    [getSweepClient],
  );

  const sweepJobSeqRef = useRef<number>(0);

  const allAxisSlots: readonly number[] = useMemo(() => {
    if (perfAxisKind === "closed") return DEFAULT_CLOSED_CONCURRENCIES;
    if (perfAxisKind === "open") return DEFAULT_OPEN_RATES;
    return [1];
  }, [perfAxisKind]);

  useEffect(() => {
    if (initialAxisX !== null) {
      setSelectedXValue(initialAxisX);
    }
  }, [initialAxisX]);

  useEffect(() => {
    if (perfAxisKind === "trace") {
      setSelectedXValue(1);
      return;
    }
    if (
      selectedXValue === null ||
      (!allAxisSlots.includes(selectedXValue) && selectedXValue !== initialAxisX)
    ) {
      setSelectedXValue(defaultAxisXForKind(perfAxisKind));
    }
  }, [perfAxisKind, allAxisSlots, selectedXValue, initialAxisX]);

  // Keep both sides mounted while switching between a point and its evidence.
  useEffect(() => {
    if (typeof window === "undefined" || importedAisBench || perfAxisKind === "trace") return;
    const client = getSweepClient();
    const jobs = sweepJobs;
    const defaults = buildV25SweepAxes(perfAxisKind);
    setFailure(null);
    const seq = ++sweepJobSeqRef.current;
    const sweepRev = allocateSharedSweepRevision();
    const jobIdA = `sweep-${experimentId}-r${revision}-A-${seq}`;
    const jobIdB = `sweep-${experimentId}-r${revision}-B-${seq}`;

    const runB = Boolean(overridesB);
    setEntriesA([]);
    setEntriesB([]);
    setIsSweeping(true);

    const preferredX = selectedXValueRef.current;
    const priorityAxis: Axis | null =
      preferredX !== null
        ? perfAxisKind === "closed"
          ? { kind: "closed", concurrency: preferredX }
          : { kind: "open", rate: preferredX, burstiness: 1, clientCap: null }
        : null;

    const axes =
      priorityAxis && !defaults.some((a) => extractXSlotForAxis(a) === preferredX)
        ? [priorityAxis, ...defaults]
        : defaults;
    let pending = runB ? 2 : 1;
    let active = true;
    const onFailure = (error: Error) => {
      if (!active) return;
      setFailure(error.message);
      setIsSweeping(false);
    };
    const markOneDone = () => {
      pending--;
      if (pending <= 0) setIsSweeping(false);
    };

    const handleReply = (side: Side, jobId: string) => (reply: SweepReply) => {
      if (!active || reply.jobId !== jobId || reply.revision !== sweepRev) return;
      if (reply.type === "error") setFailure(reply.message);
      if (reply.type === "point") {
        const entry: SweepPointEntry = {
          jobId,
          revision: sweepRev,
          point: reply.point,
          summary: reply.summary,
        };
        const updater = (prev: readonly SweepPointEntry[]) => {
          const idx = prev.findIndex((p) => p.point.id === entry.point.id);
          const next = idx >= 0 ? [...prev.slice(0, idx), entry, ...prev.slice(idx + 1)] : [...prev, entry];
          next.sort((a, b) => extractXSlotForAxis(a.point.axis) - extractXSlotForAxis(b.point.axis));
          return next;
        };
        if (side === "A") setEntriesA(updater);
        else setEntriesB(updater);
      } else if (reply.type === "done" || reply.type === "cancelled") {
        markOneDone();
      }
    };

    {
      const inputA: SweepInput = {
        jobId: jobIdA,
        revision: sweepRev,
        experimentId,
        side: "A",
        acceptTightBudgetRisk,
        deployment: {
          model: modelInput,
          scriptText,
          overrides: overridesA,
        },
        jobs,
        axes,
        seed: 42,
        tier: "full",
        slo,
      };
      void client.startSweep(inputA, { priorityAxis, onReply: handleReply("A", jobIdA) }).catch(onFailure);
    }

    if (overridesB) {
      const inputB: SweepInput = {
        jobId: jobIdB,
        revision: sweepRev,
        experimentId,
        side: "B",
        acceptTightBudgetRisk,
        deployment: {
          model: modelInput,
          scriptText,
          overrides: overridesB,
        },
        jobs,
        axes,
        seed: 42,
        tier: "full",
        slo,
      };
      void client.startSweep(inputB, { priorityAxis, onReply: handleReply("B", jobIdB) }).catch(onFailure);
    }

    return () => {
      active = false;
      client.cancelSweep(jobIdA, sweepRev);
      if (runB) client.cancelSweep(jobIdB, sweepRev);
    };
  }, [
    experimentId,
    revision,
    modelInput,
    scriptText,
    sweepJobs,
    overridesA,
    overridesB,
    acceptTightBudgetRisk,
    slo,
    perfAxisKind,
    importedAisBench,
    getSweepClient,
  ]);

  // Synthesize trace mode directly from active liveSourceA / liveSourceB with zero delay
  const traceSynthA = useMemo(() => {
    if (perfAxisKind !== "trace" || !liveSourceA) return null;
    return buildTraceSyntheticEntry(
      liveSourceA,
      "A",
      experimentId,
      slo,
      conditionalA,
      traceSourceKeys.length === liveSourceA.requests.length ? traceSourceKeys : undefined,
    );
  }, [perfAxisKind, liveSourceA, experimentId, slo, conditionalA, traceSourceKeys]);

  const traceSynthB = useMemo(() => {
    if (perfAxisKind !== "trace" || !liveSourceB) return null;
    return buildTraceSyntheticEntry(
      liveSourceB,
      "B",
      experimentId,
      slo,
      conditionalB,
      traceSourceKeys.length === liveSourceB.requests.length ? traceSourceKeys : undefined,
    );
  }, [perfAxisKind, liveSourceB, experimentId, slo, conditionalB, traceSourceKeys]);

  const seriesA: readonly SweepCurvePoint[] = useMemo(() => {
    if (perfAxisKind === "trace") return traceSynthA ? [traceSynthA.curvePoint] : [];
    return entriesA.map((e) => buildSweepCurvePoint(e.point, e.summary));
  }, [perfAxisKind, traceSynthA, entriesA]);

  const seriesB: readonly SweepCurvePoint[] = useMemo(() => {
    if (perfAxisKind === "trace") return traceSynthB ? [traceSynthB.curvePoint] : [];
    return entriesB.map((e) => buildSweepCurvePoint(e.point, e.summary));
  }, [perfAxisKind, traceSynthB, entriesB]);

  // Strict exact X-slot resolution (P1-03): NEVER substitute entries[0] or the opposite side!
  const effectiveSelectedX = selectedXValue ?? defaultAxisXForKind(perfAxisKind);

  const activeEntryA = useMemo(() => {
    if (perfAxisKind === "trace") return null;
    return entriesA.find((e) => extractXSlotForAxis(e.point.axis) === effectiveSelectedX) ?? null;
  }, [perfAxisKind, entriesA, effectiveSelectedX]);

  const activeEntryB = useMemo(() => {
    if (perfAxisKind === "trace") return null;
    return entriesB.find((e) => extractXSlotForAxis(e.point.axis) === effectiveSelectedX) ?? null;
  }, [perfAxisKind, entriesB, effectiveSelectedX]);

  const activeLoadPoint: LoadPoint | null = useMemo(() => {
    if (importedAisBench) {
      const rep = importedAisBench.importedReport;
      return {
        id: rep.pointId,
        experimentId,
        runId: rep.runId,
        side: "A",
        axis: { kind: "trace", traceKey: rep.tool.sourceKey },
        tier: "full",
        n: rep.requestCount,
        configKey: "imported",
        workloadKey: rep.tool.sourceKey,
        evidence: rep.evidence,
        reportKey: rep.pointId,
      };
    }
    if (perfAxisKind === "trace") {
      if (activeSide === "B") return traceSynthB?.curvePoint.point ?? null;
      return traceSynthA?.curvePoint.point ?? null;
    }
    if (activeSide === "B") return activeEntryB?.point ?? null;
    return activeEntryA?.point ?? null;
  }, [
    importedAisBench,
    experimentId,
    perfAxisKind,
    activeSide,
    traceSynthA,
    traceSynthB,
    activeEntryA,
    activeEntryB,
  ]);

  // Track pinned point IDs per side so switching load points or unmounting releases heavy ledgers (P2-08)
  const hydrateEntry = useCallback(
    async (entry: SweepPointEntry): Promise<WorkbenchPlayableSource | null> => {
      if (entry.point.evidence.kind !== "sim") return null;
      const existing = hydratedByPointId[entry.point.id];
      if (existing) return existing;
      const pending = inFlightHydrateRef.current.get(entry.point.id);
      if (pending) return pending;

      const task = (async (): Promise<WorkbenchPlayableSource | null> => {
        try {
          const client = getSweepClient();
          const hydrated: HydratedSweepBundle = await client.hydratePoint(
            entry.jobId,
            entry.revision,
            entry.point.id,
          );
          recordAcquiredPoint(entry.point.id);
          if (!mountedRef.current) {
            releaseOwnedPoint(client, entry.point.id);
            return null;
          }
          const src = createPlayableSourceFromSummary(
            hydrated.summary,
            hydrated.bundle,
            makeSweepClockResolver(hydrated.ledgerKey),
          );
          const sideKey = entry.point.side;
          const prevPinned = pinnedPointRef.current[sideKey];
          if (prevPinned === entry.point.id) {
            releaseOwnedPoint(client, entry.point.id);
          } else {
            if (prevPinned) {
              releaseOwnedPoint(client, prevPinned);
            }
            pinnedPointRef.current[sideKey] = entry.point.id;
          }
          setHydratedByPointId((prev) => {
            const next: Record<string, WorkbenchPlayableSource> = {
              ...prev,
              [entry.point.id]: prev[entry.point.id] ?? src,
            };
            if (prevPinned && prevPinned !== entry.point.id) {
              delete next[prevPinned];
            }
            return next;
          });
          return src;
        } catch (error) {
          if (mountedRef.current) {
            setFailure(error instanceof Error ? error.message : "无法重建负载点");
          }
          return null;
        } finally {
          inFlightHydrateRef.current.delete(entry.point.id);
        }
      })();

      inFlightHydrateRef.current.set(entry.point.id, task);
      return task;
    },
    [hydratedByPointId, getSweepClient, makeSweepClockResolver, recordAcquiredPoint, releaseOwnedPoint],
  );

  useEffect(() => {
    if (typeof window === "undefined" || importedAisBench || perfAxisKind === "trace") return;
    if (
      activeEntryA &&
      activeEntryA.point.evidence.kind === "sim" &&
      !hydratedByPointId[activeEntryA.point.id]
    ) {
      void hydrateEntry(activeEntryA);
    }
    if (
      activeEntryB &&
      activeEntryB.point.evidence.kind === "sim" &&
      !hydratedByPointId[activeEntryB.point.id]
    ) {
      void hydrateEntry(activeEntryB);
    }
  }, [perfAxisKind, importedAisBench, activeEntryA, activeEntryB, hydratedByPointId, hydrateEntry]);

  const activeSourceA: WorkbenchPlayableSource | null = useMemo(() => {
    if (perfAxisKind === "trace") return liveSourceA;
    return activeEntryA ? (hydratedByPointId[activeEntryA.point.id] ?? null) : null;
  }, [perfAxisKind, liveSourceA, activeEntryA, hydratedByPointId]);

  const activeSourceB: WorkbenchPlayableSource | null = useMemo(() => {
    if (perfAxisKind === "trace") return liveSourceB;
    return activeEntryB ? (hydratedByPointId[activeEntryB.point.id] ?? null) : null;
  }, [perfAxisKind, liveSourceB, activeEntryB, hydratedByPointId]);

  const reportA: AisBenchPerfReport | null = useMemo(() => {
    if (importedAisBench) return importedAisBench.importedReport;
    if (perfAxisKind === "trace") return traceSynthA?.report ?? null;
    if (!activeEntryA) return null;
    if (activeEntryA.point.evidence.kind !== "sim") {
      return buildAisBenchReport({
        pointId: activeEntryA.point.id,
        runId: activeEntryA.point.runId,
        evidence: activeEntryA.point.evidence,
        samples: [],
        slo,
        stage: formatAisBenchStageForAxis(activeEntryA.point.axis),
      });
    }
    if (!activeSourceA) return null;
    const keys = sweepSourceKeys.length === activeSourceA.requests.length ? sweepSourceKeys : undefined;
    return buildAisBenchReport({
      pointId: activeEntryA.point.id,
      runId: activeEntryA.point.runId,
      evidence: activeEntryA.point.evidence,
      samples: clientSamplesFromPlayableSource(activeSourceA, keys),
      slo,
      stage: formatAisBenchStageForAxis(activeEntryA.point.axis),
    });
  }, [importedAisBench, perfAxisKind, traceSynthA, activeEntryA, activeSourceA, sweepSourceKeys, slo]);

  const reportB: AisBenchPerfReport | null = useMemo(() => {
    if (importedAisBench) return importedAisBench.derivedReport;
    if (perfAxisKind === "trace") return traceSynthB?.report ?? null;
    if (!activeEntryB) return null;
    if (activeEntryB.point.evidence.kind !== "sim") {
      return buildAisBenchReport({
        pointId: activeEntryB.point.id,
        runId: activeEntryB.point.runId,
        evidence: activeEntryB.point.evidence,
        samples: [],
        slo,
        stage: formatAisBenchStageForAxis(activeEntryB.point.axis),
      });
    }
    if (!activeSourceB) return null;
    const keys = sweepSourceKeys.length === activeSourceB.requests.length ? sweepSourceKeys : undefined;
    return buildAisBenchReport({
      pointId: activeEntryB.point.id,
      runId: activeEntryB.point.runId,
      evidence: activeEntryB.point.evidence,
      samples: clientSamplesFromPlayableSource(activeSourceB, keys),
      slo,
      stage: formatAisBenchStageForAxis(activeEntryB.point.axis),
    });
  }, [importedAisBench, perfAxisKind, traceSynthB, activeEntryB, activeSourceB, sweepSourceKeys, slo]);

  const isReportPending = useMemo(() => {
    if (importedAisBench) return false;
    if (activeSide === "B") {
      if (!overridesB) return false;
      if (reportB !== null) return false;
      if (perfAxisKind === "trace") {
        return canSimulateTraceB && !traceError && liveSourceB === null;
      }
      return isSweeping || (activeEntryB !== null && activeEntryB.point.evidence.kind === "sim");
    }
    if (reportA !== null) return false;
    if (perfAxisKind === "trace") {
      return canSimulateTraceA && !traceError && liveSourceA === null;
    }
    return isSweeping || (activeEntryA !== null && activeEntryA.point.evidence.kind === "sim");
  }, [
    importedAisBench,
    activeSide,
    overridesB,
    reportA,
    reportB,
    perfAxisKind,
    canSimulateTraceA,
    canSimulateTraceB,
    traceError,
    liveSourceA,
    liveSourceB,
    isSweeping,
    activeEntryA,
    activeEntryB,
  ]);

  const migration: GoodputMigrationSummary | null = useMemo(() => {
    if (importedAisBench) return null;
    if (perfAxisKind === "trace") {
      if (!traceSynthA || !traceSynthB) return null;
      return computeGoodputMigration(traceSynthA.samples, traceSynthB.samples, slo);
    }
    if (!activeSourceA || !activeSourceB) return null;
    const keysA = sweepSourceKeys.length === activeSourceA.requests.length ? sweepSourceKeys : undefined;
    const keysB = sweepSourceKeys.length === activeSourceB.requests.length ? sweepSourceKeys : undefined;
    return computeGoodputMigration(
      clientSamplesFromPlayableSource(activeSourceA, keysA),
      clientSamplesFromPlayableSource(activeSourceB, keysB),
      slo,
    );
  }, [
    importedAisBench,
    perfAxisKind,
    traceSynthA,
    traceSynthB,
    activeSourceA,
    activeSourceB,
    sweepSourceKeys,
    slo,
  ]);

  // Isolated Single-Request Baseline Rerun (P1-05):
  // Uses dedicated `client.runIsolatedSingleRequest(...)` namespace with the COMPLETE parent `jobs` list
  // preserving `cachedTokens` and `sourceKey` — NEVER cancels or poisons Side A/B sweep revisions!
  const runIsolatedSingleRequest = useCallback(
    async (
      source: WorkbenchPlayableSource,
      reqId: RequestId,
      side: Side,
      sideOverrides: WorkbenchConfigOverrides,
    ): Promise<WorkbenchPlayableSource | null> => {
      const cacheKey = `${source.identity.runId}:${reqId}`;
      const cached = isolatedCache[cacheKey];
      if (cached) {
        setIsolatedStatus({
          kind: "ready",
          parentRunId: source.identity.runId,
          reqId,
          pointId: cached.identity.runId,
          runId: cached.identity.runId,
        });
        return cached;
      }
      const pendingIso = inFlightIsolatedRef.current.get(cacheKey);
      if (pendingIso) return pendingIso;
      const lc = source.requests.find((r) => r.id === reqId);
      if (!lc) {
        setIsolatedStatus({
          kind: "error",
          code: "INVALID_INPUT",
          message: `在当前运行中未找到请求 #${reqId + 1}`,
        });
        return null;
      }
      setIsolatedStatus({ kind: "loading", parentRunId: source.identity.runId, reqId });
      const client = getSweepClient();
      const parentJobs = resolveParentJobsForIsolated(
        source,
        rawTrafficCsv,
        customJobs,
        perfWorkloadPreset,
        perfAxisKind,
      );
      const targetJob = parentJobs[reqId];
      const task = (async (): Promise<WorkbenchPlayableSource | null> => {
        try {
          const res = await client.runIsolatedSingleRequest({
            experimentId,
            side,
            deployment: {
              model: modelInput,
              scriptText,
              overrides: sideOverrides,
            },
            jobs: parentJobs,
            sourceRunId: source.identity.runId,
            sourceReqId: reqId,
            ...(targetJob?.sourceKey ? { sourceKey: targetJob.sourceKey } : {}),
            seed: 42,
            slo,
            acceptTightBudgetRisk,
          });
          recordAcquiredPoint(res.point.id);
          if (!mountedRef.current) {
            releaseOwnedPoint(client, res.point.id);
            return null;
          }
          const isoSource = createPlayableSourceFromSummary(
            res.hydrated.summary,
            res.hydrated.bundle,
            makeSweepClockResolver(res.hydrated.ledgerKey),
          );
          setIsolatedCache((prev) => ({ ...prev, [cacheKey]: isoSource }));
          setIsolatedStatus({
            kind: "ready",
            parentRunId: source.identity.runId,
            reqId,
            pointId: res.point.id,
            runId: res.point.runId,
          });
          return isoSource;
        } catch (err) {
          if (mountedRef.current) {
            const code =
              err instanceof Error && "code" in err && typeof (err as { code?: unknown }).code === "string"
                ? ((err as { code: string }).code ?? "INTERNAL_ERROR")
                : "INTERNAL_ERROR";
            const message = err instanceof Error ? err.message : "单请求独占重跑失败";
            setIsolatedStatus({ kind: "error", code, message });
          }
          return null;
        } finally {
          inFlightIsolatedRef.current.delete(cacheKey);
        }
      })();
      inFlightIsolatedRef.current.set(cacheKey, task);
      return task;
    },
    [
      isolatedCache,
      getSweepClient,
      rawTrafficCsv,
      customJobs,
      perfWorkloadPreset,
      perfAxisKind,
      experimentId,
      modelInput,
      scriptText,
      slo,
      acceptTightBudgetRisk,
      makeSweepClockResolver,
      recordAcquiredPoint,
      releaseOwnedPoint,
    ],
  );

  return {
    seriesA,
    seriesB,
    allAxisSlots,
    activeLoadPoint,
    activeSourceA,
    activeSourceB,
    reportA,
    reportB,
    isReportPending,
    migration,
    isSweeping,
    selectedXValue: effectiveSelectedX,
    setSelectedXValue,
    isolatedCache,
    isolatedStatus,
    failure,
    runIsolatedSingleRequest,
  };
}
