import { ArrowRight, RotateCcw } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import {
  ASCEND_KNOB_CATALOG,
  evaluateKnobRecipe,
  extractKnobSelectionsFromCommand,
  type KnobTuningGoal,
  mergeKnobsIntoBaseCommand,
} from "../../../sim/knobs";
import { KnobEditor, KnobPreview, type Recipe, type Source, SourceSelect } from "../KnobEditor";
import { matchesKnobFilter, resolveInitialRadarState } from "../knobLink";
import { BASELINE_KNOB_CONTEXT, deriveKnobContextFromCommand } from "../workbenchContext";
import { cardIdToHardwareFamily, workbenchHandoffStore } from "../workbenchHandoff";
import type { DetailProps } from "./Details";
import { sendPlanForReview } from "./Diagnostics";

const goals: Record<KnobTuningGoal, [string, string]> = {
  ttft: ["首字时延", "固定输入长度和到达率，对照排队时长、Prefill 耗时与 P95 TTFT。"],
  tpot: ["解码时延", "固定输出长度与活跃序列数，记录 P95 TPOT 和单卡输出吞吐。"],
  memory: ["显存", "记录加载权重、建 KV 池和录图后的实际余量，对比可用块数与抢占次数。"],
  comm: ["通信", "在相同的 TP、DP 和 EP 下，对比跨节点集合通信耗时、带宽和超时。"],
  graph: ["图模式", "分开测量冷启动编译时间和预热后性能，记录录图峰值与图回退。"],
  pitfall: ["版本兼容", "对照两版启动日志，确认开关被识别，检查静默改写与回退。"],
};
export default function Tuning({ current, pool, panel }: DetailProps) {
  const [query] = useSearchParams();
  const [incoming] = useState(() => workbenchHandoffStore.getState().knobsPayload);
  useEffect(() => {
    if (incoming) workbenchHandoffStore.consumeKnobs();
  }, [incoming]);
  const { m, s, out } = current;
  const report = out.plans[pool]!;
  const side = pool ? s.decode : s;
  const [legacy] = useState(() =>
    ["radar", "knobs"].includes(query.get("tab") ?? "") &&
    ["sel", "preset", "soc", "ver", "goal"].some((k) => query.has(k))
      ? resolveInitialRadarState(undefined, query)
      : undefined,
  );
  const base = incoming?.baseCommandText ?? incoming?.commandText ?? out.commands[pool]!;
  const initial = useMemo(() => {
    if (legacy) return legacy.context;
    const { context } = deriveKnobContextFromCommand(base, {
      ...BASELINE_KNOB_CONTEXT,
      version: incoming?.version ?? s.version,
      soc: incoming?.hardwareFamily ?? cardIdToHardwareFamily(side.cardId),
      modelKind: m.spec.engram?.enabled
        ? "engram_moe"
        : m.moe
          ? m.spec.layers.some((l) => l.attention.kvLoraRank)
            ? "mla_moe"
            : "moe"
          : "dense",
      graphMode: side.cudagraphMode === "FULL" ? "FULL_AND_PIECEWISE" : side.cudagraphMode,
      tpSize: side.tpSize,
      ppSize: side.ppSize,
      dpSize: side.dpSize,
      epEnabled: side.enableEp,
      pdRole: s.split ? (pool ? "decode" : "prefill") : "none",
    });
    return context;
  }, [base, legacy, incoming, s, side, m, pool]);
  const original = useMemo(
    () =>
      legacy?.selections ?? {
        ...extractKnobSelectionsFromCommand(base, initial.version).selections,
        ...incoming?.initialSelections,
      },
    [base, initial.version, incoming, legacy],
  );
  const [{ context, selections }, edit] = useState<Recipe>({ context: initial, selections: original });
  const [kind, source] = useState<Source>(legacy?.kindFilter ?? "all");
  const selectedGoal = query.get("goal");
  const [goal, pick] = useState<KnobTuningGoal>(
    selectedGoal && Object.hasOwn(goals, selectedGoal)
      ? (selectedGoal as KnobTuningGoal)
      : legacy
        ? "pitfall"
        : report.fourQuestions.q2Capacity.oomStatus !== "fits"
          ? "memory"
          : side.tpSize > 1
            ? "comm"
            : "tpot",
  );
  const [text, filter] = useState(incoming?.searchQuery ?? query.get("q") ?? "");
  const [focused, focus] = useState(!!incoming?.focusKnobIds?.length);
  const [limit, show] = useState(6);
  const res = useMemo(() => evaluateKnobRecipe(context, selections), [context, selections]);
  const matches = ASCEND_KNOB_CATALOG.filter((k) => {
    if (!matchesKnobFilter(k, "all", kind, text)) return false;
    if (text.trim()) return true;
    if (focused) return incoming?.focusKnobIds?.includes(k.id);
    if (legacy && legacy.goalFilter === "all" && goal === "pitfall") return true;
    return (
      k.goals.includes(goal) && (goal === "pitfall" || k.statusByVersion[context.version] === "supported")
    );
  }).sort((a, b) => Number(b.id in selections) - Number(a.id in selections));
  const changes = [...new Set([...Object.keys(selections), ...Object.keys(original)])].filter(
    (k) => original[k] !== selections[k],
  );
  const merged = useMemo(
    () =>
      mergeKnobsIntoBaseCommand(base, selections, context, {
        removedKnobIds: Object.keys(original).filter((k) => !Object.hasOwn(selections, k)),
        initialContext: initial,
      }),
    [base, selections, original, context, initial],
  );
  const contextChanges = (Object.keys(context) as (keyof typeof context)[]).filter(
    (k) => context[k] !== initial[k],
  );
  const changed = changes.length + contextChanges.length;
  const command = legacy ? res.shellCommand : changed ? merged.commandText : base;
  function check() {
    if (incoming || legacy)
      workbenchHandoffStore.sendToDoctor({
        commandText: command,
        hardwareFamily: context.soc,
        version: context.version,
        sourceLabel: "参数对照",
      });
    else
      sendPlanForReview(
        current,
        out.commands.map((v, i) => (pool === i ? command : v)),
      );
    panel("命令");
  }
  return (
    <div className="st-tune">
      <div className="st-row">
        <strong>
          {context.soc} · {context.version} · TP {context.tpSize} / DP {context.dpSize}
        </strong>
        <button
          type="button"
          className="st-text"
          onClick={() => edit({ context: initial, selections: original })}
        >
          <RotateCcw />
          还原参数
        </button>
      </div>
      <p>
        {incoming?.sourceLabel ?? (legacy ? "链接中的参数组合" : "当前启动草稿")}
        。每轮只改变一项，保留同负载下的基准结果。
      </p>
      <div className="st-actions">
        {Object.entries(goals).map(([k, [title]]) => (
          <button
            type="button"
            className="mc-btn"
            key={k}
            aria-pressed={!focused && !text && goal === k}
            onClick={() => {
              pick(k as KnobTuningGoal);
              filter("");
              focus(false);
              show(6);
            }}
          >
            {title}
          </button>
        ))}
      </div>
      <p>{goals[goal][1]}</p>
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
          {k}　{String(initial[k])} → {String(context[k])}
        </p>
      ))}
      {merged.usedFallbackTemplate && !legacy && (
        <p role="alert">无法保留原命令的全部内容，请先核对生成的命令模板。</p>
      )}
      <KnobPreview
        command={command}
        config={legacy ? res.additionalConfigObj : merged.additionalConfigObj}
        blocked={!!res.blockers.length}
        changes={changes}
        original={original}
        selections={selections}
      />
      <div className="st-row st-sticky">
        <span>
          {changed} 项变更 · {res.blockers.length} 项阻断 · {res.silentResets.length} 项自动改写
        </span>
        <button className="mc-primary" data-testid="knob-send-to-doctor" type="button" onClick={check}>
          检查修改后的命令 <ArrowRight />
        </button>
      </div>
    </div>
  );
}
