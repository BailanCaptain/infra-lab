import { useLayoutEffect, useRef, useState } from "react";
import type { DeployPlanReport } from "../../../sim/modelspec/deployCalculator";
import { checkedStartupPool } from "../../../sim/modelspec/startupCapacity";
import { parseAscendStartupLog } from "../../../sim/modelspec/startupLogParser";

type Pool = ReturnType<typeof checkedStartupPool>;
type Phase =
  | { kind: "loading" }
  | { kind: "draft" }
  | { kind: "error"; message: string }
  | { kind: "ready"; pool: Pool; settings: boolean };
const limit = 8 * 1024 * 1024;
const sizeNote = "请截取同一次启动的日志，不超过 8 MiB。";

export function useStartupSource(plan: DeployPlanReport | undefined) {
  const [state, update] = useState<{ plan: DeployPlanReport; phase: Phase }>();
  const [accepted, allow] = useState<DeployPlanReport>();
  const current = state?.plan === plan ? state?.phase : undefined;
  const tight = plan?.fourQuestions.q2Capacity.oomStatus === "tight_budget_oom_risk";
  const conditional = tight && accepted === plan;
  // As soon as a plan changes, a pending read, an edited draft and prior
  // consent all become invalid. None of these belong in the saved plan.
  if (state && state.plan !== plan) update(undefined);
  if (accepted && accepted !== plan) allow(undefined);
  function clear() {
    update(undefined);
  }
  function draft() {
    if (plan && current?.kind !== "draft") update({ plan, phase: { kind: "draft" } });
  }
  async function read(source: File | string) {
    if (!plan) return;
    const request = { plan, phase: { kind: "loading" as const } };
    update(request);
    let phase: Phase;
    try {
      if (typeof source !== "string" && source.size > limit) throw Error(sizeNote);
      const text = typeof source === "string" ? source : await source.text();
      if (text.length > limit || new Blob([text]).size > limit) throw Error(sizeNote);
      const log = parseAscendStartupLog(text);
      phase = { kind: "ready", pool: checkedStartupPool(log, plan), settings: !!log.launchSettings?.length };
    } catch (e) {
      phase = { kind: "error", message: e instanceof Error ? e.message : "无法读取启动记录" };
    }
    update((previous) => (previous === request ? { plan, phase } : previous));
  }
  const pool = current?.kind === "ready" ? current.pool : undefined;
  const error =
    current?.kind === "error"
      ? current.message
      : current?.kind === "draft"
        ? "请核对或清空已粘贴的启动日志。"
        : current?.kind === "loading"
          ? "正在核对启动记录…"
          : tight && !conditional
            ? "容量下界不足。请先调整方案，或选择假设启动成功再回放。"
            : undefined;
  return { plan, current, pool, clear, draft, read, error, tight, conditional, allow };
}

export function StartupSource({ source }: { source: ReturnType<typeof useStartupSource> }) {
  const box = useRef<HTMLTextAreaElement>(null);
  const { plan, current, pool, clear, draft, read, tight, conditional, allow } = source;
  useLayoutEffect(() => {
    if (plan && box.current) box.current.value = "";
  }, [plan]);
  if (!plan) return null;
  function reset() {
    if (box.current) box.current.value = "";
    clear();
  }
  const dp = plan.inputSummary.dpSize;
  const count = pool && (pool.low === pool.high ? String(pool.low) : pool.low + "–" + pool.high);
  const label = pool?.perDp
    ? pool.perDp.map((n, i) => "DP" + i + " " + n + " 块").join(" · ")
    : pool
      ? (pool.observedDp === undefined ? "单 DP" : "DP" + pool.observedDp) + " " + count + " 块"
      : current?.kind === "draft"
        ? "待核对"
        : current?.kind === "loading"
          ? "核对中"
          : current?.kind === "error"
            ? "未采用"
            : "按方案估算";
  return (
    <>
      <details className="pf-startup">
        <summary>
          KV 容量对照 <span>{label}</span>
        </summary>
        {pool ? (
          <>
            <p>
              仅副本对照使用日志容量。主预测、算子明细与请求时序仍按方案估算。
              {current?.kind === "ready" && !current.settings && "未读到启动参数。"}
              请确认模型、权重、引擎版本与缓存布局相同。
            </p>
            {dp > 1 && !pool.perDp && <p>缺少逐 DP 的精确容量，按同一容量区间模拟全部 {dp} 个 DP。</p>}
            <button type="button" className="st-text" onClick={reset}>
              移除日志容量
            </button>
          </>
        ) : (
          <>
            <p>
              可选。粘贴单次启动的 KV cache size 或 Maximum concurrency，保留 DP
              编号与启动参数。仅在本机核对，不写入方案。
            </p>
            <textarea
              ref={box}
              aria-label="用于容量对照的启动日志"
              rows={3}
              spellCheck={false}
              placeholder="Maximum concurrency for … tokens per request: …x"
              onChange={(e) => (e.target.value ? draft() : clear())}
            />
            <div>
              <button
                type="button"
                className="st-text"
                disabled={current?.kind !== "draft"}
                onClick={() => {
                  const raw = box.current?.value ?? "";
                  reset();
                  void read(raw);
                }}
              >
                核对容量
              </button>
              <label>
                读取日志文件
                <input
                  type="file"
                  aria-label="读取日志文件"
                  accept=".log,.txt,text/plain"
                  onChange={(e) => {
                    const file = e.currentTarget.files?.[0];
                    e.currentTarget.value = "";
                    if (file) {
                      reset();
                      void read(file);
                    }
                  }}
                />
              </label>
              {current && (
                <button className="st-text" type="button" onClick={reset}>
                  恢复估算
                </button>
              )}
            </div>
          </>
        )}
      </details>
      {tight && (
        <label className="pf-conditional">
          <input
            type="checkbox"
            checked={conditional}
            onChange={(e) => allow(e.target.checked ? plan : undefined)}
          />
          假设启动成功，仅回放能容纳满长请求的容量
        </label>
      )}
    </>
  );
}
