import "../../../../design/workbench-v2-controls.css";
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
        title={`负载 · ${name} (${point} · SLO)`}
        onClick={() => edit(draft ? null : load)}
      >
        {live ? (
          `发压 · ${load.kind === "closed" ? "闭环并发" : "开环"} ${point}`
        ) : (
          <>
            <span className="wb2-long">
              负载 · {name} ({point} · SLO)
            </span>
            <span className="wb2-short">负载 {point}·SLO</span>
          </>
        )}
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
            const parseOptLimit = (key: string): number | null => {
              const raw = String(data.get(key) ?? "").trim();
              if (!raw) return null;
              const n = Number(raw);
              return Number.isFinite(n) && n > 0 ? n : null;
            };
            onLoad({
              ...draft,
              [draft.kind === "closed" ? "concurrency" : "qps"]: Number(data.get("x")),
              slo: {
                ...draft.slo,
                ttftMs: parseOptLimit("ttft"),
                tpotMs: parseOptLimit("tpot"),
              },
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
                max={128}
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
            TTFT ≤ (ms，留空不限)
            <input
              name="ttft"
              type="number"
              min={1}
              max={600000}
              placeholder="不限"
              defaultValue={draft.slo.ttftMs ?? ""}
            />
          </label>
          <label>
            TPOT ≤ (ms/tok，留空不限)
            <input
              name="tpot"
              type="number"
              min={1}
              step="any"
              max={60000}
              placeholder="不限"
              defaultValue={draft.slo.tpotMs ?? ""}
            />
          </label>
          <button type="submit">应用负载与 SLO</button>
        </form>
      )}
    </>
  );
}
