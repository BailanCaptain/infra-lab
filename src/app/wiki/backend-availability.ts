/**
 * Lightweight backend availability state store shared between `AppShell`/`assistant-context.tsx`
 * and `api.ts`, keeping network fetchers out of the initial `index.html` preload on static routes.
 */
export const SERVICE_DOWN = "连不上问答服务。先在项目目录运行 pnpm dev:server，再重试。";
export const SERVICE_DOWN_CHAT_HINT =
  "本地问答服务未启动：请在终端运行 pnpm dev:server（或 pnpm dev:all），再点上方「重新连接」";
export const STATIC_OFFLINE_HINT = "当前为纯静态离线浏览模式：可使用 Ctrl+K 全站检索，或复制下方脱敏诊断摘要";

export type BackendAvailability = "unknown" | "online" | "service-down" | "offline";

export class StaticBackendOfflineError extends Error {
  readonly isStaticOffline = true;
  readonly requestEpoch?: number | undefined;
  constructor(message = STATIC_OFFLINE_HINT, requestEpoch?: number) {
    super(message);
    this.name = "StaticBackendOfflineError";
    this.requestEpoch = requestEpoch;
  }
}

export function isStaticOfflineError(error: unknown): error is StaticBackendOfflineError {
  return (
    error instanceof StaticBackendOfflineError ||
    (typeof error === "object" &&
      error !== null &&
      "isStaticOffline" in error &&
      (error as { isStaticOffline?: unknown }).isStaticOffline === true)
  );
}

let backendAvailability: BackendAvailability = "unknown";
let nextRequestStartSeq = 0;
let newestVerdictStartSeq = 0;
const backendListeners = new Set<() => void>();

export function getBackendAvailability(): BackendAvailability {
  return backendAvailability;
}

export function beginBackendRequestEpoch(): number {
  return ++nextRequestStartSeq;
}

export function commitBackendVerdictForSeq(startSeq: number, verdict: BackendAvailability): void {
  if (startSeq < newestVerdictStartSeq) return;
  newestVerdictStartSeq = startSeq;
  if (backendAvailability === verdict) return;
  backendAvailability = verdict;
  for (const listener of backendListeners) listener();
}

export function setBackendAvailability(next: BackendAvailability): void {
  commitBackendVerdictForSeq(++nextRequestStartSeq, next);
}

export function reportBackendOnlineForEpoch(requestStartEpoch: number): void {
  commitBackendVerdictForSeq(requestStartEpoch, "online");
}

export function reportBackendFailureForEpoch(
  requestStartEpoch: number,
  next: "service-down" | "offline",
): void {
  commitBackendVerdictForSeq(requestStartEpoch, next);
}

export function subscribeBackendAvailability(listener: () => void): () => void {
  backendListeners.add(listener);
  return () => {
    backendListeners.delete(listener);
  };
}
