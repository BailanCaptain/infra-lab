import {
  ArrowRight,
  Boxes,
  ChartNoAxesColumn,
  ChevronLeft,
  FileCheck2,
  Layers3,
  RotateCcw,
  X,
} from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import "../../design/tools.css";
import "./studio/studio.css";
import "./studio/workspace.css";
import {
  STANDALONE_TASK_TAB_PARAM,
  STANDALONE_TASK_TITLES,
  STUDIO_PANELS,
  type StandaloneDiagnosticTask,
  type StudioPanel,
} from "./studio/navigation-meta";
import { StudioDialog } from "./studio/StudioDialog";
import { studioSessionKey } from "./studio/session";
import {
  preserveWikiBackParams,
  resolveToolsBackTarget,
  workbenchHandoffStore,
} from "./workbenchHandoffStore";

const LazyDoctor = lazy(async () => ({
  default: (await import("./ConfigDoctorView")).ConfigDoctorView,
}));
const LazyTroubleshoot = lazy(async () => {
  const [{ TroubleshootWorkbenchView }, { sharedWorkbenchEnvStore }] = await Promise.all([
    import("./TroubleshootWorkbenchView"),
    import("./workbenchContext"),
  ]);
  type TroubleshootProps = Parameters<typeof TroubleshootWorkbenchView>[0];
  function StandaloneTroubleshootHost(props: TroubleshootProps) {
    useState(() => {
      if (sharedWorkbenchEnvStore.getState().lastCommandSource === "") {
        sharedWorkbenchEnvStore.update({
          modelPresetId: "qwen3.5-397b-a17b",
          hardwareFamily: "A3",
          cardId: "a3-die64g",
          tpSize: 8,
          ppSize: 1,
          dpSize: 2,
          epSize: 16,
          lastCommandSource: "当前部署方案",
        });
      }
      return true;
    });
    return <TroubleshootWorkbenchView {...props} />;
  }
  return { default: StandaloneTroubleshootHost };
});
const LazyWarGame = lazy(async () => ({
  default: (await import("./IncidentWarGameView")).IncidentWarGameView,
}));

const KNOB_GOALS = {
  ttft: ["首字时延", "固定输入长度和到达率，对照排队时长、Prefill 耗时与 P95 TTFT。"],
  tpot: ["解码时延", "固定输出长度与活跃序列数，记录 P95 TPOT 和单卡输出吞吐。"],
  memory: ["显存", "记录加载权重、建 KV 池和录图后的实际余量，对比可用块数与抢占次数。"],
  comm: ["通信", "在相同的 TP、DP 和 EP 下，对比跨节点集合通信耗时、带宽和超时。"],
  graph: ["图模式", "分开测量冷启动编译时间和预热后性能，记录录图峰值与图回退。"],
  pitfall: ["版本兼容", "对照两版启动日志，确认开关被识别，检查静默改写与回退。"],
} as const;

type StandaloneKnobGoal = keyof typeof KNOB_GOALS;

const LazyStandaloneKnobTuning = lazy(async () => {
  const [knobsMod, editorMod, linkMod, ctxMod] = await Promise.all([
    import("../../sim/knobs"),
    import("./KnobEditor"),
    import("./knobLink"),
    import("./workbenchContext"),
  ]);
  const {
    ASCEND_KNOB_CATALOG,
    evaluateKnobRecipe,
    extractKnobSelectionsFromCommand,
    mergeKnobsIntoBaseCommand,
  } = knobsMod;
  const { KnobEditor, KnobPreview, SourceSelect } = editorMod;
  const { matchesKnobFilter, resolveInitialRadarState } = linkMod;
  const { BASELINE_KNOB_CONTEXT, deriveKnobContextFromCommand } = ctxMod;

  function StandaloneKnobTuning({
    searchParams,
    onNavigateToDoctor,
  }: {
    searchParams: URLSearchParams;
    onNavigateToDoctor: () => void;
  }) {
    const [incoming] = useState(() => workbenchHandoffStore.getState().knobsPayload);
    useEffect(() => {
      if (incoming) workbenchHandoffStore.consumeKnobs();
    }, [incoming]);

    const [legacy] = useState(() => resolveInitialRadarState(undefined, searchParams));
    const baseCmd = incoming ? (incoming.baseCommandText ?? incoming.commandText ?? "") : "";
    const initialContext = useMemo(() => {
      if (!incoming) return legacy.context;
      if (!baseCmd) {
        return {
          ...legacy.context,
          ...(incoming.version ? { version: incoming.version } : {}),
          ...(incoming.hardwareFamily ? { soc: incoming.hardwareFamily } : {}),
        };
      }
      return deriveKnobContextFromCommand(baseCmd, {
        ...BASELINE_KNOB_CONTEXT,
        version: incoming.version ?? legacy.context.version,
        soc: incoming.hardwareFamily ?? legacy.context.soc,
      }).context;
    }, [incoming, baseCmd, legacy.context]);

    const initialSelections = useMemo(() => {
      if (!incoming) return legacy.selections;
      return {
        ...(baseCmd ? extractKnobSelectionsFromCommand(baseCmd, initialContext.version).selections : {}),
        ...incoming.initialSelections,
      };
    }, [incoming, baseCmd, initialContext.version, legacy.selections]);

    const [{ context, selections }, edit] = useState({
      context: initialContext,
      selections: initialSelections,
    });
    const [kind, source] = useState<"all" | "env" | "additional_config" | "cli_core">(legacy.kindFilter);
    const urlGoal = searchParams.get("goal");
    const [goal, pick] = useState<StandaloneKnobGoal>(
      urlGoal && Object.hasOwn(KNOB_GOALS, urlGoal) ? (urlGoal as StandaloneKnobGoal) : "pitfall",
    );
    const [text, filter] = useState(incoming?.searchQuery ?? legacy.searchQuery);
    const [focused, focus] = useState(Boolean(incoming?.focusKnobIds?.length));
    const [limit, show] = useState(6);

    const res = useMemo(() => evaluateKnobRecipe(context, selections), [context, selections]);
    const matches = useMemo(
      () =>
        ASCEND_KNOB_CATALOG.filter((k) => {
          if (!matchesKnobFilter(k, "all", kind, text)) return false;
          if (text.trim()) return true;
          if (focused) return Boolean(incoming?.focusKnobIds?.includes(k.id));
          if (legacy.goalFilter === "all" && goal === "pitfall") return true;
          return (
            k.goals.includes(goal) &&
            (goal === "pitfall" || k.statusByVersion[context.version] === "supported")
          );
        }).sort((a, b) => Number(b.id in selections) - Number(a.id in selections)),
      [kind, text, focused, incoming, legacy.goalFilter, goal, context.version, selections],
    );

    const changes = [...new Set([...Object.keys(selections), ...Object.keys(initialSelections)])].filter(
      (k) => initialSelections[k] !== selections[k],
    );
    const merged = useMemo(
      () =>
        baseCmd
          ? mergeKnobsIntoBaseCommand(baseCmd, selections, context, {
              removedKnobIds: Object.keys(initialSelections).filter((k) => !Object.hasOwn(selections, k)),
              initialContext,
            })
          : null,
      [baseCmd, selections, initialSelections, context, initialContext],
    );
    const contextChanges = (Object.keys(context) as Array<keyof typeof context>).filter(
      (k) => context[k] !== initialContext[k],
    );
    const changed = changes.length + contextChanges.length;
    const previewCommand = !baseCmd ? res.shellCommand : changed ? merged!.commandText : baseCmd;

    const sendToDoctor = () => {
      workbenchHandoffStore.sendToDoctor({
        commandText: previewCommand,
        hardwareFamily: context.soc,
        version: context.version,
        sourceLabel: "参数对照",
      });
      onNavigateToDoctor();
    };

    return (
      <div className="st-tune">
        <div className="st-row">
          <strong>
            {context.soc} · {context.version} · TP {context.tpSize} / DP {context.dpSize}
          </strong>
          <button
            type="button"
            className="st-text"
            onClick={() => edit({ context: initialContext, selections: initialSelections })}
          >
            <RotateCcw />
            还原参数
          </button>
        </div>
        <p>{incoming?.sourceLabel ?? "链接中的参数组合"}。每轮只改变一项，保留同负载下的基准结果。</p>
        <div className="st-actions">
          {(Object.entries(KNOB_GOALS) as Array<[StandaloneKnobGoal, readonly [string, string]]>).map(
            ([k, [title]]) => (
              <button
                type="button"
                className="mc-btn"
                key={k}
                aria-pressed={!focused && !text && goal === k}
                onClick={() => {
                  pick(k);
                  filter("");
                  focus(false);
                  show(6);
                }}
              >
                {title}
              </button>
            ),
          )}
        </div>
        <p>{KNOB_GOALS[goal][1]}</p>
        <div className="kn-line">
          <SourceSelect value={kind} change={source} />
          <div className="mc-search">
            <input
              type="search"
              aria-label="搜索启动参数"
              value={text}
              onChange={(e) => {
                filter(e.target.value);
                focus(false);
                show(6);
              }}
              placeholder="搜索环境变量、CLI 或 additional_config"
            />
          </div>
        </div>
        <KnobEditor
          context={context}
          selections={selections}
          result={res}
          matches={matches.slice(0, limit)}
          update={edit}
        />
        {matches.length > limit && (
          <button type="button" className="st-text" onClick={() => show(limit + 8)}>
            查看更多（剩余 {matches.length - limit}）
          </button>
        )}
        <h3>变更预览</h3>
        {contextChanges.map((k) => (
          <p key={k}>
            {k}　{String(initialContext[k])} → {String(context[k])}
          </p>
        ))}
        <KnobPreview
          command={previewCommand}
          config={merged ? merged.additionalConfigObj : res.additionalConfigObj}
          blocked={Boolean(res.blockers.length)}
          changes={changes}
          original={initialSelections}
          selections={selections}
        />
        <div className="st-row st-sticky">
          <span>
            {changed} 项变更 · {res.blockers.length} 项阻断 · {res.silentResets.length} 项自动改写
          </span>
          <button
            className="mc-primary"
            data-testid="knob-send-to-doctor"
            type="button"
            onClick={sendToDoctor}
          >
            检查修改后的命令 <ArrowRight />
          </button>
        </div>
      </div>
    );
  }

  return { default: StandaloneKnobTuning };
});

const PRIMARY_TABS = [
  ["部署拓扑", Boxes, "topology"],
  ["模型结构", Layers3, "model"],
  ["性能分析", ChartNoAxesColumn, "performance"],
  ["配置检查", FileCheck2, "check"],
] as const;

export interface StandaloneDiagnosticShellProps {
  readonly task: StandaloneDiagnosticTask;
  readonly onUpgradeToStudio: () => void;
  readonly onPreloadStudio?: (() => void) | undefined;
}

export function StandaloneDiagnosticShell({
  task,
  onUpgradeToStudio,
  onPreloadStudio,
}: StandaloneDiagnosticShellProps) {
  const [params, setSearchParams] = useSearchParams();
  const location = useLocation();
  const session = studioSessionKey(location);
  const back = resolveToolsBackTarget(params);
  const title = STANDALONE_TASK_TITLES[task];

  const triggerPreloadStudio = () => {
    const conn =
      typeof navigator !== "undefined"
        ? (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
        : undefined;
    if (conn?.saveData) return;
    onPreloadStudio?.();
  };

  const switchDiagnosticTask = (nextTask: StandaloneDiagnosticTask, scenario?: string) => {
    const next = new URLSearchParams();
    next.set("tab", STANDALONE_TASK_TAB_PARAM[nextTask]);
    preserveWikiBackParams(next, params);
    if (scenario) next.set("case", scenario);
    setSearchParams(next, { replace: false, preventScrollReset: true, state: { studioSession: session } });
  };

  const upgradeToStudioView = (
    view: "topology" | "model" | "performance" | "check",
    panel?: StudioPanel,
    rankIdx?: number,
  ) => {
    const next = new URLSearchParams();
    preserveWikiBackParams(next, params);
    if (view !== "topology") next.set("view", view);
    if (panel) next.set("task", STUDIO_PANELS[panel]);
    if (rankIdx !== undefined) next.set("rank", String(rankIdx));
    setSearchParams(next, { replace: false, preventScrollReset: true, state: { studioSession: session } });
    onUpgradeToStudio();
  };

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mc st st-diagnostic-only"
      data-task={task}
      data-active-tab="check"
      data-testid="tools-workbench"
      data-standalone-shell="true"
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
            <span className="st-context">独立诊断 · {title}</span>
          </span>
        </div>
        <div className="mc-tabs">
          {PRIMARY_TABS.map(([label, Icon, view]) => (
            <button
              type="button"
              key={label}
              aria-pressed={view === "check"}
              onPointerEnter={triggerPreloadStudio}
              onFocus={triggerPreloadStudio}
              onClick={() => upgradeToStudioView(view)}
            >
              <Icon />
              {label}
            </button>
          ))}
        </div>
      </div>

      <StudioDialog
        key={task}
        className={task === "调优" ? "st-panel" : "st-extra"}
        panel={task}
        title={title}
        dismiss={() => upgradeToStudioView("check")}
      >
        <div className={task === "调优" ? "st-row st-panel-head" : "st-extra-head"}>
          <strong>{title}</strong>
          <small>独立轻量模式</small>
          <button
            type="button"
            aria-label="关闭"
            onPointerEnter={triggerPreloadStudio}
            onClick={() => upgradeToStudioView("check")}
          >
            <X size={16} />
          </button>
        </div>
        <Suspense fallback={<p role="status">正在加载…</p>}>
          {task === "命令" && (
            <LazyDoctor
              mode="full"
              isActive
              searchParams={params}
              locationKey={location.key}
              title={title}
              onNavigateToCalculator={() => upgradeToStudioView("check", "脚本")}
              onNavigateToKnobs={() => switchDiagnosticTask("调优")}
            />
          )}
          {task === "排障" && (
            <LazyTroubleshoot
              mode="full"
              isActive
              searchParams={params}
              locationKey={location.key}
              title={title}
              rankCount={16}
              onLocateRank={(rankIdx) => upgradeToStudioView("topology", undefined, rankIdx)}
              onNavigateToDoctor={() => switchDiagnosticTask("命令")}
              onNavigateToReconcile={() => upgradeToStudioView("check", "对账")}
              onNavigateToKnobs={() => switchDiagnosticTask("调优")}
              onNavigateToWarGame={(caseId) => switchDiagnosticTask("案例", caseId)}
            />
          )}
          {task === "调优" && (
            <LazyStandaloneKnobTuning
              searchParams={params}
              onNavigateToDoctor={() => switchDiagnosticTask("命令")}
            />
          )}
          {task === "案例" && (
            <LazyWarGame isActive searchParams={params} locationKey={location.key} title={title} />
          )}
        </Suspense>
      </StudioDialog>
    </main>
  );
}
