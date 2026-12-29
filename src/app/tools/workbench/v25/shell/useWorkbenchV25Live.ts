import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Job } from "../../../../../sim/pareto/a3/events";
import type { CompiledStepClock } from "../../../../../sim/pareto/a3/stepLayerClock";
import type { LaneKey, RunId } from "../../../../../sim/pareto/a3/workbenchContracts";
import type {
  WorkbenchConfigOverrides,
  WorkbenchDeploymentReport,
  WorkbenchModelInput,
} from "../../../../../sim/pareto/a3/workbenchTrace";
import { laneKeyString } from "../../../../../sim/pareto/a3/workbenchV2Ledger";
import {
  createPlayableSourceFromSummary,
  type WorkbenchPlayableSource,
} from "../../../../../sim/pareto/a3/workbenchV2Query";
import type { Side } from "../../../../../sim/pareto/a3/workbenchV25Contracts";
import {
  createInMemoryWorkbenchWorkerFactory,
  createWorkbenchSessionClient,
  defaultWorkbenchWorkerFactory,
  type ExperimentSession,
  type WorkbenchSessionClient,
} from "../../worker/workbenchWorkerClient";

interface UseWorkbenchV25LiveArgs {
  readonly side: Side;
  readonly revision: number;
  readonly modelInput: WorkbenchModelInput;
  readonly scriptText: string;
  readonly customJobs: readonly Job[] | undefined;
  readonly overridesA: WorkbenchConfigOverrides;
  readonly overridesB: WorkbenchConfigOverrides | null;
  readonly reportA: WorkbenchDeploymentReport;
  readonly reportB: WorkbenchDeploymentReport | null;
  readonly acceptTightBudgetRisk?: boolean;
  readonly disabled?: boolean;
}

export function useWorkbenchV25Live({
  side,
  revision,
  modelInput,
  scriptText,
  customJobs,
  overridesA,
  overridesB,
  reportA,
  reportB,
  acceptTightBudgetRisk = false,
  disabled = false,
}: UseWorkbenchV25LiveArgs) {
  const clientRef = useRef<WorkbenchSessionClient | null>(null);
  const getClient = useCallback((): WorkbenchSessionClient => {
    if (!clientRef.current || clientRef.current.isDisposed()) {
      clientRef.current = createWorkbenchSessionClient({
        workerFactory:
          typeof Worker !== "undefined"
            ? defaultWorkbenchWorkerFactory
            : createInMemoryWorkbenchWorkerFactory(),
      });
    }
    return clientRef.current;
  }, []);

  // Bootstrap the selected trace synchronously for SSR when kernels are available.
  if (!disabled && !clientRef.current && typeof window === "undefined") {
    const initClient = getClient();
    const targetOv =
      side === "B" && overridesB && reportB?.canSimulateLive
        ? overridesB
        : side === "A" && reportA.canSimulateLive
          ? overridesA
          : null;
    if (targetOv) {
      initClient.openSessionSyncIfReady({
        model: modelInput,
        scriptText,
        overrides: targetOv,
        ...(customJobs ? { jobs: customJobs } : {}),
      });
    }
  }

  const [session, setSession] = useState<ExperimentSession | null>(
    () => clientRef.current?.getSession() ?? null,
  );
  const [sessionPrimarySide, setSessionPrimarySide] = useState<Side>(() =>
    side === "B" && reportB?.canSimulateLive && (typeof window === "undefined" || !reportA.canSimulateLive)
      ? "B"
      : "A",
  );
  const [liveError, setLiveError] = useState<string | null>(() =>
    !disabled && !reportA.canSimulateLive && !(overridesB && reportB?.canSimulateLive)
      ? (reportA.blockerHeadline ?? "当前配置存在阻断，无法进入运行现场。")
      : null,
  );
  const compiledClockCacheRef = useRef<Map<string, CompiledStepClock | null>>(new Map());
  const inFlightClockKeysRef = useRef<Set<string>>(new Set());
  const [clockRevision, setClockRevision] = useState<number>(0);

  const makeClockResolver = useCallback(
    (runId: RunId) =>
      (lane: LaneKey, stepIndex: number): CompiledStepClock | null => {
        const key = `${runId}@${laneKeyString(lane)}@${stepIndex}`;
        const cache = compiledClockCacheRef.current;
        if (cache.has(key)) {
          return cache.get(key) ?? null;
        }
        if (typeof window !== "undefined" && !inFlightClockKeysRef.current.has(key)) {
          inFlightClockKeysRef.current.add(key);
          const client = getClient();
          void client
            .ensureStepClockCompiled(runId, lane, stepIndex, { prefetchAdjacent: true })
            .then((clock) => {
              inFlightClockKeysRef.current.delete(key);
              if (client.isDisposed() || clock === null) return;
              cache.set(key, clock);
              setClockRevision((r) => r + 1);
            })
            .catch(() => {
              inFlightClockKeysRef.current.delete(key);
            });
        }
        return null;
      },
    [getClient],
  );

  useEffect(() => {
    if (disabled) return;
    const client = getClient();
    const unsub = client.subscribe((next) => {
      setSession(next);
    });
    return () => {
      unsub();
      openSeqRef.current++;
      loadedKeyRef.current = null;
      inFlightClockKeysRef.current.clear();
      client.dispose();
      if (clientRef.current === client) {
        clientRef.current = null;
      }
    };
  }, [disabled, getClient]);

  // Deterministic run signature to avoid redundant worker restarts when nothing changed
  const desiredKey = useMemo(() => {
    return JSON.stringify({
      revision,
      modelInput,
      scriptLen: scriptText.length,
      customJobCount: customJobs?.length ?? 0,
      overridesA,
      overridesB,
      canA: reportA.canSimulateLive,
      canB: reportB?.canSimulateLive ?? false,
      acceptTightBudgetRisk,
    });
  }, [
    revision,
    modelInput,
    scriptText.length,
    customJobs?.length,
    overridesA,
    overridesB,
    reportA.canSimulateLive,
    reportB?.canSimulateLive,
    acceptTightBudgetRisk,
  ]);

  const loadedKeyRef = useRef<string | null>(
    typeof window === "undefined" && clientRef.current?.getSession() ? desiredKey : null,
  );
  const openSeqRef = useRef<number>(0);

  const openOrSyncLiveSession = useCallback(async () => {
    if (typeof window === "undefined") return;
    const canA = reportA.canSimulateLive;
    const canB = Boolean(overridesB && reportB?.canSimulateLive);
    if (!canA && !canB) {
      setLiveError("当前配置存在启动阻断，无法进入运行现场。");
      return;
    }

    const seq = ++openSeqRef.current;
    const client = getClient();
    setLiveError(null);

    try {
      if (canA) {
        setSessionPrimarySide("A");
        await client.openSession(
          {
            model: modelInput,
            scriptText,
            overrides: overridesA,
            ...(customJobs ? { jobs: customJobs } : {}),
          },
          { acceptRisk: acceptTightBudgetRisk },
        );
        if (client.isDisposed() || openSeqRef.current !== seq) return;
        if (canB && overridesB) {
          client.applyOverridesPatch(() => overridesB, { debounceMs: 0 });
        }
      } else if (canB && overridesB) {
        setSessionPrimarySide("B");
        await client.openSession(
          {
            model: modelInput,
            scriptText,
            overrides: overridesB,
            ...(customJobs ? { jobs: customJobs } : {}),
          },
          { acceptRisk: acceptTightBudgetRisk },
        );
        if (client.isDisposed() || openSeqRef.current !== seq) return;
      }
      loadedKeyRef.current = desiredKey;
    } catch (err) {
      if (!client.isDisposed() && openSeqRef.current === seq) {
        setLiveError(err instanceof Error ? err.message : "启动运行现场推演失败");
      }
    }
  }, [
    reportA.canSimulateLive,
    reportB?.canSimulateLive,
    overridesA,
    overridesB,
    modelInput,
    scriptText,
    customJobs,
    desiredKey,
    acceptTightBudgetRisk,
    getClient,
  ]);

  // Also clear stale session immediately when switching to an unsimulatable model/config.
  useEffect(() => {
    if (disabled || typeof window === "undefined") return;
    if (!reportA.canSimulateLive && !(overridesB && reportB?.canSimulateLive)) {
      if (loadedKeyRef.current !== null || session !== null) {
        openSeqRef.current++;
        loadedKeyRef.current = null;
        setSession(null);
      }
      setLiveError(reportA.blockerHeadline ?? "当前配置存在阻断，无法进入运行现场。");
      return;
    }
    const activeClientSession = clientRef.current?.getSession() ?? null;
    if (loadedKeyRef.current === desiredKey && session !== null && activeClientSession !== null) return;
    void openOrSyncLiveSession();
  }, [
    disabled,
    desiredKey,
    session,
    reportA.canSimulateLive,
    reportA.blockerHeadline,
    overridesB,
    reportB?.canSimulateLive,
    openOrSyncLiveSession,
  ]);

  const liveSourceA: WorkbenchPlayableSource | null = useMemo(() => {
    void clockRevision;
    if (!session) return null;
    if (sessionPrimarySide === "A") {
      return createPlayableSourceFromSummary(
        session.baseline.summary,
        session.baseline.bundle,
        makeClockResolver(session.baseline.identity.runId),
      );
    }
    return null;
  }, [session, sessionPrimarySide, makeClockResolver, clockRevision]);

  const liveSourceB: WorkbenchPlayableSource | null = useMemo(() => {
    void clockRevision;
    if (!session) return null;
    if (sessionPrimarySide === "B") {
      return createPlayableSourceFromSummary(
        session.baseline.summary,
        session.baseline.bundle,
        makeClockResolver(session.baseline.identity.runId),
      );
    }
    if (session.candidate) {
      return createPlayableSourceFromSummary(
        session.candidate.summary,
        session.candidate.bundle,
        makeClockResolver(session.candidate.identity.runId),
      );
    }
    return null;
  }, [session, sessionPrimarySide, makeClockResolver, clockRevision]);

  return { liveSourceA, liveSourceB, liveError };
}
