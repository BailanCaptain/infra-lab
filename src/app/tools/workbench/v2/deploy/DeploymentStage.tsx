import { ArrowRight, Box, ChevronDown, ChevronLeft, TriangleAlert } from "lucide-react";
import { type RefObject, useMemo, useState } from "react";
import { Link } from "react-router";
import { DUAL_DECODE, defaultDie, deploymentSnapshot, LARGE_EP } from "@/sim/pareto/a3/workbenchSnapshots";
import type { WorkbenchConfigOverrides, WorkbenchDeploymentReport } from "@/sim/pareto/a3/workbenchTrace";
import type { DeploymentPrescriptionV25 } from "@/sim/pareto/a3/workbenchV25Contracts";
import type { ToolsBackTarget } from "../../../workbenchHandoffStore";
import { buildNativeHardwareOverlayParams, formatPrecisionLabel } from "../../workbenchSimBridge";
import { type ExperimentActions, ExperimentMenu } from "../ExperimentMenu";
import { LoadControl, type LoadProps } from "../LoadControl";
import { HardwareStage } from "./HardwareStage";
import { HbmCapacityRuler } from "./HbmCapacityRuler";
import { ModelImportDrawer, type ModelSelection } from "./ModelImportDrawer";
import { ModelParallelTree } from "./ModelParallelTree";

interface Props extends LoadProps {
  backTarget?: ToolsBackTarget;
  preserveParams?: URLSearchParams;
  connectorNote?: string | null;
  experiment: ExperimentActions;
  drawer: boolean;
  open: (show: boolean) => void;
  report: WorkbenchDeploymentReport;
  night: boolean;
  canRun: boolean;
  calibrated: boolean;
  needsConsent: boolean;
  conditional: boolean;
  hasDraft: boolean;
  baselineChallenge: boolean;
  trigger: RefObject<HTMLButtonElement | null>;
  prescriptions: readonly DeploymentPrescriptionV25[];
  onSelectPrescription: (rx: DeploymentPrescriptionV25) => void;
  onPatch: (patch: WorkbenchConfigOverrides) => void;
  onImport: (input: ModelSelection) => void;
  onSettings: () => void;
  onEnter: () => void;
  onAccept: () => void;
  onRevert: () => void;
  onPromote: () => void;
}

export function DeploymentStage(props: Props) {
  const { report, night, onSettings, onPatch, onEnter, calibrated, canRun } = props;
  const plan = useMemo(() => deploymentSnapshot(report, props.load), [report, props.load]);
  const [key, select] = useState("");
  const { drawer, open } = props;
  const c = plan.config;
  const pd = c.topology === "pd";
  const host = plan.hosts.find((h) => h.dies.some((d) => d.key === key)) ?? plan.hosts[0];
  const selected = host && (host.dies.find((d) => d.key === key) ?? defaultDie(host));
  const other = plan.hosts.find((h) => h.role !== host?.role);
  const block = !report.canBoot;
  const blocked = !canRun && !calibrated;
  const prefillRole = report.roles.find((r) => r.role === "prefill");
  const decode = report.roles.find((r) => r.role === "decode");
  const prefillInstanceCount = prefillRole?.instanceCount ?? c.prefillInstances;
  const decodeInstanceCount = decode?.instanceCount ?? c.decodeInstances;
  const hardware3dQuery = useMemo(
    () => buildNativeHardwareOverlayParams(report, { preserveParams: props.preserveParams }),
    [report, props.preserveParams],
  );
  const dMode =
    decode?.nodesPerInstance === 2 && decode.enableEp && decode.plan.inputSummary.epWorldSize === 32
      ? decode.tpSize === 8
        ? "dp4"
        : "dp2"
      : decode?.instanceCount === 2 && decode.tpSize === 16 && decode.dpSize === 1 && decode.enableEp
        ? "dual"
        : "custom";
  const kv = report.kvCapacity;
  const count = new Set(plan.hosts.flatMap((h) => h.dies.map((d) => `${h.id}:${d.cardIndex}`))).size;
  const card = host?.role.plan.card.name.split(" (")[0];
  const preview = props.hasDraft;
  const withDrawer = drawer && plan.hosts.length === 1;
  const precisionPresets = ["bf16", "w8a8_dynamic", "w4a8"] as const;
  const precisionOptions: (typeof c.weightPrecision)[] = (precisionPresets as readonly string[]).includes(
    c.weightPrecision,
  )
    ? [...precisionPresets]
    : [c.weightPrecision, ...precisionPresets];
  const maxLenPresets = [8192, 16384, 32768, 65536, 131072];
  const maxLenOptions = maxLenPresets.includes(c.maxModelLen)
    ? maxLenPresets
    : [...maxLenPresets, c.maxModelLen].sort((a, b) => a - b);
  const memUtilPresets = [0.85, 0.9, 0.92, 0.95];
  const memUtilOptions = memUtilPresets.some((v) => Math.abs(v - c.gpuMemoryUtilization) < 1e-4)
    ? memUtilPresets
    : [...memUtilPresets, c.gpuMemoryUtilization].sort((a, b) => a - b);
  const status = props.needsConsent
    ? "需确认紧预算风险"
    : block
      ? "部署受阻 · 需先修复"
      : blocked
        ? report.blockerKind === "unsupported-clock"
          ? "静态估算 · 时钟未标定"
          : "运行受阻 · 需调整配置"
        : "进入运行与性能";
  return (
    <section className="wb2" data-night={night} data-testid="wb2-deployment" aria-label="物理部署">
      <header className="wb2-bar" data-testid="wb25-workbench-bar">
        <div className="wb2-brand">
          {props.backTarget?.fromPage && (
            <Link
              className="wb2-back-link"
              to={{ pathname: props.backTarget.pathname, hash: props.backTarget.hash }}
              aria-label="返回章节"
              title={`返回 ${props.backTarget.fromPage}`}
              data-testid="wb2-back-to-wiki"
            >
              <ChevronLeft size={15} />
              <span>返回章节</span>
            </Link>
          )}
          <Box size={23} strokeWidth={1.45} />
          infra-lab · 推理工作台
          <ExperimentMenu actions={props.experiment} label={pd ? "双池部署" : "单机混部"} />
          {props.conditional ? (
            <small data-testid="wb25-conditional-sim-badge">条件仿真</small>
          ) : (
            <small>推演估算</small>
          )}
        </div>
        <nav data-testid="wb25-stage-tabs" aria-label="工作台视图">
          <button type="button" aria-current="page" data-testid="wb25-tab-deploy" onClick={() => open(false)}>
            01 物理部署
          </button>
          <button type="button" disabled={blocked} onClick={onEnter} data-testid="wb25-tab-live">
            02 运行与性能
          </button>
        </nav>
        <button
          type="button"
          data-testid="wb25-enter-live-btn"
          className="wb2-enter"
          disabled={blocked}
          onClick={onEnter}
        >
          {blocked && <TriangleAlert size={16} />}
          {status}
          {!blocked && <ArrowRight size={15} />}
        </button>
      </header>
      <div className="wb2-summary">
        <button type="button" data-testid="wb2-model" aria-expanded={drawer} onClick={() => open(!drawer)}>
          <span className="wb2-long">模型 · </span>
          {report.model.displayName}（{report.model.spec.numLayers} 层{report.model.isMoe ? " MoE" : ""}）
          <ChevronDown size={13} />
        </button>
        <button type="button" ref={props.trigger} data-testid="wb25-open-settings" onClick={onSettings}>
          {card?.endsWith(" A3") ? (
            <>
              <span className="wb2-long">{card.slice(0, -2)}</span>A3
            </>
          ) : (
            card
          )}{" "}
          · {plan.hosts.length} 台 {count} 卡 / {report.rankBindings.length} Die
          <ChevronDown size={13} className="wb2-caret" aria-hidden="true" />
        </button>
        {hardware3dQuery && (
          <Link
            className="wb2-back-link"
            to={`/hardware?${hardware3dQuery}`}
            data-testid="wb2-open-3d-hardware"
            title="在 3D 硬件装机视图中查看当前物理部署拓扑"
          >
            3D 硬件装机视图 ↗
          </Link>
        )}
        <div className="wb2-toggle">
          <button
            type="button"
            data-testid="wb2-mixed"
            aria-pressed={!pd}
            onClick={() => {
              if (pd) onPatch({ topology: "mixed", instanceCount: 1 });
            }}
          >
            单机混部
          </button>
          <button
            type="button"
            data-testid="wb2-pd"
            aria-pressed={pd}
            onClick={() => {
              if (!pd) onPatch({ topology: "pd", prefillInstances: 3, ...LARGE_EP });
            }}
          >
            P/D 分离
            {pd ? ` ${prefillInstanceCount}P+${decodeInstanceCount}D` : ""}
          </button>
        </div>
        {pd && props.connectorNote && (
          <span
            className="wb2-check"
            data-testid="wb2-connector-note"
            title={`链接指定 KV Connector：${props.connectorNote}`}
          >
            KV 连接器 · {props.connectorNote}
          </span>
        )}
        {pd && (
          <select
            aria-label="Decode 并行方案"
            value={dMode}
            onChange={(e) =>
              onPatch(
                e.target.value === "dual"
                  ? DUAL_DECODE
                  : e.target.value === "dp4"
                    ? { ...LARGE_EP, decodeTpSize: 8, decodeDpSize: 4, decodeDpLocalSize: 2 }
                    : LARGE_EP,
              )
            }
          >
            {dMode === "custom" && <option value="custom">自定义 D 池</option>}
            <option value="dp2">跨机 DP2 · TP16 · EP32</option>
            <option value="dp4">跨机 DP4 · TP8 · EP32</option>
            <option value="dual">双实例 TP16 · EP16</option>
          </select>
        )}
        <select
          aria-label="权重量化"
          value={c.weightPrecision}
          onChange={(e) => onPatch({ weightPrecision: e.target.value as typeof c.weightPrecision })}
        >
          {precisionOptions.map((p) => (
            <option key={p} value={p}>
              量化 · {formatPrecisionLabel(p).replace(" Dynamic", "")}
            </option>
          ))}
        </select>
        <select
          aria-label="最大上下文长度"
          value={c.maxModelLen}
          onChange={(e) => onPatch({ maxModelLen: Number(e.target.value) })}
        >
          {maxLenOptions.map((n) => (
            <option key={n} value={n}>
              max_model_len · {n.toLocaleString("en-US")}
            </option>
          ))}
        </select>
        <select
          aria-label="显存比例"
          value={
            memUtilOptions.find((v) => Math.abs(v - c.gpuMemoryUtilization) < 1e-4) ?? c.gpuMemoryUtilization
          }
          onChange={(e) => onPatch({ gpuMemoryUtilization: Number(e.target.value) })}
        >
          {memUtilOptions.map((v) => (
            <option key={v} value={v}>
              显存比例 · {v.toFixed(2)}
            </option>
          ))}
        </select>
        <LoadControl load={c.load} onLoad={props.onLoad} custom={props.custom} />
      </div>
      {host && selected ? (
        <div className="wb2-deploy" data-testid="wb2-deploy">
          <ModelParallelTree plan={plan} selected={selected} onPick={(die) => select(die.key)} />
          <div className="wb2-stage" data-docked={withDrawer}>
            {drawer && (
              <ModelImportDrawer
                report={report}
                onClose={() => open(false)}
                onSettings={onSettings}
                onImport={(input) => {
                  select("");
                  props.onImport(input);
                }}
              />
            )}
            <HardwareStage plan={plan} selected={selected} onPick={(die) => select(die.key)} night={night} />
          </div>
          <svg className="wb2-leader" aria-hidden="true">
            <path data-leader-line="" />
            <circle r="3.5" cx="-20" data-leader-end="" />
          </svg>
          <section className="wb2-capacity" aria-label="HBM 容量核算">
            <h2>
              单 Die {selected.memory.hbmGiB.toFixed(1)} GiB HBM 显存分配与
              {block ? " OOM 阻断体检" : "容量核算"}
            </h2>
            <HbmCapacityRuler host={host} die={selected} />
            {other && <HbmCapacityRuler host={other} die={defaultDie(other)} compare />}
            <div className="wb2-foot" data-warn={block || props.needsConsent} role="status">
              {props.baselineChallenge ? (
                <>
                  <span>
                    KV {kv.usableBlocksPerDpLane} 块 [{kv.usableBlocksRange.join(", ")}] / 需{" "}
                    {kv.blocksNeededForMaxModelLen} 块
                    {kv.singleSeqBlockDeficit > 0
                      ? " · 缺 " +
                        kv.singleSeqBlockDeficit +
                        " 块 · " +
                        kv.singleSeqGiBDeficit.toFixed(3) +
                        " GiB"
                      : ""}
                  </span>
                  {props.prescriptions.map((rx) => (
                    <button
                      type="button"
                      data-testid={`wb25-rx-${rx.id}`}
                      key={rx.id}
                      disabled={!rx.enabled}
                      title={rx.disabledReason ?? rx.changeSummary}
                      onClick={() => props.onSelectPrescription(rx)}
                    >
                      {rx.label}
                    </button>
                  ))}
                </>
              ) : block ? (
                <>
                  <strong title={report.blockerHeadline ?? ""}>
                    {report.blockerKind === "boot-config"
                      ? report.blockerHeadline
                      : "部署受阻 · HBM 容量不足，需调整配置"}
                  </strong>
                  {c.weightPrecision === "bf16" && (
                    <button
                      type="button"
                      data-testid="wb2-repair"
                      onClick={() => onPatch({ weightPrecision: "w8a8_dynamic" })}
                    >
                      预览修复 · 切为 W8A8
                    </button>
                  )}
                  {!pd && report.model.isMoe && (
                    <button
                      type="button"
                      onClick={() =>
                        onPatch({
                          topology: "pd",
                          prefillInstances: 1,
                          ...LARGE_EP,
                          dpSize: 2,
                          dpLocalSize: 1,
                          enableEp: true,
                        })
                      }
                    >
                      预览跨机分片
                    </button>
                  )}
                </>
              ) : (
                <>
                  <div className="wb2-legend">
                    <i className="wb2-weight" />
                    常驻权重
                    <i className="wb2-runtime" />
                    运行时
                    <i className="wb2-kv" />
                    可用 KV
                    <i className="wb2-reserve" />
                    预算外预留
                  </div>
                  <span className="wb2-check">
                    {calibrated
                      ? "跨机 EP32 仅静态估算 · 进入运行时切至双 EP16"
                      : props.needsConsent
                        ? "预算紧张，需确认启动风险"
                        : canRun
                          ? "静态预检通过 · 各 Rank 显存预算满足"
                          : (report.blockerHeadline ?? "当前模型仅支持静态估算")}
                  </span>
                </>
              )}
              {props.needsConsent && (
                <button type="button" data-testid="wb25-accept-tight-budget-btn" onClick={props.onAccept}>
                  确认紧预算风险
                </button>
              )}
              {preview && (
                <div data-testid="wb25-ab-switch" className="wb2-actions">
                  <button type="button" data-testid="wb25-revert-b" onClick={props.onRevert}>
                    还原
                  </button>
                  <button type="button" data-testid="wb25-promote-b" onClick={props.onPromote}>
                    应用预览
                  </button>
                </div>
              )}
            </div>
          </section>
        </div>
      ) : (
        <div role="alert">
          {report.blockerHeadline}
          <button type="button" onClick={onSettings}>
            修复配置
          </button>
        </div>
      )}
    </section>
  );
}
