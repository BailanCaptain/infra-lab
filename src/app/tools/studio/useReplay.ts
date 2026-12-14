import { useEffect, useMemo, useRef, useState } from "react";
import {
  buildSimulationRequest,
  type RunProgress,
  type SimulationRequestParams,
  type WorkerInput,
  type WorkerReply,
} from "./browserExperiment";

type ReplayState = { source: WorkerInput; reply?: WorkerReply; progress?: RunProgress };

export function simulationRequestDependencies(params: SimulationRequestParams) {
  return [
    params.m,
    params.s,
    params.input,
    params.output,
    params.concurrency,
    params.isolated,
    params.simQps,
    params.simReserve,
    params.requests,
    params.arrival,
    params.trace,
    params.jobs,
    params.transfer?.payloadGiBps,
    params.transfer?.overheadMs,
    params.transfer?.transferProfile,
    params.execution,
    params.sweep,
    params.kvSweep,
    params.conditional,
    params.pool,
  ] as const;
}

export function useSimulationRequest(params: SimulationRequestParams) {
  const {
    m,
    s,
    input,
    output,
    concurrency,
    isolated,
    simQps,
    simReserve,
    requests,
    arrival,
    trace,
    jobs,
    transfer,
    execution,
    sweep,
    kvSweep,
    conditional,
    pool,
  } = params;
  const payloadGiBps = transfer?.payloadGiBps;
  const overheadMs = transfer?.overheadMs;
  const transferProfile = transfer?.transferProfile;
  return useMemo(() => {
    const cleanTransfer =
      payloadGiBps === undefined && overheadMs === undefined && transferProfile === undefined
        ? undefined
        : {
            ...(payloadGiBps !== undefined ? { payloadGiBps } : {}),
            ...(overheadMs !== undefined ? { overheadMs } : {}),
            ...(transferProfile !== undefined ? { transferProfile } : {}),
          };
    return buildSimulationRequest({
      m,
      s,
      input,
      output,
      concurrency,
      isolated,
      simQps,
      simReserve,
      requests,
      arrival,
      trace,
      jobs,
      transfer: cleanTransfer,
      execution,
      sweep,
      kvSweep,
      conditional,
      pool,
    });
  }, [
    m,
    s,
    input,
    output,
    concurrency,
    isolated,
    simQps,
    simReserve,
    requests,
    arrival,
    trace,
    jobs,
    payloadGiBps,
    overheadMs,
    transferProfile,
    execution,
    sweep,
    kvSweep,
    conditional,
    pool,
  ]);
}

export function createReplayController(
  onChange: () => void,
  makeWorker: () => Worker = () =>
    new Worker(new URL("./experiment.worker.ts", import.meta.url), { type: "module" }),
) {
  let task: { worker: Worker; source: WorkerInput } | null = null;
  let state: ReplayState | undefined;
  const update = (next: ReplayState | undefined) => {
    state = next;
    onChange();
  };
  function cancelFor(previous: WorkerInput) {
    if (task?.source === previous) {
      task.worker.terminate();
      task = null;
      if (state?.source === previous && !state.reply) state = undefined;
    }
  }
  function sync(input: WorkerInput) {
    if (task && task.source !== input) {
      const cancelled = task.source;
      task.worker.terminate();
      task = null;
      if (state?.source === cancelled && !state.reply) state = undefined;
    }
  }
  function stop() {
    task?.worker.terminate();
    task = null;
    update(undefined);
  }
  function start(input: WorkerInput) {
    task?.worker.terminate();
    task = null;
    update({ source: input });
    try {
      const worker = makeWorker();
      task = { worker, source: input };
      function finish(reply: WorkerReply) {
        if (task?.worker !== worker) return;
        worker.terminate();
        task = null;
        update({ source: input, reply });
      }
      worker.onmessage = ({ data }: MessageEvent<WorkerReply | { progress: RunProgress }>) => {
        if (task?.worker !== worker) return;
        if ("progress" in data) update({ source: input, progress: data.progress });
        else finish(data);
      };
      worker.onerror = (e) => finish({ error: e.message || "回放线程未能启动，请刷新后重试。" });
      worker.onmessageerror = () => finish({ error: "回放结果读取失败。" });
      worker.postMessage(input);
    } catch (e) {
      task?.worker.terminate();
      task = null;
      update({
        source: input,
        reply: { error: e instanceof Error ? e.message : "当前浏览器无法启动回放线程。" },
      });
    }
  }
  function view(input: WorkerInput) {
    const active = state?.source === input ? state : undefined;
    const data = active?.reply;
    const inFlight = task?.source === input && !data;
    return {
      progress: inFlight ? active?.progress : undefined,
      scan: data && "result" in data && "levels" in data.result ? data.result : null,
      candidates: data && "result" in data && "rows" in data.result ? data.result : null,
      running: inFlight,
      output: data && "result" in data && "mode" in data.result ? data.result : null,
      sizing: data && "result" in data && "result" in data.result ? data.result : null,
      error: data && "error" in data ? data.error : null,
    };
  }
  return { start, stop, sync, cancelFor, view };
}

export function useReplay(input: WorkerInput) {
  const [, bump] = useState(0);
  const controllerRef = useRef<ReturnType<typeof createReplayController> | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = createReplayController(() => bump((n) => n + 1));
  }
  const controller = controllerRef.current;
  // Abort on every change to the immutable run settings. A late message
  // must never be attributed to a new hardware or model selection.
  useEffect(() => {
    return () => controller.cancelFor(input);
  }, [controller, input]);
  const snapshot = controller.view(input);
  return {
    start: () => controller.start(input),
    stop: () => controller.stop(),
    ...snapshot,
  };
}
