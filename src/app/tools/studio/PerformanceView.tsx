import { ArrowUpRight, BookOpenText, ChartNoAxesCombined, FileChartColumn, FlaskConical } from "lucide-react";
import { useEffect, useRef } from "react";
import type { Model } from "../../../sim/modelspec/catalog";
import { ensureKernelsLoaded, isKernelsLoaded } from "../../../sim/pareto/a3/kernels";
import { models } from "../../../sim/pareto/a3/planning";
import { CurrentRun } from "./CurrentRun";
import { HistoricalCapacity } from "./HistoricalCapacity";
import { LocalBenchmark } from "./LocalBenchmark";
import { HistoricalScales } from "./MeasuredScale";
import type { AnalysisSection as Section } from "./navigation";
import { PoolSizing } from "./PoolSizing";
import { compactNumber, floorRate, fmt } from "./perfFormat";
import { type Demand, requirements, type Workload } from "./performance";
import { asPool, baseline, type Plan, type Solution } from "./plan";
import { ReferenceExplorer } from "./ReferenceExplorer";
import { ReplayPanel } from "./ReplayPanel";
import { useSimDataHydration } from "./useSimDataHydration";

function Metrics({ values }: { values: [string, string, string][] }) {
  return (
    <div className="st-perf-metrics">
      {values.map(([k, v, unit]) => (
        <div key={k}>
          {k}
          <b>{v}</b>
          <small>{unit}</small>
        </div>
      ))}
    </div>
  );
}

function ReplicaScale({
  result,
  out,
  w,
  change,
}: {
  result: Demand;
  out: Solution;
  w: Workload;
  change: (p: Partial<Plan>) => void;
}) {
  const { nodes, cards } = out.plans[0]!.placement;
  const { slots } = out.layout;
  const current = out.cards / cards;
  const max = Math.floor(w.budget / nodes) * slots;
  const choices = new Set([1, current, Math.max(max, 1)]);
  if (max <= 8) for (let n = 1; n <= Math.max(4, max); n++) choices.add(n);
  else for (let i = 1; i <= 5; i++) choices.add(Math.ceil((max * i) / 6));
  return (
    <div className="pf-steps">
      <div className="pf-step">
        <span>副本</span>
        <span>节点 · 物理卡</span>
        <span>每卡至少需要的输出 tok/s</span>
      </div>
      {[...choices]
        .sort((a, b) => a - b)
        .map((n) => {
          const used = nodes * Math.ceil(n / slots);
          const required = result.rate / (n * cards);
          return (
            <button
              type="button"
              onClick={() => change({ instanceCount: n })}
              key={n}
              className="pf-step"
              disabled={n > 100000 || n === current}
              aria-pressed={n === current}
              aria-label={`试算 ${n} 副本，${used} 节点，${n * cards} 张卡，每卡输出至少 ${floorRate(required)} tok/s`}
            >
              <span>{n}</span>
              <span data-warn={used > w.budget}>
                {used} · {n * cards} {used > w.budget ? "超限" : ""}
              </span>
              <span>
                <i style={{ width: 100 / n + "%" }} />
                {floorRate(required)}
              </span>
            </button>
          );
        })}
      <p>
        点击副本数试算部署。水平条表示吞吐要求，未使用硬件性能假设。每个副本部署在 {nodes} 个节点上
        {slots > 1 ? `，同一节点最多放 ${slots} 个副本` : ""}。
      </p>
    </div>
  );
}

function DemandSection({
  m,
  s,
  w,
  out,
  result,
  change,
  set,
  showScale,
  open,
}: {
  m: Model;
  s: Plan;
  w: Workload;
  out: Solution;
  result: Demand;
  change: (patch: Partial<Plan>) => void;
  set: (w: Workload) => void;
  showScale: boolean;
  open: (v: "replay" | "size" | "evidence") => void;
}) {
  return (
    <section className="pf-panel pf-demand" aria-label="当前方案的服务要求">
      <div className="st-row pf-top">
        <h2>当前方案的吞吐要求</h2>
        <span>
          {out.nodes} 节点 · {out.cards} 张物理卡 · {s.split ? "P/D 分离" : s.instanceCount + " 副本"} ·
          总并发 {w.concurrency}
        </span>
      </div>
      {out.nodes > w.budget && (
        <p className="pf-alert">当前布局超过节点上限 {out.nodes - w.budget} 台。下方速率按当前布局计算。</p>
      )}
      {result.perPool ? (
        <>
          <Metrics
            values={[
              ["每个 Prefill 实例", floorRate(result.perPool.inputRate), "输入 tok/s"],
              ["每个 Decode 实例", floorRate(result.perPool.outputRate), "输出 tok/s"],
              ["跨池净荷", floorRate(result.perPool.transferRateGiB), "GiB/s · 含预留"],
            ]}
          />
          <p>
            跨池每条请求约 {fmt(result.perPool.transferMiB)} MiB，未计协议和额外复制。每项按预留 {w.reserve}%
            计算。
          </p>
          <CurrentRun {...{ m, s, w, out, result, change, open, set }} />
          <PoolSizing
            key={JSON.stringify([
              m.id,
              m.quant?.revision,
              m.source.quantPrecisionMap?.mappedModuleCount,
              s.version,
              s.connector,
              { ...asPool(s), instanceCount: 0 },
              { ...s.decode, instanceCount: 0 },
              w.input,
              w.output,
            ])}
            s={s}
            w={w}
            shape={result.perPool.shape}
            blocked={out.verdict === "blocked" || result.contextBlocked}
            change={change}
          />
        </>
      ) : (
        <>
          <Metrics
            values={[
              ["含预留的达标速率", compactNumber(result.targetQps, 3), "QPS · 预留 " + w.reserve + "%"],
              ["每卡输出下限", floorRate(result.activePerCard), "tok/s · " + out.cards + " 张卡"],
              [
                "满配每卡下限",
                result.packedPerCard === null ? "—" : floorRate(result.packedPerCard),
                result.packedCards ? "tok/s/卡 · " + result.packedCards + " 张卡" : "节点不足",
              ],
            ]}
          />
          <p>
            {w.qps} QPS × {w.output} 输出 token ÷ {100 - w.reserve}% = {floorRate(result.rate)} tok/s。
            {result.packedCards
              ? `按${w.isolated ? "独占节点" : "当前拓扑"}最多启用 ${result.packedCards} 张物理卡。`
              : "节点上限不足以放下一个完整实例。"}
            {result.packedCards !== w.budget * result.nodeCards &&
              `若用满全部 ${w.budget * result.nodeCards} 张卡，每卡至少 ${floorRate(result.requiredPerCard)} tok/s。`}
          </p>
          <CurrentRun {...{ m, s, w, out, result, change, open, set }} />
        </>
      )}
      {showScale && !s.split && <ReplicaScale result={result} out={out} w={w} change={change} />}
    </section>
  );
}
export default function Performance({
  view,
  select,
  m,
  s,
  out,
  w,
  set,
  change,
  openSearch,
  goalRevision,
}: {
  m: Model;
  s: Plan;
  out: Solution;
  w: Workload;
  set: (next: Workload) => void;
  change: (patch: Partial<Plan>) => void;
  openSearch: () => void;
  goalRevision: number;
  view: Section;
  select: (next: Section) => void;
}) {
  const navigation = useRef<HTMLDivElement>(null);
  const corpusHydration = useSimDataHydration(["corpus"]);
  useEffect(() => {
    if (typeof window === "undefined" || isKernelsLoaded()) return;
    const conn = (navigator as { connection?: { saveData?: boolean } }).connection;
    if (conn?.saveData) return;
    const warm = () => {
      void ensureKernelsLoaded().catch(() => {});
    };
    const wnd = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof wnd.requestIdleCallback === "function") {
      const handle = wnd.requestIdleCallback(warm, { timeout: 2000 });
      return () => wnd.cancelIdleCallback?.(handle);
    }
    const timer = window.setTimeout(warm, 300);
    return () => window.clearTimeout(timer);
  }, []);
  const open = (v: Section) => {
    select(v);
    const top = navigation.current;
    if (top && top.getBoundingClientRect().top < 90) top.scrollIntoView({ block: "start" });
  };
  const result = requirements(m, s, w, out);
  const id = baseline(m);
  const ref = id ? models[id] : undefined;
  const historical = !!result?.reference?.rows.length;
  const analysis = result && (
    <DemandSection
      m={m}
      s={s}
      w={w}
      out={out}
      result={result}
      change={change}
      open={open}
      set={set}
      showScale={!historical}
    />
  );
  return (
    <div className="st-content st-perf">
      <div className="pf-navigation" ref={navigation}>
        <button type="button" aria-pressed={view === "load"} onClick={() => open("load")}>
          <ChartNoAxesCombined />
          负载分析
        </button>
        <button
          type="button"
          aria-pressed={view === "replay" || view === "size"}
          onClick={() => open("replay")}
        >
          <FlaskConical />
          算子回放
        </button>
        <button type="button" aria-pressed={view === "evidence"} onClick={() => open("evidence")}>
          <BookOpenText />
          公开实测
        </button>
        <button type="button" aria-pressed={view === "bench"} onClick={() => open("bench")}>
          <FileChartColumn />
          本地压测
        </button>
        <button type="button" className="st-text" onClick={openSearch}>
          搜索部署方案 <ArrowUpRight />
        </button>
      </div>
      {!result ? (
        <p role="alert" className="pf-alert">
          请检查正数、整数长度、节点上限与 0–90% 的吞吐预留。
        </p>
      ) : (
        <>
          {result.contextBlocked && (
            <div className="st-callout">
              {result.pdRequest
                ? `Prefill 至少需要 ${result.pdRequest.prefillLength} tokens（含占位），Decode 至少需要 ${result.length} tokens。当前上限分别为 ${s.maxModelLen} 和 ${s.decode.maxModelLen}。`
                : `请求共 ${result.length.toLocaleString("en-US")} tokens，超过当前最大序列长度 ${result.context}。`}
              {result.length <= m.spec.maxPosition ? (
                <button
                  type="button"
                  className="st-text"
                  onClick={() =>
                    change(
                      s.split
                        ? {
                            maxModelLen: Math.max(
                              s.maxModelLen,
                              result.pdRequest?.prefillLength ?? result.length,
                            ),
                            decode: {
                              ...s.decode,
                              maxModelLen: Math.max(s.decode.maxModelLen, result.length),
                            },
                          }
                        : { maxModelLen: result.length },
                    )
                  }
                >
                  {s.split ? "分别调整两池上限" : `调整到 ${result.length}`}
                </button>
              ) : (
                "超出配置声明的上下文。"
              )}
            </div>
          )}
          {view === "evidence" ? (
            <ReferenceExplorer key={m.id + "/" + goalRevision} {...{ m, s, w, out, result, change, set }} />
          ) : view === "bench" ? null : view === "replay" || view === "size" ? (
            <ReplayPanel
              key={m.id + "/" + goalRevision + "/" + view}
              startSize={view === "size"}
              set={set}
              openEvidence={() => open("evidence")}
              {...{ m, s, w, out, result, change }}
            />
          ) : (
            <>
              {analysis}
              {historical ? (
                <HistoricalCapacity
                  key={[m.id, w.input, w.output, w.concurrency, s.split, s.instanceCount, goalRevision].join(
                    "/",
                  )}
                  m={m}
                  s={s}
                  w={w}
                  set={set}
                  result={result}
                  change={change}
                />
              ) : result.observed.length ? (
                <HistoricalScales entries={result.observed} open={() => open("evidence")} />
              ) : !corpusHydration.ready ? (
                <div className="pf-unmatched" role={corpusHydration.error ? "alert" : "status"}>
                  {corpusHydration.error ? (
                    <>
                      {corpusHydration.error.message}
                      <button type="button" className="st-text" onClick={corpusHydration.retry}>
                        重试载入公开实测
                      </button>
                    </>
                  ) : (
                    "正在载入公开实测基线…"
                  )}
                </div>
              ) : (
                <div className="pf-unmatched">
                  暂无匹配实测。
                  {ref ? "可对照固定输出 256 token 的 A3 历史记录。" : "缺少该模型和负载下的时延与吞吐证据。"}
                  {(result.references.length > 0 ||
                    result.studies.length > 0 ||
                    result.windows.length > 0 ||
                    result.excluded.length > 0) && (
                    <button type="button" className="st-text" onClick={() => open("evidence")}>
                      查看相关记录
                    </button>
                  )}
                  {ref &&
                    [8192, 131072].map((n) => (
                      <button
                        className="st-text"
                        key={n}
                        type="button"
                        onClick={() => set({ ...w, input: n, output: 256 })}
                      >
                        {n / 1024}K → 256
                      </button>
                    ))}
                </div>
              )}
            </>
          )}
        </>
      )}
      {view === "bench" && <LocalBenchmark {...{ m, s, w, out, result, change, set }} />}
    </div>
  );
}
