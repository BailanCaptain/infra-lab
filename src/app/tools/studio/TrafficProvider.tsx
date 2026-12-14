import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import type { RequestTrace } from "../../../sim/pareto/a3/requestTrace";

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
  const active = useRef<Worker | null>(null);
  useEffect(() => () => active.current?.terminate(), []);
  function read(file?: File) {
    active.current?.terminate();
    active.current = null;
    if (!file) {
      set({});
      return;
    }
    set({ loading: true });
    try {
      const worker = new Worker(new URL("./traffic.worker.ts", import.meta.url), { type: "module" });
      active.current = worker;
      function finish(next: Status) {
        if (active.current !== worker) return;
        worker.terminate();
        active.current = null;
        set(next);
      }
      worker.onmessage = ({ data }: MessageEvent<Status>) => finish(data);
      worker.onerror = worker.onmessageerror = () => finish({ error: "轨迹读取线程不可用，请重新导入。" });
      worker.postMessage(file);
    } catch {
      active.current?.terminate();
      active.current = null;
      set({ error: "无法在当前浏览器读取轨迹文件。" });
    }
  }
  return <Traffic.Provider value={{ ...status, read }}>{children}</Traffic.Provider>;
}
export function useTraffic() {
  const context = useContext(Traffic);
  if (!context) throw Error("缺少工作台请求轨迹上下文");
  return context;
}
