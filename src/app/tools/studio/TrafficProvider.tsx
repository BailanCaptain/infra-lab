import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import type { RequestTrace } from "../../../sim/pareto/a3/requestTrace";
import { createStudioWorkerLease, type StudioWorkerLease } from "./studioWorkerClient";

type Status = { source?: RequestTrace; error?: string; loading?: boolean };
const Traffic = createContext<(Status & { read: (file?: File) => void }) | null>(null);

/** Session-only request metadata. This is deliberately outside plan and
 * route state, so switching between a trial and the detailed replay keeps
 * identical inputs without writing them to a URL, file or storage. */
export function TrafficProvider({
  children,
  initialSource,
}: {
  children?: ReactNode;
  initialSource?: RequestTrace | undefined;
}) {
  const [status, set] = useState<Status>(() => (initialSource ? { source: initialSource } : {}));
  const leaseRef = useRef<StudioWorkerLease | null>(null);
  useEffect(
    () => () => {
      leaseRef.current?.dispose();
      leaseRef.current = null;
    },
    [],
  );
  function read(file?: File) {
    leaseRef.current?.cancelActive();
    if (!file) {
      set({});
      return;
    }
    set({ loading: true });
    if (!leaseRef.current) leaseRef.current = createStudioWorkerLease();
    const lease = leaseRef.current;
    lease.dispatch("traffic", file, {
      errorFallback: "轨迹读取线程不可用，请重新导入。",
      messageErrorFallback: "轨迹读取线程不可用，请重新导入。",
      startupFallback: "无法在当前浏览器读取轨迹文件。",
      onResult: (outcome) => {
        set(outcome.ok ? { source: outcome.result } : { error: outcome.error });
      },
    });
  }
  return <Traffic.Provider value={{ ...status, read }}>{children}</Traffic.Provider>;
}
export function useTraffic() {
  const context = useContext(Traffic);
  if (!context) throw Error("缺少工作台请求轨迹上下文");
  return context;
}
