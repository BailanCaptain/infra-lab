import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { RuntimeLoad } from "@/sim/pareto/a3/workbenchSnapshots";

export interface LoadProps {
  load: RuntimeLoad;
  onLoad: (load: RuntimeLoad) => void;
  custom: boolean;
}
export function LoadControl({ load, onLoad, custom, live = false }: LoadProps & { live?: boolean }) {
  const [draft, edit] = useState<RuntimeLoad | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const name = custom ? "自定义" : "长短混合";
  const point = load.kind === "closed" ? `C=${load.concurrency}` : `${load.qps} QPS`;
  useEffect(() => {
    if (!draft) return;
    const outside = (e: PointerEvent) => {
      if (!form.current?.contains(e.target as Node) && !trigger.current?.contains(e.target as Node))
        edit(null);
    };
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        edit(null);
        trigger.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", close, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", close, true);
    };
  }, [draft]);
  return (
    <>
      <button
        type="button"
        ref={trigger}
        data-testid="wb2-load"
        aria-expanded={!!draft}
        onClick={() => edit(draft ? null : load)}
      >
        {live
          ? `发压 · ${load.kind === "closed" ? "闭环并发" : "开环"} ${point}`
          : `负载 · ${name} (${point} · SLO)`}
        <ChevronDown size={13} />
      </button>
      {draft && (
        <form
          ref={form}
          className="wb2-load-dialog"
          aria-label="负载与 SLO"
          data-live={live}
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            onLoad({
              ...draft,
              [draft.kind === "closed" ? "concurrency" : "qps"]: Number(data.get("x")),
              slo: { ...draft.slo, ttftMs: Number(data.get("ttft")), tpotMs: Number(data.get("tpot")) },
            });
            edit(null);
            trigger.current?.focus();
          }}
        >
          <strong>{name} · 负载与 SLO</strong>
          <label>
            发压模式
            <select
              aria-label="发压模式"
              value={draft.kind}
              onChange={(e) => edit({ ...draft, kind: e.target.value === "closed" ? "closed" : "open" })}
            >
              <option value="closed">闭环并发</option>
              <option value="open">开环 QPS</option>
            </select>
          </label>
          {draft.kind === "closed" ? (
            <label>
              并发 C
              <input
                name="x"
                key="c"
                required
                type="number"
                min={1}
                max={64}
                defaultValue={draft.concurrency}
              />
            </label>
          ) : (
            <label>
              到达率 QPS
              <input
                name="x"
                key="q"
                required
                type="number"
                min={0.1}
                max={100}
                step={0.1}
                defaultValue={draft.qps}
              />
            </label>
          )}
          <label>
            TTFT ≤ (ms)
            <input
              name="ttft"
              type="number"
              required
              min={1}
              max={600000}
              defaultValue={draft.slo.ttftMs ?? 3000}
            />
          </label>
          <label>
            TPOT ≤ (ms/tok)
            <input
              name="tpot"
              type="number"
              required
              min={1}
              step="any"
              max={60000}
              defaultValue={draft.slo.tpotMs ?? 50}
            />
          </label>
          <button type="submit">应用负载与 SLO</button>
        </form>
      )}
    </>
  );
}
