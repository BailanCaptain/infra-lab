import {
  Boxes,
  ChartNoAxesColumn,
  ChevronLeft,
  ChevronsUpDown,
  Columns2,
  FileCheck2,
  FolderOpen,
  GitCompareArrows,
  Layers3,
  RotateCcw,
  X,
} from "lucide-react";
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "react-router";
import { catalog, type Model } from "../../../sim/modelspec/catalog";
import { getAscendCalcCard } from "../../../sim/modelspec/deployCards";
import { ensureModelslimLoaded, tryGetWeightCatalog } from "../../../sim/modelspec/modelslim";
import { modelEvidence } from "../../../sim/pareto/a3/evidence";
import { classifyUniversalWorkbenchInput } from "../workbenchContext";
import { resolveToolsBackTarget, workbenchHandoffStore } from "../workbenchHandoff";
import { tooLarge } from "./importModel";
import { ModelPicker } from "./ModelPicker";
import { type AnalysisSection, useStudioNavigation } from "./navigation";
import { defaultLoad, type Workload } from "./performance";
import { changePlan, type Plan, quant, solve, starter } from "./plan";
import { QuantComparison, Resources } from "./Resources";
import { Compare, Review, type Snapshot } from "./Review";
import { planParams, readLoad, readModel, readPlan } from "./route";
import { ServiceGoals } from "./ServiceGoals";
import { type Panel, Settings } from "./Settings";
import { StudioDialog } from "./StudioDialog";
import { readSession, rememberSession, resetFocus, studioSessionKey } from "./session";
import { Topology } from "./Topology";
import { TrafficProvider } from "./TrafficProvider";
import { useSimDataHydration } from "./useSimDataHydration";
import "./studio.css";
import "./workspace.css";
import "./performance.css";
import "./replay.css";

const Performance = lazy(() => import("./PerformanceView"));
const Structure = lazy(async () => ({
  default: (await import("../../model/ModelStructure")).ModelStructure,
}));
const Details = lazy(() => import("./Details"));
const Diagnostics = lazy(() => import("./Diagnostics"));
const tabs = [
  ["部署拓扑", Boxes, "topology"],
  ["模型结构", Layers3, "model"],
  ["性能分析", ChartNoAxesColumn, "performance"],
  ["配置检查", FileCheck2, "check"],
] as const;
const titles: Record<Panel, string> = {
  方案: "保存与分享方案",
  参数: "高级部署参数",
  脚本: "从启动命令反算",
  对账: "启动日志对账",
  搜索: "搜索可行的部署方案",
  显存: "显存与容量明细",
  命令: "启动配置检查",
  排障: "日志排障",
  调优: "参数与验证",
  案例: "故障案例",
};

function initial(params: URLSearchParams) {
  try {
    if (params.has("local")) throw Error("该方案只保留在原标签页内。请重新导入方案文件或选择模型。");
    if (["doctor", "wargame", "knobs", "troubleshoot", "radar"].includes(params.get("tab") ?? "")) {
      params = new URLSearchParams(params);
      if (!catalog.some((m) => m.id === params.get("preset"))) params.delete("preset");
      params.delete("id");
      params.delete("modelName");
    }
    const m = readModel(params);
    return { m, s: readPlan(m, params), w: readLoad(params), error: "" };
  } catch (err) {
    const m = catalog[0]!;
    return { m, s: starter(m), w: defaultLoad, error: err instanceof Error ? err.message : "配置无效" };
  }
}

export function Studio({ modelOnly = false }: { modelOnly?: boolean }) {
  const location = useLocation();
  const key = studioSessionKey(location);
  const [saved] = useState(() => readSession(key));
  const [base, pin] = useState<Snapshot | undefined>(saved?.base);
  const { params, tab, show, detail, panel, explore, section, selectSection } = useStudioNavigation(
    modelOnly,
    !!base,
  );
  const simHydration = useSimDataHydration(["modelslim", "corpus"]);
  const [waitingWeightRev, setWaitingWeightRev] = useState(
    () => !saved && params.has("weightRev") && tryGetWeightCatalog() === null,
  );
  const weightRevCancelledRef = useRef(false);
  const cancelPendingWeightRev = () => {
    weightRevCancelledRef.current = true;
    setWaitingWeightRev(false);
  };
  const [start] = useState(() => {
    if (saved) return { ...saved, error: "" };
    if (params.has("weightRev") && tryGetWeightCatalog() === null) {
      const fallbackModel = catalog[0]!;
      return { m: fallbackModel, s: starter(fallbackModel), w: defaultLoad, error: "" };
    }
    return initial(params);
  });
  const [m, setModel] = useState(start.m);
  const [s, set] = useState(start.s);
  const [load, setLoad] = useState<Workload>(start.w);
  const [goalRevision, resetGoals] = useState(0);
  const [imported, keep] = useState<Model[]>(saved?.imported ?? []);
  const [picker, open] = useState<"目录" | "本地配置" | "ModelSlim" | null>(start.error ? "目录" : null);
  const [side, go] = useState(saved?.side ?? (params.get("pool") === "decode" ? 1 : 0));
  const [selected, select] = useState(saved?.rank ?? (Number(params.get("rank")) || 0));
  const [focus, setFocus] = useState(
    () =>
      saved?.focus ??
      resetFocus(
        Math.max(0, Math.min(start.m.spec.numLayers - 1, Math.trunc(Number(params.get("layer"))) || 0)),
      ),
  );
  const [notice, note] = useState(start.error);
  useEffect(() => {
    if (!waitingWeightRev) return;
    let active = true;
    void ensureModelslimLoaded().then(
      () => {
        if (!active || weightRevCancelledRef.current) return;
        const resolved = initial(params);
        setModel(resolved.m);
        set(resolved.s);
        setLoad(resolved.w);
        setFocus(
          resetFocus(
            Math.max(
              0,
              Math.min(resolved.m.spec.numLayers - 1, Math.trunc(Number(params.get("layer"))) || 0),
            ),
          ),
        );
        if (resolved.error) {
          note(resolved.error);
          open("目录");
        }
        setWaitingWeightRev(false);
      },
      (err) => {
        if (!active || weightRevCancelledRef.current) return;
        note(err instanceof Error ? err.message : "公开权重校验目录载入失败，请联网后重试。");
        setWaitingWeightRev(false);
      },
    );
    return () => {
      active = false;
    };
  }, [waitingWeightRev, params]);
  const external = detail === "命令" || detail === "排障" || detail === "案例";
  const scroller = useRef<HTMLDivElement>(null);
  const out = useMemo(() => solve(m, s, load.isolated), [m, s, load.isolated]);
  const current = { m, s, out, w: load };
  const pool = out.pd ? side : 0;
  const plan = out.plans[pool]!;
  const active = pool ? s.decode : s;
  const rank = Math.max(
    0,
    Math.min(Math.trunc(selected), plan.fourQuestions.q2Capacity.currentTotalCards - 1),
  );
  useEffect(() => {
    if (waitingWeightRev) return;
    rememberSession(key, { m, s, w: load, base, focus, rank, side: pool, imported });
  }, [waitingWeightRev, key, m, s, load, base, focus, rank, pool, imported]);
  // Paste opens a preview. Pasted text never enters the route or the project file.
  useLayoutEffect(() => {
    if (modelOnly || picker || detail) return;
    function paste(event: ClipboardEvent) {
      if (
        event.defaultPrevented ||
        !(event.target instanceof HTMLElement) ||
        event.target.isContentEditable ||
        event.target.closest("input,textarea,select,[role=textbox],[role=dialog],dialog")
      )
        return;
      if (document.querySelector("dialog[open],[role=dialog][aria-modal=true]")) return;
      const value = event.clipboardData?.getData("text/plain").trim();
      if (!value) return;
      if (tooLarge(value, 1048576)) {
        note("粘贴内容超过 1 MiB，请选取关键片段，或通过文件导入模型。");
        return;
      }
      const result = classifyUniversalWorkbenchInput(value);
      if (!result) return;
      event.preventDefault();
      const sourceLabel = "工作台粘贴 · " + result.badge;
      switch (result.kind) {
        case "config-json":
          workbenchHandoffStore.sendToCalculatorConfig({ sourceLabel, configJsonText: value });
          open("本地配置");
          break;
        case "logs-or-metrics":
          workbenchHandoffStore.sendToTroubleshoot({ sourceLabel, logText: value });
          panel("排障");
          break;
        case "serve-command":
          workbenchHandoffStore.sendToCalculatorScript({
            sourceLabel,
            topology: "colocated",
            scriptText: value,
          });
          panel("脚本");
          break;
        case "knob-query":
          workbenchHandoffStore.sendToKnobs({
            sourceLabel,
            searchQuery: value
              .replace(/^export\s+/i, "")
              .split("=")[0]!
              .trim(),
          });
          panel("调优");
      }
    }
    window.addEventListener("paste", paste);
    return () => window.removeEventListener("paste", paste);
  }, [picker, detail, panel, modelOnly]);
  const back = resolveToolsBackTarget(params);
  const updatePlan = (next: Parameters<typeof set>[0]) => {
    cancelPendingWeightRev();
    set(next);
  };
  const updateLoad = (next: Parameters<typeof setLoad>[0]) => {
    cancelPendingWeightRev();
    setLoad(next);
  };
  const change = (patch: Partial<Plan>) => updatePlan((prev) => changePlan(prev, patch));
  function switchPage(i: number, target?: AnalysisSection) {
    show(i, target);
    scroller.current?.scrollTo(0, 0);
    if (window.innerWidth <= 920) scroller.current?.scrollIntoView({ block: "start" });
  }
  function switchPool(i: number) {
    go(i);
    select(0);
  }
  function apply(next: Model, state: Plan, workload = load) {
    cancelPendingWeightRev();
    if (next.id === "local")
      next = { ...next, id: "local-" + crypto.getRandomValues(new Uint32Array(3)).join("-") };
    setModel(next);
    set(state);
    setLoad(workload);
    resetGoals((n) => n + 1);
    setFocus(resetFocus());
    switchPool(0);
    open(null);
    panel(null);
    note("");
    if (!catalog.some((c) => c.id === next.id)) {
      keep((prev) => [next, ...prev.filter((c) => c.id !== next.id)]);
    }
  }
  function pick(next: Model, bind = false) {
    cancelPendingWeightRev();
    if (bind) {
      setModel(next);
      keep((prev) => prev.map((item) => (item === m ? next : item)));
      const precision = next.source.quantHint?.suggestedPrecision;
      if (precision)
        change(
          pool ? { decode: { ...s.decode, weightPrecision: precision } } : { weightPrecision: precision },
        );
      open(null);
      return;
    }
    if (next === m) {
      open(null);
      note("");
      return;
    }
    const defaults = starter(next);
    // The catalog shows compatibility for the currently selected devices
    // and release. Keep that context while sizing the new model afresh.
    apply(next, {
      ...defaults,
      version: s.version,
      cardId: s.cardId,
      split: s.split,
      decode: { ...defaults.decode, cardId: s.split ? s.decode.cardId : s.cardId },
    });
    switchPool(pool);
  }
  function enter(page: "topology" | "model" | "full") {
    let query: URLSearchParams;
    try {
      if (
        (m.quant && m.quant.kind !== "modelscope") ||
        s.draft ||
        s.cliModelName ||
        !catalog.some((c) => c.id === m.id)
      )
        throw Error();
      query = planParams(m, s, load);
      query.set("layer", String(focus.layer));
      query.set("rank", String(rank));
      if (pool) query.set("pool", "decode");
    } catch {
      query = new URLSearchParams("local=1");
    }
    explore(page, query);
  }
  const modelSelector = (
    <button
      className="st-model-switch"
      type="button"
      onClick={() => open("目录")}
      aria-label={`选择部署模型，当前为 ${m.name}`}
      aria-haspopup="dialog"
      title={m.name}
    >
      <span className="st-crumb">{m.name}</span>
      <ChevronsUpDown />
    </button>
  );
  const explorer =
    tab === 1 ? (
      <Structure
        key={m.id}
        m={m}
        plan={plan}
        rank={rank}
        select={select}
        focus={focus}
        setFocus={setFocus}
        expand={modelOnly ? undefined : () => enter("full")}
        locate={() => (modelOnly ? enter("topology") : switchPage(0))}
      />
    ) : null;
  return (
    <TrafficProvider>
      <main
        id="main-content"
        tabIndex={-1}
        className={"mc st" + (modelOnly ? " st-standalone" : "")}
        data-task={detail ?? undefined}
        data-active-tab={tabs[tab]?.[2] ?? "compare"}
        data-testid={modelOnly ? "catalog-explorer" : "tools-workbench"}
      >
        <div className="mc-head">
          <div className="st-identity">
            {back.fromPage && (
              <Link
                to={{ pathname: back.pathname, hash: back.hash }}
                aria-label="返回章节"
                title={`返回 ${back.fromPage}`}
              >
                <ChevronLeft />
              </Link>
            )}
            {modelOnly ? (
              modelSelector
            ) : (
              <>
                <svg
                  className="st-mark"
                  viewBox="0 0 32 32"
                  aria-hidden="true"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinejoin="round"
                >
                  <path d="m16 2 13 7-13 7L3 9Z M3 9v14l13 7 13-7V9M16 16v14M3 16l13 7 13-7" />
                  <path fill="currentColor" d="m3 9 13 7v7L3 16Z" />
                </svg>
                <span className="st-id-text">
                  <strong>推理工作台</strong>
                  <span className="st-context">
                    {m.name} · {s.split ? (pool ? "D · " : "P · ") : ""}
                    {quant[active.weightPrecision]} · {getAscendCalcCard(active.cardId).shortName}
                  </span>
                </span>
              </>
            )}
          </div>
          {modelOnly ? (
            <strong>模型探索</strong>
          ) : (
            <div className="mc-tabs">
              {tabs.map(([label, Icon], i) => (
                <button type="button" key={label} aria-pressed={tab === i} onClick={() => switchPage(i)}>
                  <Icon />
                  {label}
                  {i === 2 && modelEvidence(m).available && <i />}
                </button>
              ))}
              {base && (
                <button type="button" aria-pressed={tab === 4} onClick={() => switchPage(4)}>
                  <Columns2 />
                  方案对比
                </button>
              )}
            </div>
          )}
          <div className="st-tools">
            {modelOnly ? (
              <>
                <Link className="mc-btn" to="/model">
                  教学模型
                </Link>
                <button type="button" className="mc-btn st-save" onClick={() => enter("model")}>
                  带入工作台
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="st-reset"
                  title="重置部署参数"
                  aria-label="重置"
                  onClick={() => {
                    apply(m, starter(m), defaultLoad);
                    switchPage(0);
                  }}
                >
                  <RotateCcw />
                </button>
                <button
                  type="button"
                  className="mc-btn st-pin"
                  title={base ? "用当前配置更新对比基准" : "固定当前配置，与下一份方案对比"}
                  aria-label={base ? "更新基准" : "固定对比基准"}
                  onClick={() => {
                    pin(current);
                    switchPage(4);
                  }}
                >
                  <GitCompareArrows />
                  <span>{base ? "更新基准" : "固定基准"}</span>
                </button>
                <button type="button" className="mc-btn st-save" onClick={() => panel("方案")}>
                  <FolderOpen /> 方案
                </button>
              </>
            )}
          </div>
        </div>
        {waitingWeightRev && (
          <div className="st-notice" role="status">
            正在载入公开权重校验目录…
          </div>
        )}
        {notice && (
          <div className="st-notice" role="alert">
            {notice}
            {!simHydration.ready && simHydration.error && (
              <button
                type="button"
                className="st-text"
                onClick={() => {
                  simHydration.retry();
                  if (params.has("weightRev")) {
                    weightRevCancelledRef.current = false;
                    setWaitingWeightRev(true);
                  }
                }}
              >
                重试
              </button>
            )}
            <button type="button" onClick={() => note("")}>
              <X />
            </button>
          </div>
        )}
        {modelOnly ? (
          <div className="st-catalog">
            <Suspense fallback={<p>加载模型结构…</p>}>{explorer}</Suspense>
          </div>
        ) : (
          <div
            className="st-layout"
            data-testid={tab === 2 ? "capacity-plan" : undefined}
            data-performance={tab === 2 || undefined}
          >
            <Settings
              modelSelector={modelSelector}
              m={m}
              s={s}
              pool={pool}
              tab={tab}
              change={change}
              select={select}
              switchPage={switchPage}
              switchPool={switchPool}
              open={open}
              panel={panel}
            />
            {tab === 2 && (
              <ServiceGoals
                split={s.split}
                multiple={s.instanceCount > 1}
                w={load}
                set={(next) => {
                  updateLoad(next);
                  if (next === defaultLoad) resetGoals((n) => n + 1);
                }}
              />
            )}
            <div className="st-middle" ref={scroller}>
              {/* 切换主视图时立即卸载旧画布，避免在等待新模块时继续提交 WebGL 帧。 */}
              <Suspense key={tab} fallback={<p className="st-content">正在加载…</p>}>
                {tab === 0 && (
                  <Topology
                    m={m}
                    s={s}
                    out={out}
                    w={load}
                    pool={pool}
                    rank={rank}
                    select={select}
                    switchPool={switchPool}
                  />
                )}
                {explorer}
                {tab === 0 && (
                  <QuantComparison m={m} s={s} out={out} pool={pool} rank={rank} change={change} />
                )}
                {tab === 2 && (
                  <Performance
                    view={section}
                    select={selectSection}
                    goalRevision={goalRevision}
                    m={m}
                    s={s}
                    out={out}
                    w={load}
                    set={updateLoad}
                    change={change}
                    openSearch={() => panel("搜索")}
                  />
                )}
                {tab === 3 && <Review m={m} s={s} out={out} panel={panel} />}
                {tab === 4 && base && (
                  <Compare
                    base={base}
                    current={current}
                    clear={() => {
                      pin(undefined);
                      switchPage(0);
                    }}
                    restore={() => {
                      apply(base.m, base.s, base.w);
                      switchPage(0);
                    }}
                  />
                )}
              </Suspense>
            </div>
            {tab !== 1 && (
              <Resources m={m} out={out} pool={pool} rank={rank} panel={panel} switchPage={switchPage} />
            )}
          </div>
        )}
        {picker && (
          <ModelPicker
            initial={picker}
            current={m}
            plan={s}
            pool={pool}
            pick={pick}
            imported={imported}
            close={() => open(null)}
          />
        )}
        {detail && !external && !waitingWeightRev && (
          <StudioDialog
            key={detail}
            title={titles[detail]}
            className="st-panel"
            panel={detail}
            dismiss={() => panel(null)}
          >
            <div className="st-row st-panel-head">
              <strong>{titles[detail]}</strong>
              <small>
                {m.name} · {quant[s.weightPrecision]}
              </small>
              <button type="button" aria-label="关闭" onClick={() => panel(null)}>
                <X />
              </button>
            </div>
            <Suspense fallback={<p>正在加载…</p>}>
              <Details
                key={detail}
                current={current}
                detail={detail}
                pool={pool}
                setPool={switchPool}
                panel={panel}
                change={updatePlan}
                apply={apply}
                view={tabs[tab]?.[2] ?? "topology"}
                compare={(other) => {
                  pin(other);
                  panel(null);
                  switchPage(4);
                }}
              />
            </Suspense>
          </StudioDialog>
        )}
      </main>
      {external && !waitingWeightRev && (
        <Suspense fallback={<p role="status">正在加载…</p>}>
          <Diagnostics
            key={detail}
            current={current}
            pool={pool}
            title={titles[detail]}
            detail={detail}
            panel={panel}
            inspect={(n) => {
              select(n);
              switchPage(0);
            }}
          />
        </Suspense>
      )}
    </TrafficProvider>
  );
}
