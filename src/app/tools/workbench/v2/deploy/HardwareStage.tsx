import { RotateCcw } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { AscendInterconnectTier } from "@/sim/modelspec/deployCards";
import { getWeightPrecisionSpec, WEIGHT_PRECISION_REGISTRY } from "@/sim/modelspec/precisions";
import { capacityVolumes, GIB } from "@/sim/modelspec/workbenchCapacity";
import { buildSmartXpydPatch, buildSyncDecodeFromPrefillPatch } from "@/sim/pareto/a3/pdPoolConfig";
import type { WorkbenchConfigOverrides } from "@/sim/pareto/a3/trace/types";
import {
  type DeploymentDie,
  type DeploymentHost,
  type DeploymentPlanSnapshot,
  defaultDie,
} from "@/sim/pareto/a3/workbenchSnapshots";
import { leaderPath, type Point } from "@/viz2d/workbench/v2/leaderLayout";
import { buildIsolatedPoolPatch, formatPrecisionLabel } from "../../workbenchDeployBridge";
import {
  getLoadedDeploymentScene,
  hasDeploymentSceneLoadFailed,
  hasWebGL2Support,
  preloadDeploymentScene,
} from "../scene/deploymentSceneLoader";
import type { DeploymentScene } from "../scene/mountDeploymentScene";
import { type HbmCausalSegment, toHbmCausalSegment } from "./causalHover";

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;
const CANVAS_ARIA_LABEL = "物理部署三维剖面，拖动旋转，滚轮缩放，左栏按分片选择";

interface Props {
  plan: DeploymentPlanSnapshot;
  selected: DeploymentDie;
  night: boolean;
  causalSegment?: HbmCausalSegment | null;
  onPick: (die: DeploymentDie) => void;
  onPatch?: (patch: WorkbenchConfigOverrides) => void;
}

interface CachedLeaderGeometry {
  readonly visible: boolean;
  readonly start: Point;
  readonly gutter: number;
  readonly legend: {
    readonly top: number;
    readonly left: number;
    readonly right: number;
    readonly height: number;
  } | null;
  readonly drawerBottom: number | null;
  readonly lineEl: SVGPathElement | null;
  readonly tipEl: SVGCircleElement | null;
}

function measureLeaderGeometry(canvas: HTMLCanvasElement): CachedLeaderGeometry | null {
  const root = canvas.closest<HTMLElement>(".wb2-deploy");
  const marker = root?.querySelector("[data-selected-shard]");
  if (!root || !marker) return null;
  const box = root.getBoundingClientRect();
  const shard = marker.getBoundingClientRect();
  const treeRect = root.querySelector<HTMLElement>(".wb2-tree")?.getBoundingClientRect();
  const visible = !treeRect || (shard.bottom > treeRect.top + 4 && shard.top < treeRect.bottom - 4);
  const rawStartY = shard.top + shard.height / 2 - box.top;
  const clampedStartY = treeRect
    ? Math.max(treeRect.top - box.top + 6, Math.min(treeRect.bottom - box.top - 6, rawStartY))
    : rawStartY;
  const start = { x: shard.right - box.left, y: clampedStartY };
  const gutter = (treeRect?.right ?? shard.right) - box.left + 10;
  const legendRect = root.querySelector(".wb2-die-legend")?.getBoundingClientRect();
  const legend = legendRect
    ? {
        top: legendRect.top - box.top,
        left: legendRect.left - box.left,
        right: legendRect.right - box.left,
        height: legendRect.height,
      }
    : null;
  const drawerRect = root.querySelector(".wb2-drawer")?.getBoundingClientRect();
  const drawerBottom = drawerRect ? drawerRect.bottom - box.top : null;
  return {
    visible,
    start,
    gutter,
    legend,
    drawerBottom,
    lineEl: root.querySelector<SVGPathElement>("[data-leader-line]"),
    tipEl: root.querySelector<SVGCircleElement>("[data-leader-end]"),
  };
}

function drawLeaderWithGeometry(geom: CachedLeaderGeometry | null, end: Point) {
  if (!geom) return;
  const { visible, start, gutter, legend, drawerBottom, lineEl, tipEl } = geom;
  if (!visible) {
    lineEl?.setAttribute("d", "");
    tipEl?.setAttribute("visibility", "hidden");
    return;
  }
  let path = leaderPath(start, end, gutter);
  if (legend) {
    const port = Math.max(legend.left + 14, Math.min(legend.right - 14, end.x));
    // Two separate connectors terminate on the left and top borders, never in the copy.
    const entry = { x: legend.left, y: legend.top + Math.min(legend.height / 2, 25) };
    const startPath =
      drawerBottom !== null
        ? `${leaderPath(start, { x: legend.left - 12, y: drawerBottom + 5 }, gutter)} V${entry.y} H${legend.left}`
        : leaderPath(start, entry, gutter);
    path = `${startPath} M${port} ${legend.top} V${legend.top - 12} H${end.x} V${end.y}`;
  }
  lineEl?.setAttribute("d", path);
  tipEl?.setAttribute("visibility", "visible");
  tipEl?.setAttribute("cx", String(end.x));
  tipEl?.setAttribute("cy", String(end.y));
}

function intraNodeInterconnectName(tier: AscendInterconnectTier): string {
  if (tier === "ub-mesh") return "Unified Bus 2.0";
  if (tier === "pcie-duo") return "PCIe";
  return "HCCS";
}

function Elevation({
  host,
  selected,
  causalSegment,
  onPick,
}: Pick<Props, "selected" | "causalSegment" | "onPick"> & { host: DeploymentHost }) {
  return (
    <div className="wb2-elevation" data-causal-segment={causalSegment ?? ""}>
      {host.dies.map((die) => (
        <button
          type="button"
          key={die.key}
          onClick={() => onPick(die)}
          aria-label={`${host.label} Card ${die.cardIndex} Die ${die.dieIndex}`}
          aria-pressed={die.key === selected.key}
        >
          {capacityVolumes(die.capacity).map((v) => {
            const seg = toHbmCausalSegment(v.kind);
            const active = seg !== null && causalSegment === seg;
            const dim = causalSegment != null && seg !== causalSegment;
            return (
              <i
                key={v.kind}
                className={`wb2-${v.kind}`}
                data-causal-active={active ? "true" : undefined}
                data-causal-dim={dim ? "true" : undefined}
                style={{ bottom: `${v.bottom * 100}%`, height: `${v.height * 100}%` }}
              />
            );
          })}
          {die.capacity.physicalOverflow > 0 && (
            <i
              className="wb2-ghost"
              style={{ height: `${(die.capacity.physicalOverflow / die.capacity.hbm) * 100}%` }}
            />
          )}
        </button>
      ))}
    </div>
  );
}

export function HardwareStage({ plan, selected, onPick, onPatch, night, causalSegment = null }: Props) {
  if (
    typeof window !== "undefined" &&
    import.meta.env.MODE !== "test" &&
    hasWebGL2Support() &&
    !getLoadedDeploymentScene() &&
    !hasDeploymentSceneLoadFailed()
  ) {
    throw preloadDeploymentScene().catch(() => null);
  }
  const hardwareRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const scene = useRef<DeploymentScene | null>(null);
  const leaderGeomRef = useRef<CachedLeaderGeometry | null>(null);
  const lastLeaderEndRef = useRef<Point | null>(null);
  const geomDirtyRef = useRef(true);
  const appliedRef = useRef<{
    plan: DeploymentPlanSnapshot;
    night: boolean;
    selectedKey: string;
    causalSegment: HbmCausalSegment | null;
  } | null>(null);
  const [mode, setMode] = useState<"loading" | "webgl" | "fallback">(() => {
    if (typeof window !== "undefined" && (!hasWebGL2Support() || hasDeploymentSceneLoadFailed())) {
      return "fallback";
    }
    return "loading";
  });
  const latest = useRef({ plan, night, onPick, selected, causalSegment });
  latest.current = { plan, night, onPick, selected, causalSegment };

  useIsomorphicLayoutEffect(() => {
    const stageEl = hardwareRef.current;
    if (!stageEl) return;
    const root = stageEl.closest<HTMLElement>(".wb2-deploy");
    const syncDirtyLeader = () => {
      geomDirtyRef.current = true;
      const node = canvasRef.current;
      const end = lastLeaderEndRef.current;
      if (node && end) {
        leaderGeomRef.current = measureLeaderGeometry(node);
        geomDirtyRef.current = false;
        drawLeaderWithGeometry(leaderGeomRef.current, end);
      }
    };
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(syncDirtyLeader) : null;
    if (ro && root) {
      ro.observe(root);
      const treeEl = root.querySelector<HTMLElement>(".wb2-tree");
      if (treeEl) ro.observe(treeEl);
      const controlsEl = root.querySelector<HTMLElement>(".wb2-controls");
      if (controlsEl) ro.observe(controlsEl);
    }
    const mo =
      typeof MutationObserver === "function" && root
        ? new MutationObserver((records) => {
            const relevant = records.some((rec) => {
              const t = rec.target instanceof Element ? rec.target : null;
              return !t || (!t.closest(".wb2-labels") && !t.closest(".wb2-leader"));
            });
            if (relevant) syncDirtyLeader();
          })
        : null;
    if (mo && root) {
      mo.observe(root, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "data-open", "data-docked"],
      });
    }
    const treeEl = root?.querySelector<HTMLElement>(".wb2-tree") ?? null;
    treeEl?.addEventListener("scroll", syncDirtyLeader, { passive: true });
    if (!hasWebGL2Support()) {
      setMode("fallback");
      return () => {
        ro?.disconnect();
        mo?.disconnect();
        treeEl?.removeEventListener("scroll", syncDirtyLeader);
      };
    }
    let stopped = false;
    let mountedCanvas: HTMLCanvasElement | null = null;
    let currentScene: DeploymentScene | null = null;

    const mountWithFactory = (
      factory: typeof import("../scene/mountDeploymentScene").mountDeploymentScene,
    ) => {
      if (stopped) return;
      const node = document.createElement("canvas");
      node.dataset.testid = "wb2-canvas";
      node.setAttribute("aria-label", CANVAS_ARIA_LABEL);
      stageEl.appendChild(node);
      mountedCanvas = node;
      canvasRef.current = node;
      try {
        leaderGeomRef.current = measureLeaderGeometry(node);
        geomDirtyRef.current = false;
        const inst = factory(node, {
          onPick: (die) => latest.current.onPick(die),
          onFrame: (p) => {
            lastLeaderEndRef.current = p;
            if (!leaderGeomRef.current || geomDirtyRef.current) {
              leaderGeomRef.current = measureLeaderGeometry(node);
              geomDirtyRef.current = false;
            }
            drawLeaderWithGeometry(leaderGeomRef.current, p);
          },
          onContext: (ok) => {
            if (!stopped) setMode(ok ? "webgl" : "fallback");
          },
        });
        currentScene = inst;
        scene.current = inst;
        const snap = latest.current;
        inst.update(snap.plan, snap.night);
        inst.select(snap.selected.key);
        inst.highlightSegment?.(snap.causalSegment);
        appliedRef.current = {
          plan: snap.plan,
          night: snap.night,
          selectedKey: snap.selected.key,
          causalSegment: snap.causalSegment,
        };
        inst.flush();
      } catch (error) {
        console.warn("部署舞台已切换至正视图", error);
        currentScene?.dispose();
        currentScene = null;
        if (scene.current) scene.current = null;
        appliedRef.current = null;
        node.remove();
        mountedCanvas = null;
        if (canvasRef.current === node) canvasRef.current = null;
        if (!stopped) setMode("fallback");
      }
    };

    const cachedFactory = getLoadedDeploymentScene();
    if (cachedFactory) {
      mountWithFactory(cachedFactory);
    } else {
      void preloadDeploymentScene()
        .then((factory) => mountWithFactory(factory))
        .catch((error) => {
          if (stopped) return;
          console.warn("部署舞台已切换至正视图", error);
          setMode("fallback");
        });
    }

    return () => {
      stopped = true;
      ro?.disconnect();
      mo?.disconnect();
      treeEl?.removeEventListener("scroll", syncDirtyLeader);
      leaderGeomRef.current = null;
      lastLeaderEndRef.current = null;
      geomDirtyRef.current = true;
      appliedRef.current = null;
      if (scene.current === currentScene) scene.current = null;
      currentScene?.dispose();
      currentScene = null;
      if (mountedCanvas) {
        if (canvasRef.current === mountedCanvas) canvasRef.current = null;
        mountedCanvas.remove();
        mountedCanvas = null;
      }
    };
  }, []);

  useIsomorphicLayoutEffect(() => {
    const inst = scene.current;
    const node = canvasRef.current;
    if (!inst || !node || mode === "fallback") return;
    const prev = appliedRef.current;
    const planOrThemeChanged = !prev || prev.plan !== plan || prev.night !== night;
    const selChanged = !prev || prev.selectedKey !== selected.key;
    const segChanged = !prev || prev.causalSegment !== causalSegment;
    if (!planOrThemeChanged && !selChanged && !segChanged) return;
    geomDirtyRef.current = true;
    if (planOrThemeChanged) inst.update(plan, night);
    if (planOrThemeChanged || selChanged) inst.select(selected.key);
    if (planOrThemeChanged || segChanged) inst.highlightSegment?.(causalSegment);
    appliedRef.current = {
      plan,
      night,
      selectedKey: selected.key,
      causalSegment,
    };
    inst.flush();
  }, [plan, night, selected.key, causalSegment, mode]);
  const pd = plan.config.topology === "pd";
  const single = plan.hosts.length === 1;
  const host = plan.hosts.find((h) => h.id === selected.physicalHostId)!;
  const links = plan.links.some((l) => l.from === host.id || l.to === host.id);
  return (
    <div
      ref={hardwareRef}
      className="wb2-hardware"
      data-testid="wb2-hardware"
      data-mode={mode}
      data-single={single}
      data-links={plan.links.length}
    >
      {plan.report.roles.map((role) => {
        const hosts = plan.hosts.filter((h) => h.role === role);
        const cross = plan.links.some((l) => hosts.some((h) => h.id === l.from));
        const ep = role.enableEp ? `EP${role.plan.inputSummary.epWorldSize}` : "无 EP";
        const cardCount = hosts.reduce((s, h) => s + new Set(h.dies.map((d) => d.cardIndex)).size, 0);
        const title =
          role.role === "prefill" ? "Prefill 池" : role.role === "decode" ? "Decode 池" : "混部实例";
        const repHost = hosts[0];
        const repDie = repHost ? defaultDie(repHost) : undefined;
        const otherHost = plan.hosts.find((h) => h.role !== role);
        const otherDie = otherHost ? defaultDie(otherHost) : undefined;
        const weightPct = repDie ? Math.round((repDie.capacity.weight / repDie.capacity.hbm) * 100) : 0;
        const kvRatio =
          repDie && otherDie && otherDie.capacity.kv > 0 ? repDie.capacity.kv / otherDie.capacity.kv : 1;
        const firstMoeLayer = plan.report.model.spec.layers.find((l) => l.mlp.kind === "moe");
        const baseExperts = firstMoeLayer?.mlp.kind === "moe" ? firstMoeLayer.mlp.numExperts : 0;
        const numExperts =
          baseExperts > 0 && role.enableEp && role.plan.inputSummary.enableEplb
            ? baseExperts + (role.plan.inputSummary.numRedundantExperts ?? 0)
            : baseExperts;
        const epWorld = role.enableEp ? role.plan.inputSummary.epWorldSize : 0;
        const expPerDie = numExperts > 0 && epWorld > 0 ? Math.ceil(numExperts / epWorld) : 0;
        const instanceDies = role.nodesPerInstance * (repHost?.dies.length ?? 0);
        const repKvGiB = repDie ? (repDie.capacity.kv / GIB).toFixed(1) : "0.0";
        const isDecodeRole = role.role === "decode";
        const isPrefillRole = role.role === "prefill";
        const poolPrecision = role.plan.inputSummary.weightPrecision;
        const poolFamily = role.plan.card.family;
        const poolPrecisions = WEIGHT_PRECISION_REGISTRY.filter((s) =>
          (s.allowedFamilies as readonly string[]).includes(poolFamily),
        ).map((s) => s.id);
        const precisionChoices = poolPrecisions.includes(poolPrecision)
          ? poolPrecisions
          : [poolPrecision, ...poolPrecisions];
        const tpChoices = [...new Set([1, 2, 4, 8, 16, role.tpSize])].sort((a, b) => a - b);
        const dpChoices = [...new Set([1, 2, 4, role.dpSize])].sort((a, b) => a - b);
        const instChoices = [...new Set([1, 2, 3, 4, role.instanceCount])].sort((a, b) => a - b);
        const poolRoleKey = isDecodeRole ? "decode" : "prefill";
        const poolPcp = isDecodeRole
          ? (plan.config.decodePcpSize ?? plan.config.pcpSize)
          : plan.config.pcpSize;
        return (
          <section key={role.role} className={`wb2-host-group is-${role.role}`} data-linked={cross}>
            <div className="wb2-host-group-head">
              <h3>
                {title} （{role.instanceCount} 实例 · {hosts.length} 台 {cardCount} 卡
                {single ? ` · ${host.dies.length} Ranks` : cross ? ` · RoCE ${ep}` : ""}）
              </h3>
              {pd && onPatch && (isPrefillRole || isDecodeRole) && (
                <fieldset
                  className="wb2-pool-inline-bar"
                  data-testid={`wb2-pool-inline-${role.role}`}
                  aria-label={`${title}独立参数`}
                >
                  <select
                    aria-label={`${title}实例数`}
                    value={role.instanceCount}
                    onChange={(e) =>
                      onPatch(
                        buildIsolatedPoolPatch(plan.report, poolRoleKey, {
                          instanceCount: Number(e.target.value),
                        }),
                      )
                    }
                  >
                    {instChoices.map((n) => (
                      <option key={n} value={n}>
                        {n}
                        {isDecodeRole ? "D" : "P"}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label={`${title} TP`}
                    value={role.tpSize}
                    onChange={(e) =>
                      onPatch(
                        buildIsolatedPoolPatch(plan.report, poolRoleKey, { tpSize: Number(e.target.value) }),
                      )
                    }
                  >
                    {tpChoices.map((n) => (
                      <option
                        key={n}
                        value={n}
                        disabled={n !== role.tpSize && n * role.dpSize * poolPcp * role.ppSize > 128}
                      >
                        TP{n}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label={`${title} DP`}
                    value={role.dpSize}
                    onChange={(e) =>
                      onPatch(
                        buildIsolatedPoolPatch(plan.report, poolRoleKey, { dpSize: Number(e.target.value) }),
                      )
                    }
                  >
                    {dpChoices.map((n) => (
                      <option
                        key={n}
                        value={n}
                        disabled={n !== role.dpSize && role.tpSize * n * poolPcp * role.ppSize > 128}
                      >
                        DP{n}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label={`${title}精度`}
                    value={poolPrecision}
                    onChange={(e) =>
                      onPatch(
                        buildIsolatedPoolPatch(plan.report, poolRoleKey, {
                          weightPrecision: e.target.value as typeof poolPrecision,
                        }),
                      )
                    }
                  >
                    {precisionChoices.map((p) => (
                      <option key={p} value={p}>
                        {getWeightPrecisionSpec(p)?.shortLabel ??
                          formatPrecisionLabel(p).replace(" Dynamic", "")}
                      </option>
                    ))}
                  </select>
                  {isDecodeRole && (
                    <>
                      <button
                        type="button"
                        className="wb2-pool-chip-btn"
                        data-testid="wb2-inline-sync-p"
                        title="从 Prefill 同步机型、精度与并行度至 Decode 池"
                        onClick={() => onPatch(buildSyncDecodeFromPrefillPatch(plan.report))}
                      >
                        同步 P
                      </button>
                      <button
                        type="button"
                        className="wb2-pool-chip-btn is-accent"
                        data-testid="wb2-inline-smart-xpyd"
                        title="自动推荐非对称 xPyD 最佳算力/KV 组合"
                        onClick={() => onPatch(buildSmartXpydPatch(plan.report))}
                      >
                        智能 xPyD
                      </button>
                    </>
                  )}
                </fieldset>
              )}
            </div>
            <div
              className="wb2-slots"
              data-size={hosts.length}
              style={{
                gridTemplateColumns:
                  "repeat(" +
                  (hosts.length < 3 ? 1 : Math.ceil(Math.sqrt(hosts.length))) +
                  ", minmax(0,1fr))",
              }}
            >
              {hosts.map((h) => (
                <div key={h.id} className="wb2-slot">
                  {!single && (
                    <button
                      type="button"
                      className="wb2-host-title"
                      aria-pressed={host.id === h.id}
                      onClick={() => onPick(defaultDie(h))}
                    >
                      {role.role === "prefill" ? "Prefill" : role.role === "decode" ? "Decode" : "混部"}{" "}
                      {h.label}
                      {role.nodesPerInstance > 1
                        ? ` · Node ${h.nodeIndex}`
                        : `（${new Set(h.dies.map((d) => d.cardIndex)).size}×NPU · ${h.dies.length} Die）`}
                    </button>
                  )}
                  <div data-host={h.id}>
                    {mode === "fallback" && (
                      <Elevation host={h} selected={selected} causalSegment={causalSegment} onPick={onPick} />
                    )}
                  </div>
                </div>
              ))}
            </div>
            {!single && (
              <>
                <div className="wb2-interconnect">
                  {(() => {
                    const busLabel = intraNodeInterconnectName(role.plan.card.interconnectTier);
                    return cross
                      ? `机内 ${busLabel} + 跨机 RoCE ${ep}`
                      : `机内 ${busLabel} · ` +
                          (role.instanceCount > 1 ? `单机 ${instanceDies} 芯独立切分 ` : "") +
                          `(TP${role.tpSize} / ${ep})`;
                  })()}
                </div>
                {pd && repDie && (
                  <div className={`wb2-pool-insight is-${role.role}`}>
                    {role.role === "prefill" ? (
                      expPerDie > 0 ? (
                        <>
                          <strong>
                            每芯装 {expPerDie} 专家 → 权重占 {weightPct}%（
                            {weightPct >= 55 ? "黄高蓝薄" : "权重均衡"}）
                          </strong>
                          ，专职并行预填、算完即移交 KV
                        </>
                      ) : (
                        <>
                          <strong>
                            权重占 {weightPct}%（可用 KV {repKvGiB} GiB）
                          </strong>
                          ，专职并行预填、算完即移交 KV
                        </>
                      )
                    ) : cross && expPerDie > 0 && kvRatio > 1.2 ? (
                      <>
                        <strong>
                          跨 {role.nodesPerInstance} 机 {instanceDies} 芯平摊 {numExperts} 专家 → 权重降至{" "}
                          {weightPct}%（黄矮蓝高）
                        </strong>
                        ，腾出 <strong>{kvRatio.toFixed(1)}× KV</strong> 扛并发吐词
                      </>
                    ) : expPerDie > 0 ? (
                      <>
                        <strong>
                          每芯装 {expPerDie} 专家 → 权重占 {weightPct}%（{role.instanceCount} 实例并行）
                        </strong>
                        ，可用 KV {repKvGiB} GiB 专职流式吐词
                      </>
                    ) : (
                      <>
                        <strong>
                          权重占 {weightPct}%（{role.instanceCount} 实例并行）
                        </strong>
                        ，可用 KV {repKvGiB} GiB 专职流式吐词
                      </>
                    )}
                  </div>
                )}
              </>
            )}
          </section>
        );
      })}
      {plan.hosts.map((h) => (
        <div className="wb2-labels" key={h.id} data-card-labels={h.id} hidden={h.id !== host.id}>
          {[...new Set(h.dies.map((d) => d.cardIndex))].map((card) => {
            const active = host.id === h.id && selected.cardIndex === card;
            return (
              <span data-card={card} key={card} data-active={active}>
                {single ? `Card ${card}` : `C${card}`}
              </span>
            );
          })}
          {single &&
            h.dies.map((d) => (
              <span key={d.key} data-die-key={d.key} data-die-index={d.dieIndex}>
                <em className="wb2-die-full">
                  Die
                  <br />
                  {d.dieIndex}
                </em>
                <em className="wb2-die-short">D{d.dieIndex}</em>
              </span>
            ))}
        </div>
      ))}
      {single && (
        <div className="wb2-die-legend">
          <strong>
            物理卡 Card {selected.cardIndex} ·{" "}
            {host.role.plan.card.diesPerPhysicalCard === 2 ? "双 Die" : "单 Die"} 展开
          </strong>
          <div>
            {host.dies
              .filter((d) => d.cardIndex === selected.cardIndex)
              .map((d) => (
                <button
                  key={d.key}
                  type="button"
                  onClick={() => onPick(d)}
                  aria-pressed={d.key === selected.key}
                >
                  Die {d.dieIndex} → Rank {d.rank}（TP{d.memory.tp}
                  {d.epGroupId ? ` · EP${d.memory.ep}` : ""} · {d.memory.hbmGiB.toFixed(1)} GiB）
                </button>
              ))}
          </div>
        </div>
      )}
      <div className="wb2-controls">
        {mode === "webgl" ? (
          <button type="button" onClick={() => scene.current?.reset()}>
            <RotateCcw size={13} /> 复位视角
          </button>
        ) : mode === "fallback" ? (
          "正视图 · WebGL 不可用"
        ) : null}
      </div>
      <span className="wb2-sr" aria-live="polite">
        {pd ? host.label : "混部"} · Rank {selected.rank}
        {links ? " · 跨机互联" : ""}
      </span>
    </div>
  );
}
