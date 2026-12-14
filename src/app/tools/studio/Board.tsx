import { ChartNoAxesColumn, CircuitBoard, ExternalLink, Minus, Network, Plus, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router";
import { type MountedExperience, mountHardwareExperience } from "../../../../experiences/hardware";
import { getTheme, subscribeTheme } from "../../../design/theme";
import type { DeployPlanReport } from "../../../sim/modelspec/deployCalculator";
import { rankLocation } from "../../../sim/modelspec/placement";
import type { hardwareDeployment } from "./hardware";
import { allocation } from "./plan";
import { studioSessionKey } from "./session";

type Level = number | "cluster" | "pd-overview";
const layers = [
  ["placement", "卡位", CircuitBoard],
  ["memory", "显存", ChartNoAxesColumn],
  ["communication", "通信", Network],
] as const;
type Layer = (typeof layers)[number][0];

interface Props {
  plan: DeployPlanReport;
  deployment: ReturnType<typeof hardwareDeployment>;
  rank: number;
  select: (rank: number) => void;
  switchPool: (index: number) => void;
}

export default function Board(props: Props) {
  const [attempt, retry] = useState(0);
  return <BoardViewer key={attempt} {...props} reload={() => retry((n) => n + 1)} />;
}
function BoardViewer({ deployment, rank, select, switchPool, plan, reload }: Props & { reload: () => void }) {
  const location = useLocation();
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<MountedExperience | null>(null);
  const [mode, setMode] = useState<"wait" | "ready" | "flat">("wait");
  const [layer, setLayer] = useState<Layer>("memory");
  const [groups, setGroups] = useState<string[]>([]);
  const [level, setLevel] = useState<Level>(2);
  const levelRef = useRef<Level>(2);
  levelRef.current = level;
  const current = useRef({ deployment, rank, select, switchPool });
  current.current = { deployment, rank, select, switchPool };
  const available = !!deployment;

  useEffect(() => {
    const container = host.current;
    if (!available || !container) return;
    let alive = true;
    let unsubscribe: (() => void) | undefined;
    setMode("wait");
    setLevel(2);
    setLayer("memory");
    // Defer initialization until the effect survives StrictMode's setup/cleanup pair.
    void Promise.resolve()
      .then(async () => {
        const initial = current.current;
        if (!alive || !initial.deployment) return;
        const viewer = await mountHardwareExperience(container, {
          viewId: "hardware",
          baseUrl: import.meta.env.BASE_URL,
          params: initial.deployment.params,
          theme: getTheme(),
          embedded: true,
          onRank: (n) => {
            if (alive) current.current.select(n);
          },
          onGroups: (names) => {
            if (alive) setGroups(names);
          },
          onLevel: (id) => {
            if (alive) setLevel(id);
          },
          onPool: (role) => {
            if (alive) current.current.switchPool(role === "decode" ? 1 : 0);
          },
          onModelError: () => {
            if (alive) setMode("flat");
          },
          onReady: () => {
            if (alive) setMode("ready");
          },
        });
        if (!alive) {
          viewer.dispose();
          return;
        }
        api.current = viewer;
        viewer.setDeploymentLayer("memory");
        unsubscribe = subscribeTheme(() => viewer.setTheme?.(getTheme()));
        if (!viewer.updateDeployment(current.current.deployment!.params, current.current.rank))
          setMode("flat");
      })
      .catch(() => {
        if (alive) setMode("flat");
      });
    return () => {
      alive = false;
      unsubscribe?.();
      api.current?.dispose();
      api.current = null;
    };
  }, [available]);
  useEffect(() => {
    if (!deployment || !api.current) return;
    if (!api.current.updateDeployment(deployment.params, current.current.rank)) {
      setMode("flat");
      return;
    }
    const curLevel = levelRef.current;
    if ((curLevel === "pd-overview" || curLevel === "cluster") && curLevel !== deployment.macro) {
      api.current.showLevel(deployment.macro ?? 2);
    }
  }, [deployment]);
  useEffect(() => {
    api.current?.selectRank(rank);
  }, [rank]);
  if (!deployment)
    return (
      <p className="st-loading" data-testid="calc-open-3d-hardware-cap-notice">
        超出硬件视图的 Rank 范围，可在下方逐节点查看分配。
      </p>
    );
  const slot = rankLocation(plan, rank);
  const memory = allocation(plan, rank);
  const { macro } = deployment;
  const levelLabels = ["机柜", "整机", "算力板", "NPU 模组", "封装晶粒"] as const;
  const poolParam = deployment.params.get("pool");
  const poolName = poolParam === "decode" ? "Decode" : poolParam === "prefill" ? "Prefill" : null;
  const nodeId = String(slot.node).padStart(2, "0");
  const nodeLabel =
    poolParam === "decode" ? `D ${nodeId}` : poolParam === "prefill" ? `P ${nodeId}` : `节点 ${nodeId}`;
  const chipName = plan.card.family === "310P" ? "Chip" : "Die";
  const crumbParts =
    level === "pd-overview"
      ? ["双池总览", poolName ?? "Prefill", nodeLabel, `R${rank}`]
      : level === "cluster"
        ? ["集群总览", nodeLabel, `R${rank}`]
        : level === 0 || level === 1
          ? [levelLabels[level], ...(poolName ? [poolName] : []), nodeLabel, `R${rank}`]
          : [
              levelLabels[level] ?? "算力板",
              ...(poolName ? [poolName] : []),
              nodeLabel,
              `卡 ${slot.card}`,
              ...(plan.card.diesPerPhysicalCard > 1 ? [`${chipName} ${slot.die}`] : []),
              `R${rank}`,
            ];
  return (
    <>
      <div
        ref={host}
        className="st-board"
        aria-hidden={mode !== "ready" || undefined}
        inert={mode !== "ready"}
        data-mode={mode}
        data-level={level}
        data-layer={layer}
        data-testid="hardware-workspace"
      />
      {mode !== "ready" && (
        <div className="st-board-status">
          <CircuitBoard aria-hidden="true" />
          <strong>
            R{rank} · 卡 {slot.card}
            {plan.card.diesPerPhysicalCard > 1 ? ` / Die ${slot.die}` : ""}
          </strong>
          <span role="status">
            {mode === "wait" ? "正在载入硬件模型…" : "无法载入 3D 视图，下方仍可切换 Rank"}
          </span>
          {mode === "flat" && (
            <button className="mc-btn" type="button" onClick={reload}>
              重试载入硬件
            </button>
          )}
        </div>
      )}
      <div className="st-rotate">
        {macro && (
          <button
            type="button"
            className="st-macro-btn"
            data-active={level === macro || undefined}
            disabled={mode !== "ready"}
            onClick={() => api.current?.showLevel(level === macro ? 2 : macro)}
          >
            {level === macro ? "返回算力板" : macro === "pd-overview" ? "双池总览" : "集群总览"}
          </button>
        )}
        <select
          aria-label="硬件层级"
          value={level}
          disabled={mode !== "ready"}
          onChange={(e) => {
            const v = e.target.value;
            api.current?.showLevel(v === "cluster" || v === "pd-overview" ? v : Number(v));
          }}
        >
          {macro && <option value={macro}>{macro === "cluster" ? "集群" : "双池拓扑"}</option>}
          {["机柜", "整机", "算力板", "NPU 模组", "封装晶粒"].map((label, i) => (
            <option key={label} value={i}>
              {label}
            </option>
          ))}
        </select>
        <Link
          title="在硬件模块打开部署方案"
          aria-label="在硬件模块打开部署方案"
          data-testid="calc-open-3d-hardware"
          to={deployment.href.slice(1) + "&rank=" + rank}
          state={{ studioSession: studioSessionKey(location) }}
        >
          <ExternalLink />
        </Link>
      </div>
      {mode === "ready" && (
        <>
          <div className="st-board-crumb" aria-live="polite">
            {crumbParts.join(" / ")}
          </div>
          <div className="st-zoom">
            <button type="button" title="放大" onClick={() => api.current?.zoom(1.15)}>
              <Plus />
            </button>
            <button type="button" title="缩小" onClick={() => api.current?.zoom(0.87)}>
              <Minus />
            </button>
            <button type="button" title="复位视角" onClick={() => api.current?.resetView()}>
              <RotateCcw />
            </button>
          </div>
          {level === 2 && (
            <div className="st-layer-picker">
              {layer === "memory" && (
                <div className="st-legend">
                  {memory.sections.map((section, i) => (
                    <span key={section.name}>
                      <i style={{ background: section.color }} />
                      {["权重", "运行时", "KV 池", "预留"][i]}
                    </span>
                  ))}
                  {(memory.over > 0 || plan.headroomStatus === "overflow") && (
                    <span className="st-overflow-key">
                      <i />
                      超额示意
                    </span>
                  )}
                </div>
              )}
              {layer === "communication" && (
                <div className="st-legend">
                  {groups.map((g) => (
                    <span key={g}>
                      <i data-arc={g} />
                      {g.toUpperCase()}
                    </span>
                  ))}
                  <span>{groups.length ? "本节点组内示意连线" : "本节点没有组内连线"}</span>
                </div>
              )}
              <fieldset className="st-layer-toggle" aria-label="硬件图层">
                {layers.map(([id, name, Icon]) => (
                  <button
                    type="button"
                    key={id}
                    aria-pressed={layer === id}
                    onClick={() => {
                      setLayer(id);
                      api.current?.setDeploymentLayer(id);
                    }}
                  >
                    <Icon />
                    {name}
                  </button>
                ))}
              </fieldset>
            </div>
          )}
        </>
      )}
    </>
  );
}
