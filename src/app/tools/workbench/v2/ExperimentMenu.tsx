import "../../../../design/workbench-v2-controls.css";
import { ChartColumn, ChevronDown, FileInput, Package, Save, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Measurement } from "@/sim/pareto/a3/aisBenchReconcile";
import type { RuntimeLoad } from "@/sim/pareto/a3/workbenchSnapshots";
import type { WorkbenchDeploymentReport, WorkbenchModelInput } from "@/sim/pareto/a3/workbenchTrace";

export interface ExperimentActions {
  model: WorkbenchModelInput;
  report: WorkbenchDeploymentReport;
  jobs: WorkbenchDeploymentReport["jobs"] | undefined;
  load: RuntimeLoad;
  openModel: () => void;
  measurement: Measurement | null;
  reconcile: (m: Measurement | null) => void;
  exportBlockedReason?: string | null;
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export function ExperimentMenu({
  actions,
  label,
  pause,
  live = false,
}: {
  actions: ExperimentActions;
  label: string;
  pause?: () => void;
  live?: boolean;
}) {
  const { model, report, jobs, load, openModel, reconcile } = actions;
  const [panel, show] = useState<"menu" | "import" | "error" | null>(null);
  const [error, fail] = useState(""),
    [checked, confirm] = useState(false),
    [beforeSnapshot, setBeforeSnapshot] = useState<{ name: string; text: string } | null>(null);
  const root = useRef<HTMLDivElement>(null),
    serial = useRef(0),
    beforePromiseRef = useRef<Promise<string | null> | null>(null),
    beforeSeqRef = useRef(0);
  useEffect(() => {
    if (!panel) return;
    function hide() {
      serial.current++;
      beforeSeqRef.current++;
      beforePromiseRef.current = null;
      setBeforeSnapshot(null);
      show(null);
    }
    function outside(e: PointerEvent) {
      if (!root.current?.contains(e.target as Node)) hide();
    }
    function close(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        hide();
      }
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", close, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", close, true);
    };
  }, [panel]);
  async function save(pack: boolean) {
    try {
      if (pack) {
        if (actions.exportBlockedReason) {
          throw Error(actions.exportBlockedReason);
        }
        const { deployPackTar } = await import("@/sim/pareto/a3/deployPackTar");
        download(new Blob([deployPackTar(report)], { type: "application/x-tar" }), "infra-lab-deploy.tar");
      } else {
        const { saveExperiment } = await import("@/sim/pareto/a3/workbenchExperiment");
        download(
          new Blob([saveExperiment(report, model, load, jobs)], { type: "application/json" }),
          "infra-lab-experiment.json",
        );
      }
      show(null);
    } catch (e) {
      fail((e as Error).message);
      show("error");
    }
  }
  async function read(file?: File) {
    const seq = ++serial.current;
    try {
      if (file && file.size > 8 * 1024 * 1024) throw Error("实测遥测文件限 8 MiB");
      const [{ archivedMeasurement, buildMeasurementContext, readMeasurement }, { runtimeJobs }] =
        await Promise.all([
          import("@/sim/pareto/a3/aisBenchReconcile"),
          import("@/sim/pareto/a3/workbenchRuntime"),
        ]);
      const effCfg = report.effectiveConfig;
      const effectiveMaxLen =
        effCfg.topology === "pd" ? (effCfg.decodeMaxModelLen ?? effCfg.maxModelLen) : effCfg.maxModelLen;
      const normalizedRuntimeJobs = runtimeJobs(effectiveMaxLen, jobs, {
        ...(effCfg.topology === "pd" ? { prefillMaxLength: effCfg.maxModelLen } : {}),
      });
      const context = buildMeasurementContext(report, load, normalizedRuntimeJobs);
      const pendingBefore = beforePromiseRef.current
        ? await beforePromiseRef.current
        : (beforeSnapshot?.text ?? null);
      const fileText = file ? await file.text() : null;
      if (seq !== serial.current) return;
      const m =
        file && fileText !== null
          ? readMeasurement(fileText, file.name, context, checked, {
              beforeText: pendingBefore,
            })
          : await archivedMeasurement(context);
      if (seq !== serial.current) return;
      reconcile(m);
      beforePromiseRef.current = null;
      setBeforeSnapshot(null);
      show(null);
    } catch (e) {
      if (seq === serial.current) fail((e as Error).message);
    }
  }
  return (
    <div className="wb5-menu" ref={root}>
      <button
        type="button"
        data-testid={live ? "wb25-model-badge" : "wb5-experiment"}
        aria-expanded={!!panel}
        aria-haspopup="menu"
        onClick={() => {
          pause?.();
          serial.current++;
          show(panel ? null : "menu");
          confirm(false);
          fail("");
        }}
      >
        实验 · {label}
        <ChevronDown size={14} />
      </button>
      {panel === "menu" ? (
        <div role="menu" className="wb5-pop" data-testid="wb5-menu">
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              show(null);
              openModel();
            }}
          >
            <FileInput />
            新建 / 导入模型配置与脚本（config.json · 实验 JSON · vllm serve）
          </button>
          <button type="button" role="menuitem" onClick={() => save(false)}>
            <Save />
            保存当前实验配置
          </button>
          <button type="button" role="menuitem" onClick={() => save(true)}>
            <Package />
            导出可执行部署包（启动脚本 + Motor 路由 + 上卡验证清单）
          </button>
          <button type="button" role="menuitem" onClick={() => show("import")}>
            <ChartColumn />
            导入真机遥测对账（AISBench · vLLM Bench · msServiceProfiler · Prometheus）
          </button>
        </div>
      ) : (
        panel && (
          <div className="wb5-pop wb5-import" role="dialog" aria-label="实验文件">
            <button
              type="button"
              aria-label="关闭浮层"
              onClick={() => {
                serial.current++;
                beforeSeqRef.current++;
                beforePromiseRef.current = null;
                setBeforeSnapshot(null);
                show(null);
              }}
            >
              <X />
            </button>
            {panel === "import" && (
              <>
                <b>导入真机性能遥测（自动识别格式）</b>
                <span>
                  支持 AISBench (CSV/JSON)、vllm bench serve JSON、msServiceProfiler 与 Prometheus
                  /metrics，或查看仓库 GLM-5.3 真机均值。
                </span>
                <label>
                  <input type="checkbox" checked={checked} onChange={(e) => confirm(e.target.checked)} />{" "}
                  缺少元数据时，我已核对同模型、同部署、同负载与 SLO，客户端全程、线性分位。
                </label>
                <input
                  aria-label="真机性能遥测文件"
                  data-testid="wb5-telemetry-file-input"
                  type="file"
                  accept=".json,.csv,.txt,.prom,.metrics"
                  onChange={(e) => {
                    const f = e.currentTarget.files?.[0];
                    if (f) void read(f);
                    e.currentTarget.value = "";
                  }}
                />
                <details>
                  <summary style={{ cursor: "pointer", fontSize: 12 }}>
                    Prometheus 差分基线快照（Before · 可选）
                    {beforeSnapshot ? ` · 已载入 ${beforeSnapshot.name}` : ""}
                  </summary>
                  <input
                    aria-label="Prometheus Before 基线快照"
                    type="file"
                    accept=".txt,.prom,.metrics"
                    onChange={(e) => {
                      const inputEl = e.currentTarget;
                      const f = inputEl.files?.[0];
                      inputEl.value = "";
                      if (!f) return;
                      if (f.size > 8 * 1024 * 1024) {
                        fail("Prometheus 基线文件限 8 MiB");
                        return;
                      }
                      const bSeq = ++beforeSeqRef.current;
                      fail("");
                      const task = f
                        .text()
                        .then((txt) => {
                          if (bSeq !== beforeSeqRef.current) return null;
                          setBeforeSnapshot({ name: f.name, text: txt });
                          return txt;
                        })
                        .catch((err) => {
                          if (bSeq === beforeSeqRef.current) fail((err as Error).message);
                          return null;
                        });
                      beforePromiseRef.current = task;
                    }}
                  />
                </details>
                <button type="button" onClick={() => void read()}>
                  载入仓库真机样例
                </button>
              </>
            )}
            {error && <p role="alert">{error}</p>}
          </div>
        )
      )}
    </div>
  );
}
