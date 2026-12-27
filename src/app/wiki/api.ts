import {
  type BackendAvailability,
  beginBackendRequestEpoch,
  getBackendAvailability,
  reportBackendFailureForEpoch,
  reportBackendOnlineForEpoch,
  SERVICE_DOWN,
  StaticBackendOfflineError,
} from "./backend-availability";

export {
  type BackendAvailability,
  beginBackendRequestEpoch,
  commitBackendVerdictForSeq,
  getBackendAvailability,
  isStaticOfflineError,
  reportBackendFailureForEpoch,
  reportBackendOnlineForEpoch,
  SERVICE_DOWN,
  SERVICE_DOWN_CHAT_HINT,
  STATIC_OFFLINE_HINT,
  StaticBackendOfflineError,
  setBackendAvailability,
  subscribeBackendAvailability,
} from "./backend-availability";

export interface InflightBackendRequest<T> {
  promise: Promise<T>;
  startSeq: number;
}

const TOP_LEVEL_PROBE_PATHS = new Set(["pages", "reviews", "drops", "status", "health"]);

export async function wikiRequest<T>(
  path: string,
  body?: unknown,
  revision?: string,
  explicitStartSeq?: number,
): Promise<T> {
  const reqEpoch = explicitStartSeq ?? beginBackendRequestEpoch();
  let response: Response;
  try {
    response = await fetch(
      `/api/wiki/${path}`,
      body === undefined
        ? { headers: revision ? { "If-None-Match": `"${revision}"` } : {} }
        : {
            method: "POST",
            headers: { "content-type": "application/json", "x-wiki-review": "1" },
            body: JSON.stringify(body),
          },
    );
  } catch (error) {
    if ((error as Error).name === "AbortError") throw error;
    reportBackendFailureForEpoch(reqEpoch, "service-down");
    throw new Error(SERVICE_DOWN);
  }
  if (revision && response.status === 304) {
    reportBackendOnlineForEpoch(reqEpoch);
    return null as T;
  }

  const contentType = (response.headers?.get?.("content-type") ?? "").toLowerCase();
  const proxyOffline = response.headers?.get?.("x-wiki-backend-offline") === "1";
  if (proxyOffline) {
    reportBackendFailureForEpoch(reqEpoch, "service-down");
    throw new Error(SERVICE_DOWN);
  }

  const isProbePath = body === undefined && TOP_LEVEL_PROBE_PATHS.has(path);
  const isGatewayDown =
    (response.status === 502 || response.status === 503 || response.status === 504) &&
    !contentType.includes("application/json");
  if (isGatewayDown) {
    reportBackendFailureForEpoch(reqEpoch, "service-down");
    throw new Error(SERVICE_DOWN);
  }

  const isStaticHtmlFallback =
    response.ok && contentType.length > 0 && !contentType.includes("application/json");
  const isStaticMissingRoute =
    isProbePath && response.status === 404 && !contentType.includes("application/json");

  if (isStaticHtmlFallback || isStaticMissingRoute) {
    reportBackendFailureForEpoch(reqEpoch, "offline");
    throw new StaticBackendOfflineError(undefined, reqEpoch);
  }

  let data: {
    error?: string;
    canNewAttempt?: boolean;
    budgetUsd?: number;
    rejectedReviewId?: string;
  };
  try {
    data = await response.json();
  } catch {
    if (response.status === 502 || response.status === 503 || response.status === 504) {
      reportBackendFailureForEpoch(reqEpoch, "service-down");
      throw new Error(SERVICE_DOWN);
    }
    if (response.ok || (isProbePath && response.status === 404)) {
      reportBackendFailureForEpoch(reqEpoch, "offline");
      throw new StaticBackendOfflineError(undefined, reqEpoch);
    }
    throw new Error(response.ok ? "问答服务返回了无法解析的内容" : SERVICE_DOWN);
  }
  if (!response.ok) {
    if (isProbePath && response.status === 404 && !data.error) {
      reportBackendFailureForEpoch(reqEpoch, "offline");
      throw new StaticBackendOfflineError(undefined, reqEpoch);
    }
    if ((response.status === 502 || response.status === 504) && !data.error) {
      reportBackendFailureForEpoch(reqEpoch, "service-down");
    }
    const err = new Error(data.error ?? `服务返回 ${response.status}`) as Error & {
      canNewAttempt?: boolean;
      budgetUsd?: number;
      rejectedReviewId?: string;
    };
    if (typeof data.canNewAttempt === "boolean") err.canNewAttempt = data.canNewAttempt;
    if (typeof data.budgetUsd === "number") err.budgetUsd = data.budgetUsd;
    if (typeof data.rejectedReviewId === "string") err.rejectedReviewId = data.rejectedReviewId;
    throw err;
  }
  reportBackendOnlineForEpoch(reqEpoch);
  return data as T;
}

interface SharedHealthProbe {
  promise: Promise<BackendAvailability>;
  abortController: AbortController;
  unabortableCount: number;
  subscribers: Set<AbortSignal>;
  cancelledAll: boolean;
}

let activeHealthProbe: SharedHealthProbe | null = null;
const DEFAULT_HEALTH_PROBE_TIMEOUT_MS = 4000;

/**
 * 主动探测本地问答服务 `/api/wiki/health`：合并并发点击、附带超时保护，收到 `200 { ok: true }` 立即切回 `"online"`。
 * 单个订阅者的 `AbortSignal` 取消仅退订该调用方；仅当所有订阅者均取消且无无信号调用方时才同步终止底层请求并释放复用槽位（兼容 React StrictMode 双挂载）。
 */
export function probeBackendHealth(
  fetchImpl: typeof fetch = fetch,
  timeoutMs = DEFAULT_HEALTH_PROBE_TIMEOUT_MS,
  signal?: AbortSignal,
): Promise<BackendAvailability> {
  if (signal?.aborted) return Promise.resolve(getBackendAvailability());

  if (!activeHealthProbe || activeHealthProbe.cancelledAll) {
    const probeEpoch = beginBackendRequestEpoch();
    const abortController = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutSentinel = Symbol("probe-timeout");
    const timeoutPromise = new Promise<typeof timeoutSentinel>((resolve) => {
      timer = setTimeout(
        () => {
          abortController.abort();
          resolve(timeoutSentinel);
        },
        Math.max(1, timeoutMs),
      );
    });

    const probeRecord: SharedHealthProbe = {
      promise: Promise.resolve("unknown"),
      abortController,
      unabortableCount: 0,
      subscribers: new Set(),
      cancelledAll: false,
    };
    activeHealthProbe = probeRecord;

    probeRecord.promise = (async (): Promise<BackendAvailability> => {
      try {
        const raced = await Promise.race([
          fetchImpl("/api/wiki/health", { cache: "no-store", signal: abortController.signal }),
          timeoutPromise,
        ]);
        if (probeRecord.cancelledAll) return getBackendAvailability();
        if (raced === timeoutSentinel) {
          reportBackendFailureForEpoch(probeEpoch, "service-down");
          return "service-down";
        }
        const response = raced;
        const contentType = (response.headers?.get?.("content-type") ?? "").toLowerCase();
        const proxyOffline = response.headers?.get?.("x-wiki-backend-offline") === "1";
        if (proxyOffline) {
          reportBackendFailureForEpoch(probeEpoch, "service-down");
          return "service-down";
        }
        if (
          (response.ok && contentType.length > 0 && !contentType.includes("application/json")) ||
          (response.status === 404 && !contentType.includes("application/json"))
        ) {
          reportBackendFailureForEpoch(probeEpoch, "offline");
          return "offline";
        }

        const jsonRaced = await Promise.race([response.json() as Promise<unknown>, timeoutPromise]);
        if (probeRecord.cancelledAll) return getBackendAvailability();
        if (jsonRaced === timeoutSentinel) {
          reportBackendFailureForEpoch(probeEpoch, "service-down");
          return "service-down";
        }
        const data = jsonRaced;

        if (
          response.ok &&
          typeof data === "object" &&
          data !== null &&
          (data as { ok?: unknown }).ok === true
        ) {
          reportBackendOnlineForEpoch(probeEpoch);
          return "online";
        }
        if (response.status === 404 && !(data as { error?: unknown })?.error) {
          reportBackendFailureForEpoch(probeEpoch, "offline");
          return "offline";
        }
        reportBackendFailureForEpoch(probeEpoch, "service-down");
        return "service-down";
      } catch {
        if (probeRecord.cancelledAll) return getBackendAvailability();
        reportBackendFailureForEpoch(probeEpoch, "service-down");
        return "service-down";
      } finally {
        if (timer !== undefined) clearTimeout(timer);
        if (activeHealthProbe === probeRecord) {
          activeHealthProbe = null;
        }
      }
    })();
  }

  const shared = activeHealthProbe;
  if (!signal) {
    shared.unabortableCount += 1;
    return shared.promise;
  }

  shared.subscribers.add(signal);
  return new Promise<BackendAvailability>((resolve) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      shared.subscribers.delete(signal);
      if (shared.unabortableCount === 0 && shared.subscribers.size === 0 && !shared.cancelledAll) {
        shared.cancelledAll = true;
        if (activeHealthProbe === shared) {
          activeHealthProbe = null;
        }
        shared.abortController.abort();
      }
      resolve(getBackendAvailability());
    };
    signal.addEventListener("abort", onAbort, { once: true });
    void shared.promise.then((verdict) => {
      signal.removeEventListener("abort", onAbort);
      shared.subscribers.delete(signal);
      if (!settled) {
        settled = true;
        resolve(verdict);
      }
    });
  });
}

const pendingSnapshots = new Map<string, InflightBackendRequest<unknown>>();

export function requestReaderSnapshotWithEpoch(revision: string): InflightBackendRequest<unknown> {
  let pending = pendingSnapshots.get(revision);
  if (!pending) {
    const startSeq = beginBackendRequestEpoch();
    const promise = wikiRequest("pages", undefined, revision, startSeq).finally(() => {
      if (pendingSnapshots.get(revision)?.promise === promise) {
        pendingSnapshots.delete(revision);
      }
    });
    pending = { promise, startSeq };
    pendingSnapshots.set(revision, pending);
  }
  return pending;
}

export function requestReaderSnapshot(revision: string): Promise<unknown> {
  return requestReaderSnapshotWithEpoch(revision).promise;
}
