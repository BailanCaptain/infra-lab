import { ArrowUpRight, Box, ChevronRight, Layers3, Network, Play } from "lucide-react";
import {
  type Dispatch,
  type SetStateAction,
  Suspense,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { fmtBytes, fmtCount, layerParams } from "../../sim/modelspec/analyze";
import type { Model } from "../../sim/modelspec/catalog";
import { type DeployPlanReport, GIB } from "../../sim/modelspec/deployCalculator";
import { draftAdapterParams, resolveCatalogLayerSpec } from "../../sim/modelspec/draftWeights";
import { buildLayerGraph, type LayerGraph, logicalOutput } from "../../sim/modelspec/graph";
import { expertPlacement, rankLocation } from "../../sim/modelspec/placement";
import { Architecture } from "./Architecture";
import { DepthLegend, LayerNavigator } from "./LayerNavigator";
import { ModelScene, Walkthrough } from "./LayerPlayer";
import { convTapGrouping, overviewConvGrouping, routeSlotGrouping } from "./layerIdentity";
import "./structure.css";

const modes = [
  ["整个模型", Box],
  ["单层结构", Layers3],
  ["二维架构", Network],
  ["计算演示", Play],
] as const;

function Operation({
  graph,
  step,
  totalLayers,
  onJump,
}: {
  graph: LayerGraph;
  step: number;
  totalLayers: number;
  onJump: (n: number) => void;
}) {
  const op = graph.ops[step]!;
  const [tokens, setTokens] = useState("4");
  const shape = logicalOutput(op, Number(tokens));
  const inputs = graph.ops.flatMap((o, idx) => (op.inputs.includes(o.id) ? [{ op: o, index: idx }] : []));
  const consumers = graph.ops.flatMap((o, idx) => (o.inputs.includes(op.id) ? [{ op: o, index: idx }] : []));
  return (
    <section className="mx-detail" aria-label="算子详情">
      <div className="mx-kicker">
        第 {step + 1} / {graph.ops.length} 步
      </div>
      <h2>{op.name}</h2>
      <p>{op.detail}</p>
      <dl className="mx-ports">
        {inputs.map(({ op: o, index: idx }) => (
          <div key={o.id}>
            <dt>
              <button
                type="button"
                className="mx-port-jump"
                aria-label={`跳转到上游算子 ${o.name}`}
                onClick={() => onJump(idx)}
              >
                {o.name}
              </button>
            </dt>
            <dd>{o.output}</dd>
          </div>
        ))}
        {!inputs.length && (
          <div>
            <dt>输入</dt>
            <dd>{graph.index ? "前层输出" : "Token ID"}</dd>
          </div>
        )}
        <div className="mx-result">
          <dt>{op.shape ? "输出形状" : "缓存与范围"}</dt>
          <dd>{op.output}</dd>
        </div>
        <div className="mx-downstream">
          <dt>下游流向</dt>
          <dd>
            {consumers.length > 0 ? (
              <span className="mx-port-chips">
                {consumers.map(({ op: c, index: cIdx }) => (
                  <button
                    key={c.id}
                    type="button"
                    className="mx-port-jump"
                    aria-label={`跳转到下游算子 ${c.name}`}
                    onClick={() => onJump(cIdx)}
                  >
                    {c.name}
                  </button>
                ))}
              </span>
            ) : (
              <span>
                {graph.isDraft
                  ? "移交投机草稿输出头（共享 LM Head）"
                  : graph.index + 1 < totalLayers
                    ? `移交 L${graph.index + 1}`
                    : "移交输出头"}
              </span>
            )}
          </dd>
        </div>
      </dl>
      {op.shape?.segments && (
        <div className="mx-segments">
          <div aria-hidden="true">
            {op.shape.segments.map((part) => (
              <i style={{ flex: part.width }} key={part.name} />
            ))}
          </div>
          <ul aria-label="通道分组">
            {op.shape.segments.map((part) => (
              <li key={part.name}>
                <b>{part.name}</b>
                {part.width}
              </li>
            ))}
          </ul>
        </div>
      )}
      {op.shape && (
        <div className="mx-count">
          <label>
            代入本步 token 数 T
            <input
              type="number"
              min={1}
              step={1}
              aria-label="演算 token 数"
              value={tokens}
              onChange={(e) => setTokens(e.currentTarget.value)}
              aria-invalid={!shape}
            />
          </label>
          {shape ? (
            <output aria-live="off">
              <code>
                {shape.dims.join(" × ")}
                {shape.upperBound ? " 可容纳" : " ="}
              </code>
              <b>
                {shape.upperBound ? "最多 " : ""}
                {shape.entries.toLocaleString("en-US")} {shape.unit}
              </b>
            </output>
          ) : (
            <small>请填可精确计算的正整数</small>
          )}
          <small>按逻辑形状计算，未分片、未融合</small>
        </div>
      )}
      <code className="mx-code">{op.id}</code>
      {op.weights.length > 0 && (
        <details className="mx-params">
          <summary>
            权重明细 · {op.weights.length} 项 <ChevronRight />
          </summary>
          {op.weights.map((w) => (
            <div key={w.id}>
              <div className="st-row">
                <code>{w.label}</code>
                <b>{fmtCount(w.count)}</b>
              </div>
              <small>{w.formula}</small>
            </div>
          ))}
        </details>
      )}
    </section>
  );
}

export interface ModelFocus {
  layer: number;
  view: number;
  step: number;
  expert: number | null;
}

export function ModelStructure({
  m,
  plan,
  rank,
  select,
  locate,
  focus,
  setFocus,
  expand,
  preserveParams,
  hideHeader = false,
}: {
  m: Model;
  plan: DeployPlanReport;
  rank: number;
  select: (n: number) => void;
  locate: () => void;
  focus: ModelFocus;
  setFocus: Dispatch<SetStateAction<ModelFocus>>;
  expand?: (() => void) | undefined;
  preserveParams?: URLSearchParams | undefined;
  hideHeader?: boolean | undefined;
}) {
  const { view, step, expert, layer } = focus;
  function show(view: number) {
    setFocus((prev) => ({ ...prev, view }));
  }
  const setStep = useCallback(
    (step: number) => setFocus((prev) => (prev.step === step ? prev : { ...prev, step })),
    [setFocus],
  );
  const [seekRequest, setSeekRequest] = useState<{ step: number; nonce: number } | null>(null);
  const [rawOpen, setRawOpen] = useState(false);
  const rawJson = useMemo(() => (rawOpen ? JSON.stringify(m.raw, null, 2) : ""), [rawOpen, m.raw]);
  const jumpToStep = useCallback(
    (target: number) => {
      setStep(target);
      setSeekRequest((prev) => ({ step: target, nonce: (prev?.nonce ?? 0) + 1 }));
    },
    [setStep],
  );
  function choose(expert: number | null) {
    setFocus((prev) => ({ ...prev, expert }));
  }
  const workspaceRef = useRef<HTMLDivElement>(null);
  // Mirror ReaderResizeHandle's rAF inline width on .wiki-panel into --st-wiki-panel-drag-w
  // so .mc.st and .wiki-panel resize in lockstep (0px overlap/gap) while the primary drag pointer
  // is held down. Enforces single-pointer ownership in capture phase so a 2nd finger hitting the
  // same .reader-resize-handle.is-assistant cannot hijack/reset ReaderResizeHandle's drag session
  // or clear --st-wiki-panel-drag-w prematurely, while releasing synchronously on owner end/cancel.
  useLayoutEffect(() => {
    const shell = workspaceRef.current?.closest<HTMLElement>(".knowledge-reader");
    if (!shell || typeof MutationObserver === "undefined") return;
    let panelEl: HTMLElement | null = null;
    let activePointerId: number | null = null;
    const isAssistantHandleTarget = (target: EventTarget | null) =>
      target instanceof Element &&
      shell.contains(target) &&
      Boolean(target.closest(".wiki-panel .reader-resize-handle.is-assistant"));
    const blockEvent = (e: Event) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      e.stopPropagation();
    };
    const clearDrag = () => {
      shell.style.removeProperty("--st-wiki-panel-drag-w");
    };
    const syncPanelStyle = () => {
      const w = panelEl?.style.width ?? "";
      if (w) shell.style.setProperty("--st-wiki-panel-drag-w", w);
      else clearDrag();
    };
    const panelObserver = new MutationObserver(syncPanelStyle);
    const attachPanel = () => {
      const next = shell.querySelector<HTMLElement>(".wiki-panel");
      if (next === panelEl) {
        if (!next) {
          activePointerId = null;
          clearDrag();
        }
        return;
      }
      panelObserver.disconnect();
      panelEl = next;
      if (panelEl) {
        panelObserver.observe(panelEl, { attributes: true, attributeFilter: ["style"] });
        syncPanelStyle();
      } else {
        activePointerId = null;
        clearDrag();
      }
    };
    const shellObserver = new MutationObserver(attachPanel);
    shellObserver.observe(shell, {
      childList: true,
      attributes: true,
      attributeFilter: ["class", "data-inspector"],
    });
    attachPanel();
    const onPointerDown = (e: PointerEvent) => {
      if (!panelEl || !isAssistantHandleTarget(e.target)) return;
      if (activePointerId !== null) {
        if (e.pointerId !== activePointerId) blockEvent(e);
        return;
      }
      if (e.button !== 0) return;
      activePointerId = e.pointerId;
    };
    const onPointerMove = (e: PointerEvent) => {
      if (activePointerId !== null && e.pointerId !== activePointerId && isAssistantHandleTarget(e.target)) {
        blockEvent(e);
      }
    };
    const onPointerEnd = (e: PointerEvent) => {
      if (activePointerId !== null) {
        if (e.pointerId !== activePointerId) {
          if (isAssistantHandleTarget(e.target)) blockEvent(e);
          return;
        }
        activePointerId = null;
        clearDrag();
        return;
      }
      if (!panelEl?.style.width) {
        clearDrag();
      }
    };
    const onLostPointerCapture = (e: PointerEvent) => {
      if (activePointerId === null || e.pointerId !== activePointerId) return;
      activePointerId = null;
      clearDrag();
      if (
        panelEl &&
        (panelEl.style.width ||
          shell.classList.contains("is-resizing") ||
          shell.classList.contains("is-resizing-assistant"))
      ) {
        const handleEl = panelEl.querySelector<HTMLElement>(".reader-resize-handle.is-assistant");
        if (handleEl) {
          handleEl.dispatchEvent(
            new PointerEvent("pointercancel", {
              bubbles: true,
              cancelable: false,
              pointerId: e.pointerId,
            }),
          );
        }
      }
    };
    const onDblClick = (e: MouseEvent) => {
      if (activePointerId !== null && isAssistantHandleTarget(e.target)) blockEvent(e);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        activePointerId !== null &&
        (e.key === "ArrowLeft" || e.key === "ArrowRight") &&
        isAssistantHandleTarget(e.target)
      ) {
        blockEvent(e);
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("pointermove", onPointerMove, true);
    window.addEventListener("pointerup", onPointerEnd, true);
    window.addEventListener("pointercancel", onPointerEnd, true);
    window.addEventListener("lostpointercapture", onLostPointerCapture, true);
    window.addEventListener("dblclick", onDblClick, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      shellObserver.disconnect();
      panelObserver.disconnect();
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("pointermove", onPointerMove, true);
      window.removeEventListener("pointerup", onPointerEnd, true);
      window.removeEventListener("pointercancel", onPointerEnd, true);
      window.removeEventListener("lostpointercapture", onLostPointerCapture, true);
      window.removeEventListener("dblclick", onDblClick, true);
      window.removeEventListener("keydown", onKeyDown, true);
      activePointerId = null;
      clearDrag();
    };
  }, []);
  const { spec, params } = m;
  const resolvedLayer = resolveCatalogLayerSpec(spec, layer) ?? resolveCatalogLayerSpec(spec, 0)!;
  const mlp = resolvedLayer.layer.mlp;
  const placement = useMemo(() => expertPlacement(plan, layer), [plan, layer]);
  const range = placement.rangeFor?.(rank) ?? null;
  const graph = useMemo(() => buildLayerGraph(spec, layer), [spec, layer]);
  const active = Math.min(step, graph.ops.length - 1);
  const stats = useMemo(() => {
    if (!resolvedLayer.isDraft && params.perLayer[layer]) return params.perLayer[layer]!;
    const items = [
      ...layerParams(resolvedLayer.layer, resolvedLayer.hidden),
      ...draftAdapterParams(spec, resolvedLayer),
    ];
    const total = items.reduce((sum, x) => sum + x.count, 0);
    const activeCount = items.filter((x) => x.active).reduce((sum, x) => sum + x.count, 0);
    return { index: layer, total, active: activeCount };
  }, [layer, params.perLayer, resolvedLayer, spec]);
  const loc = useMemo(() => rankLocation(plan, rank), [plan, rank]);
  const native =
    m.id === "qwen3-30b-a3b"
      ? "model=qwen3-8b&variant=30b-a3b"
      : m.id === "qwen3-8b"
        ? "model=qwen3-8b&variant=8b"
        : m.id === "glm-5-3-flash"
          ? "model=glm-5-3-flash"
          : null;
  const buildNativeBridgeHash = (targetView: "model" | "layer" | "arch" | "play") => {
    const sp = new URLSearchParams(native ?? "");
    const effectiveView = m.id === "glm-5-3-flash" && layer === 45 ? "layer" : targetView;
    sp.set("view", effectiveView);
    if (
      m.id === "glm-5-3-flash" &&
      effectiveView === "layer" &&
      (layer === 0 || layer === 3 || layer === 4 || layer === 45)
    ) {
      sp.set("layer", String(layer));
    }
    const fromPage = preserveParams?.get("fromPage")?.trim();
    if (fromPage) sp.set("fromPage", fromPage);
    const fromAnchor = preserveParams?.get("fromAnchor")?.trim();
    if (fromAnchor) sp.set("fromAnchor", fromAnchor);
    return `#/model?${sp.toString()}`;
  };
  function pick(type: "op" | "layer" | "expert", n: number) {
    if (type === "layer") {
      setFocus({ view, layer: n, step: 0, expert: null });
    }
    if (type === "op") {
      if (view === 0) setFocus((prev) => ({ ...prev, step: n, view: 1 }));
      else setStep(n);
    }
    if (type === "expert") {
      choose(n);
      const r = placement.rankFor?.(n);
      if (r !== undefined) select(r);
    }
  }
  const chosen =
    expert !== null &&
    mlp.kind === "moe" &&
    expert < mlp.numExperts &&
    (!placement.rankFor || placement.rankFor(expert) === rank)
      ? expert
      : null;
  const attn = resolvedLayer.layer.attention;
  const nHeads = attn.linearNumKeyHeads ?? attn.numHeads;
  const kind = mlp.kind === "moe" ? "MoE" : "Dense";
  const activeRatio = stats.total > 0 ? stats.active / stats.total : 0;
  const expertWidth = mlp.kind === "moe" ? (mlp.routedHidden ?? resolvedLayer.hidden) : 0;
  const topKGrouping = mlp.kind === "moe" ? routeSlotGrouping(mlp.topK) : null;
  const layerConvTaps = attn.kind === "linear_kda" ? (attn.linearConvKernelDim ?? 4) : 0;
  const layerConvGrouping = layerConvTaps > 0 ? convTapGrouping(layerConvTaps, 12) : null;
  const overviewConvTaps =
    layerConvTaps > 0
      ? layerConvTaps
      : (spec.layers.find(
          (l) => l.attention.kind === "linear_kda" && (l.attention.linearConvKernelDim ?? 4) > 16,
        )?.attention.linearConvKernelDim ?? 0);
  const overviewConv = overviewConvTaps > 0 ? overviewConvGrouping(overviewConvTaps, 16) : null;
  return (
    <div className="mx-workspace" ref={workspaceRef}>
      <section className="mx-stage" aria-label="模型结构画布">
        {!hideHeader && (
          <div className="mx-rail">
            <div className="mx-identity">
              <h1 title={m.name}>{m.name}</h1>
              <small>
                主干 {fmtCount(m.backbone)} <span>·</span> 激活 {fmtCount(params.active)}
                {spec.visionConfigOmitted && (
                  <em className="mx-vlm-disclosure" data-testid="mx-vlm-text-only-disclosure">
                    {plan.inputSummary.includeVisionEncoder && plan.visionEncoderLedger?.includedInBudget
                      ? `含视觉编码器（ViT + EC-Cache +${(plan.visionEncoderLedger.totalPerRankHbmDeltaBytes / GIB).toFixed(2)} GiB/Die）`
                      : "仅文本主干（不含视觉编码器 ViT 显存）"}
                  </em>
                )}
              </small>
            </div>
            <div className="mx-modes">
              {modes.map(([name, Icon], i) => (
                <button type="button" key={name} aria-pressed={view === i} onClick={() => show(i)}>
                  <Icon />
                  {name}
                </button>
              ))}
            </div>
            {expand && (
              <button
                type="button"
                className="st-text mx-full"
                aria-label="模型探索"
                title="在独立画布中查看模型"
                onClick={expand}
              >
                <span>模型探索</span> <ArrowUpRight />
              </button>
            )}
          </div>
        )}
        <LayerNavigator
          spec={spec}
          layer={layer}
          choose={(n) => {
            if (n !== layer) pick("layer", n);
          }}
        />
        <div className="mx-viewport" data-view={view}>
          {view === 2 ? (
            <Architecture graph={graph} selected={active} choose={setStep} />
          ) : (
            <Suspense fallback={<div className="mx-3d" />}>
              {view === 3 ? (
                <Walkthrough
                  key={layer}
                  graph={graph}
                  spec={spec}
                  plan={plan}
                  rank={rank}
                  initial={active}
                  seekRequest={seekRequest}
                  onChange={setStep}
                />
              ) : (
                <ModelScene
                  spec={spec}
                  graph={graph}
                  overview={view === 0}
                  selected={active}
                  pick={pick}
                  rank={rank}
                  expert={chosen}
                  range={range}
                />
              )}
            </Suspense>
          )}
        </div>
        <div className="mx-hint">
          {view === 0 ? (
            <>
              <DepthLegend
                spec={spec}
                layer={layer}
                choose={(n) => {
                  if (n !== layer) pick("layer", n);
                }}
              />
              <span>
                点图例跳层 · 点部件看算子
                {topKGrouping?.aggregated && topKGrouping.groupLabel
                  ? ` · Top ${topKGrouping.semanticCount}（3D ${topKGrouping.groupLabel}）`
                  : ""}
                {overviewConv?.aggregated && overviewConv.groupLabel
                  ? ` · 卷积 ${overviewConv.semanticCount} 阶（3D ${overviewConv.groupLabel}）`
                  : ""}
              </span>
            </>
          ) : (
            <>
              <span>
                {view === 2
                  ? "Ⅰ 注意力与状态 → Ⅱ 前馈与残差（自上而下阅读）"
                  : view === 3
                    ? "左：输入激活 X · 中：并行 Rank 计算台 · 右：常驻 HBM 缓存"
                    : "左台 ↓ 注意力与状态 · 右台 ↑ 前馈与残差"}{" "}
                · T 为本步 token 数{view === 1 ? " · 台座与卡件对应张量维度" : ""}
                {view !== 2 && view !== 3 && topKGrouping?.aggregated && topKGrouping.groupLabel
                  ? ` · Top ${topKGrouping.semanticCount} 按 ${topKGrouping.groupLabel} 分组绘制`
                  : ""}
                {view !== 2 && view !== 3 && layerConvGrouping?.aggregated && layerConvGrouping.groupLabel
                  ? ` · 卷积 ${layerConvGrouping.semanticCount} 阶按 ${layerConvGrouping.groupLabel} 分组绘制`
                  : ""}
              </span>
              {view === 3 && (
                <a
                  className="mx-teach-bridge"
                  href={buildNativeBridgeHash("play")}
                  target="_blank"
                  rel="noreferrer"
                >
                  去 3D 教学舞台看逐元素手算（Qwen3 / GLM-5.3）
                  <ArrowUpRight />
                </a>
              )}
            </>
          )}
        </div>
      </section>
      <aside className="mx-info" aria-label="当前层与算子">
        {view !== 0 && (
          <Operation graph={graph} step={active} totalLayers={spec.numLayers} onJump={jumpToStep} />
        )}
        <section className="mx-facts">
          <div className="st-row">
            <h2>
              L{String(layer).padStart(2, "0")}
              {resolvedLayer.tag && (
                <em className="mx-draft-badge" data-testid="mx-draft-layer-badge">
                  {resolvedLayer.tag}
                </em>
              )}{" "}
              <span>·</span> {graph.attention} / {kind}
            </h2>
            {view === 0 && (
              <button type="button" className="st-text" onClick={() => show(1)}>
                展开 <ChevronRight />
              </button>
            )}
          </div>
          <div className="mx-metrics">
            <div>
              本层参数<b>{fmtCount(stats.total)}</b>
            </div>
            <div>
              每 token 激活<b>{fmtCount(stats.active)}</b>
            </div>
          </div>
          {mlp.kind === "moe" && stats.total > 0 && (
            <div className="mx-fraction" title="按逻辑参数估算，未计分片和量化">
              <div>
                <span style={{ width: `${activeRatio * 100}%` }} />
              </div>
              每 token 激活本层约 <b>{(activeRatio * 100).toFixed(2)}%</b> 的参数
            </div>
          )}
          <dl className="mx-ports">
            {attn.kind === "linear_kda" ? (
              <>
                <div>
                  <dt>K 头 × 维度</dt>
                  <dd>
                    {nHeads} × {attn.linearKeyHeadDim ?? attn.headDim}
                  </dd>
                </div>
                <div>
                  <dt>V 头 × 维度</dt>
                  <dd>
                    {attn.linearNumValueHeads ?? attn.numHeads} × {attn.linearValueHeadDim ?? attn.headDim}
                  </dd>
                </div>
                {((view === 0 && overviewConv?.aggregated) ||
                  (view !== 0 && layerConvGrouping?.aggregated)) && (
                  <div>
                    <dt>短卷积核</dt>
                    <dd>
                      {layerConvTaps} 阶（3D{" "}
                      {view === 0 ? overviewConv?.groupLabel : layerConvGrouping?.groupLabel}）
                    </dd>
                  </div>
                )}
              </>
            ) : (
              <>
                <div>
                  <dt>查询头数</dt>
                  <dd>{attn.numHeads}</dd>
                </div>
                {attn.kvLoraRank ? (
                  <div>
                    <dt>KV 低秩维度</dt>
                    <dd>{attn.kvLoraRank}</dd>
                  </div>
                ) : (
                  <div>
                    <dt>KV 头数</dt>
                    <dd>{attn.numKvHeads}</dd>
                  </div>
                )}
              </>
            )}
            {mlp.kind === "moe" ? (
              <div>
                <dt>路由专家</dt>
                <dd>
                  {mlp.numExperts} 选 {mlp.topK}
                  {topKGrouping?.aggregated && topKGrouping.groupLabel
                    ? `（3D ${topKGrouping.groupLabel}）`
                    : ""}
                </dd>
              </div>
            ) : (
              <div>
                <dt>前馈宽度</dt>
                <dd>{mlp.intermediate}</dd>
              </div>
            )}
          </dl>
          <p>
            {graph.stateBytesPerSeq > 0
              ? `每序列递推与卷积状态 ${fmtBytes(graph.stateBytesPerSeq)}`
              : `每 token 缓存 ${fmtBytes(graph.kvBytesPerToken)}（BF16，未分片）`}
          </p>
        </section>
        {mlp.kind === "moe" && (
          <section className="mx-place">
            <div className="st-row">
              <h3>专家放置</h3>
              <button type="button" className="st-text" onClick={locate}>
                {placement.reason || !range ? "查看当前 Rank" : "定位到硬件"}
                <ChevronRight />
              </button>
            </div>
            <div className="mx-ep">
              <label>
                专家 E
                <input
                  type="number"
                  aria-label="专家编号"
                  min={0}
                  max={mlp.numExperts - 1}
                  value={chosen ?? ""}
                  placeholder={String(range?.start ?? 0)}
                  onChange={(e) => {
                    if (!e.target.value) {
                      choose(null);
                      return;
                    }
                    const n = e.target.valueAsNumber;
                    if (Number.isInteger(n) && n >= 0 && n < mlp.numExperts) pick("expert", n);
                  }}
                />
              </label>
              <label className="st-rank-picker">
                Rank {rank}
                <input
                  type="range"
                  min={0}
                  max={plan.fourQuestions.q2Capacity.currentTotalCards - 1}
                  value={rank}
                  onChange={(e) => {
                    choose(null);
                    select(+e.target.value);
                  }}
                />
              </label>
            </div>
            {range && (
              <div className="mx-ranges" title={`E${range.start} – E${range.end}`}>
                <span
                  style={{
                    left: `${(100 * range.start) / mlp.numExperts}%`,
                    width: `${(100 * (range.end - range.start + 1)) / mlp.numExperts}%`,
                  }}
                />
                {chosen !== null && <b style={{ left: `${(100 * (chosen + 0.5)) / mlp.numExperts}%` }} />}
              </div>
            )}
            {chosen !== null && (
              <div className="mx-matrix-weights">
                <div className="st-row">
                  <strong>E{chosen}</strong>
                  <code>{fmtCount(3 * expertWidth * mlp.moeIntermediate)} 参数</code>
                </div>
                <div>
                  <span>Gate / Up</span>
                  <code>
                    {expertWidth} × {mlp.moeIntermediate}
                  </code>
                </div>
                <div>
                  <span>Down</span>
                  <code>
                    {mlp.moeIntermediate} × {expertWidth}
                  </code>
                </div>
                <small>输入 × 输出，未做分片</small>
              </div>
            )}
            {placement.reason ? (
              <p>{placement.reason}</p>
            ) : (
              <p>
                <b>
                  R{rank}　{range ? `E${range.start} – E${range.end}` : "本层无分配"}
                </b>
                节点 {loc.node} · 物理卡 {loc.card}
                {plan.card.diesPerPhysicalCard > 1 &&
                  ` · ${plan.card.family === "310P" ? "Chip" : "Die"} ${loc.die}`}
                。按 EP {plan.inputSummary.epWorldSize} 连续放置估算。
              </p>
            )}
            {mlp.numExperts > 1024 && (
              <p>
                当前显示专家编号 {Math.floor((chosen ?? range?.start ?? 0) / 1024) * 1024} 起的最多 1024
                个，输入编号可切换。
              </p>
            )}
          </section>
        )}
        <section className="mx-summary">
          <div className="st-row">
            <h2>模型规格与配置</h2>
            <a
              href={
                native
                  ? buildNativeBridgeHash((["model", "layer", "arch", "play"] as const)[view] ?? "play")
                  : buildNativeBridgeHash("play")
              }
              target="_blank"
              rel="noreferrer"
            >
              {native ? "教学详解" : "3D 教学手算舞台"}
              <ArrowUpRight />
            </a>
          </div>
          <p>
            {spec.modelType} · {spec.numLayers} 层
            {spec.numMtpLayers > 0 ? ` + ${spec.numMtpLayers} 草稿层` : ""}
            {spec.visionConfigOmitted
              ? plan.inputSummary.includeVisionEncoder && plan.visionEncoderLedger?.includedInBudget
                ? " · 含 ViT + EC-Cache"
                : " · 仅文本主干"
              : ""}
            {m.url && (
              <a href={m.url} target="_blank" rel="noreferrer">
                配置 {m.origin.revision?.slice(0, 8)}
                <ArrowUpRight />
              </a>
            )}
          </p>
          <div className="mx-metrics">
            {[
              ["主干参数估算", fmtCount(m.backbone)],
              ["激活参数估算", fmtCount(params.active)],
              ["隐藏维度", spec.hidden],
              ["配置上下文", spec.maxPosition],
            ].map(([label, value]) => (
              <div key={label}>
                {label}
                <b>{value}</b>
              </div>
            ))}
          </div>
          {m.tables > 0 && spec.engram && (
            <p>
              另有 {fmtCount(m.tables)} 个 {spec.engram.kind === "ple" ? "PLE" : "Engram"} 查表参数，挂接在{" "}
              {spec.engram.layerIds.map((i) => `L${i}`).join("、")}。按每项 {spec.engram.dtypeBytes}{" "}
              字节，单份约 {((m.tables * spec.engram.dtypeBytes) / 2 ** 30).toFixed(2)}{" "}
              GiB，实际占用取决于表精度和共享方式。
            </p>
          )}
          <details className="mx-raw" onToggle={(e) => setRawOpen(e.currentTarget.open)}>
            <summary>查看配置字段与估算范围</summary>
            <p>
              图中按逻辑算子展开主干。主干参数量不含独立草稿层和视觉分支。Engram、跨层缓存与稀疏层按配置能确定的部分标注。
            </p>
            {spec.unrecognized.length > 0 && <p>未参与解析的字段　{spec.unrecognized.join("、")}</p>}
            {rawOpen && <pre>{rawJson}</pre>}
          </details>
        </section>
      </aside>
    </div>
  );
}
