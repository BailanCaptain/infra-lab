import type { RunProgress } from "./browserExperiment";
import type {
  StudioTaskKind,
  StudioTaskPayloadMap,
  StudioTaskResultMap,
  StudioWorkerRequest,
  StudioWorkerResponse,
} from "./studioWorkerProtocol";

export const DEFAULT_IDLE_WORKER_TTL_MS = 60_000;
export const LOW_MEMORY_IDLE_WORKER_TTL_MS = 15_000;

export function resolveIdleWorkerTtlMs(): number {
  const mem =
    typeof navigator !== "undefined" ? (navigator as { deviceMemory?: number }).deviceMemory : undefined;
  return typeof mem === "number" && mem <= 4 ? LOW_MEMORY_IDLE_WORKER_TTL_MS : DEFAULT_IDLE_WORKER_TTL_MS;
}

export function defaultStudioWorkerFactory(): Worker {
  return new Worker(new URL("./studio.worker.ts", import.meta.url), {
    type: "module",
    name: "infra-studio-worker",
  });
}

export type StudioTaskOutcome<K extends StudioTaskKind> =
  | { readonly ok: true; readonly result: StudioTaskResultMap[K] }
  | { readonly ok: false; readonly error: string };

export interface StudioDispatchCallbacks<K extends StudioTaskKind> {
  readonly onResult: (outcome: StudioTaskOutcome<K>) => void;
  readonly onProgress?: (progress: RunProgress) => void;
  readonly onCancel?: () => void;
  readonly errorFallback?: string;
  readonly messageErrorFallback?: string;
  readonly startupFallback?: string;
}

export interface StudioWorkerLeaseOptions {
  readonly workerFactory?: () => Worker;
  readonly idleTtlMs?: number;
}

export interface StudioWorkerLease {
  dispatch<K extends StudioTaskKind>(
    kind: K,
    payload: StudioTaskPayloadMap[K],
    callbacks: StudioDispatchCallbacks<K>,
  ): { readonly reqId: number; readonly cancel: () => void };
  run<K extends StudioTaskKind>(
    kind: K,
    payload: StudioTaskPayloadMap[K],
    options?: {
      readonly onProgress?: (progress: RunProgress) => void;
      readonly errorFallback?: string;
      readonly messageErrorFallback?: string;
      readonly startupFallback?: string;
    },
  ): {
    readonly reqId: number;
    readonly promise: Promise<StudioTaskResultMap[K]>;
    readonly cancel: () => void;
  };
  isInFlight(): boolean;
  hasWarmWorker(): boolean;
  cancelActive(): void;
  dispose(): void;
}

interface ActiveTask {
  readonly id: number;
  readonly kind: StudioTaskKind;
  readonly onResult: (
    outcome: { readonly ok: true; readonly result: unknown } | { readonly ok: false; readonly error: string },
  ) => void;
  readonly onProgress?: (progress: RunProgress) => void;
  readonly onCancel?: () => void;
  readonly errorFallback: string;
  readonly messageErrorFallback: string;
}

function defaultRuntimeError(kind: StudioTaskKind): string {
  switch (kind) {
    case "search":
      return "搜索引擎载入失败，请刷新重试。";
    case "experiment":
      return "回放线程未能启动，请刷新后重试。";
    case "measurement":
      return "压测文件读取失败。请核对文件和浏览器支持。";
    case "traffic":
      return "轨迹读取线程不可用，请重新导入。";
  }
}

function defaultMessageError(kind: StudioTaskKind): string {
  switch (kind) {
    case "search":
      return "搜索引擎载入失败，请刷新重试。";
    case "experiment":
      return "回放结果读取失败。";
    case "measurement":
      return "压测文件读取失败。请核对文件和浏览器支持。";
    case "traffic":
      return "轨迹读取线程不可用，请重新导入。";
  }
}

function defaultStartupError(kind: StudioTaskKind): string {
  switch (kind) {
    case "search":
      return "浏览器未能启动搜索。";
    case "experiment":
      return "当前浏览器无法启动回放线程。";
    case "measurement":
      return "浏览器未能启动本地解析线程。";
    case "traffic":
      return "无法在当前浏览器读取轨迹文件。";
  }
}

export function createStudioWorkerLease(options?: StudioWorkerLeaseOptions): StudioWorkerLease {
  const workerFactory = options?.workerFactory ?? defaultStudioWorkerFactory;
  const idleTtlMs = options?.idleTtlMs ?? resolveIdleWorkerTtlMs();

  let worker: Worker | null = null;
  let active: ActiveTask | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let nextReqId = 1;

  function clearIdleTimer() {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  }

  function terminateWorker() {
    clearIdleTimer();
    const w = worker;
    worker = null;
    if (w) {
      w.onmessage = null;
      w.onerror = null;
      w.onmessageerror = null;
      w.terminate();
    }
  }

  function scheduleIdleRecycle() {
    clearIdleTimer();
    if (!worker || active || idleTtlMs <= 0 || !Number.isFinite(idleTtlMs)) return;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (!active) terminateWorker();
    }, idleTtlMs);
    if (typeof idleTimer === "object" && "unref" in idleTimer && typeof idleTimer.unref === "function") {
      idleTimer.unref();
    }
  }

  function attachHandlers(w: Worker) {
    w.onmessage = (event: MessageEvent<StudioWorkerResponse>) => {
      if (worker !== w) return;
      const msg = event.data;
      const current = active;
      if (!current || !msg || msg.id !== current.id || msg.kind !== current.kind) return;
      if (msg.type === "progress") {
        current.onProgress?.(msg.progress);
        return;
      }
      active = null;
      scheduleIdleRecycle();
      if (msg.ok) {
        current.onResult({ ok: true, result: msg.result });
      } else {
        current.onResult({ ok: false, error: msg.error });
      }
    };

    w.onerror = (event: ErrorEvent) => {
      if (worker !== w) return;
      const current = active;
      active = null;
      terminateWorker();
      if (current) {
        const message =
          current.kind === "experiment" && event?.message ? event.message : current.errorFallback;
        current.onResult({ ok: false, error: message });
      }
    };

    w.onmessageerror = () => {
      if (worker !== w) return;
      const current = active;
      active = null;
      terminateWorker();
      if (current) {
        current.onResult({ ok: false, error: current.messageErrorFallback });
      }
    };
  }

  function cancelActive() {
    const prev = active;
    if (!prev) return;
    active = null;
    terminateWorker();
    prev.onCancel?.();
  }

  function dispose() {
    const prev = active;
    active = null;
    terminateWorker();
    prev?.onCancel?.();
  }

  function dispatch<K extends StudioTaskKind>(
    kind: K,
    payload: StudioTaskPayloadMap[K],
    callbacks: StudioDispatchCallbacks<K>,
  ) {
    // Hard-stop any currently running task on this lease so CPU-heavy work stops immediately.
    if (active) {
      const prev = active;
      active = null;
      terminateWorker();
      prev.onCancel?.();
    }
    clearIdleTimer();

    const reqId = nextReqId++;
    const task: ActiveTask = {
      id: reqId,
      kind,
      onResult: callbacks.onResult as ActiveTask["onResult"],
      ...(callbacks.onProgress ? { onProgress: callbacks.onProgress } : {}),
      ...(callbacks.onCancel ? { onCancel: callbacks.onCancel } : {}),
      errorFallback: callbacks.errorFallback ?? defaultRuntimeError(kind),
      messageErrorFallback: callbacks.messageErrorFallback ?? defaultMessageError(kind),
    };
    active = task;

    try {
      if (!worker) {
        worker = workerFactory();
        attachHandlers(worker);
      }
      const req = { id: reqId, kind, payload } as StudioWorkerRequest;
      worker.postMessage(req);
    } catch (err) {
      if (active === task) active = null;
      terminateWorker();
      callbacks.onResult({
        ok: false,
        error: err instanceof Error ? err.message : (callbacks.startupFallback ?? defaultStartupError(kind)),
      });
    }

    return {
      reqId,
      cancel: () => {
        if (active?.id === reqId) {
          cancelActive();
        }
      },
    };
  }

  function run<K extends StudioTaskKind>(
    kind: K,
    payload: StudioTaskPayloadMap[K],
    runOptions?: {
      readonly onProgress?: (progress: RunProgress) => void;
      readonly errorFallback?: string;
      readonly messageErrorFallback?: string;
      readonly startupFallback?: string;
    },
  ) {
    let settleReject: ((reason?: unknown) => void) | null = null;
    let settled = false;
    let cancelHandle: (() => void) | null = null;
    let reqId = 0;

    const promise = new Promise<StudioTaskResultMap[K]>((resolve, reject) => {
      settleReject = reject;
      const handle = dispatch(kind, payload, {
        ...(runOptions?.onProgress ? { onProgress: runOptions.onProgress } : {}),
        ...(runOptions?.errorFallback !== undefined ? { errorFallback: runOptions.errorFallback } : {}),
        ...(runOptions?.messageErrorFallback !== undefined
          ? { messageErrorFallback: runOptions.messageErrorFallback }
          : {}),
        ...(runOptions?.startupFallback !== undefined ? { startupFallback: runOptions.startupFallback } : {}),
        onCancel: () => {
          if (settled) return;
          settled = true;
          settleReject?.(new DOMException("任务已取消", "AbortError"));
        },
        onResult: (outcome) => {
          if (settled) return;
          settled = true;
          if (outcome.ok) resolve(outcome.result);
          else reject(new Error(outcome.error));
        },
      });
      reqId = handle.reqId;
      cancelHandle = handle.cancel;
    });

    return {
      reqId,
      promise,
      cancel: () => {
        if (settled) return;
        settled = true;
        cancelHandle?.();
        settleReject?.(new DOMException("任务已取消", "AbortError"));
      },
    };
  }

  return {
    dispatch,
    run,
    isInFlight: () => active !== null,
    hasWarmWorker: () => worker !== null,
    cancelActive,
    dispose,
  };
}
