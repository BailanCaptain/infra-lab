import { ChartColumn, ChevronDown, FileInput, Package, Save, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  archivedMeasurement,
  buildMeasurementContext,
  type Measurement,
  readMeasurement,
} from "@/sim/pareto/a3/aisBenchReconcile";
import { deployPackTar } from "@/sim/pareto/a3/deployPackTar";
import { saveExperiment } from "@/sim/pareto/a3/workbenchExperiment";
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
    [checked, confirm] = useState(false);
  const root = useRef<HTMLDivElement>(null),
    serial = useRef(0);
  useEffect(() => {
    if (!panel) return;
    function hide() {
      serial.current++;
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
  const context = buildMeasurementContext(report, load);
  function save(pack: boolean) {
    try {
      if (pack)
        download(new Blob([deployPackTar(report)], { type: "application/x-tar" }), "infra-lab-deploy.tar");
      else
        download(
          new Blob([saveExperiment(report, model, load, jobs)], { type: "application/json" }),
          "infra-lab-experiment.json",
        );
      show(null);
    } catch (e) {
      fail((e as Error).message);
      show("error");
    }
  }
  async function read(file?: File) {
    const seq = ++serial.current;
    try {
      if (file && file.size > 8 * 1024 * 1024) throw Error("AISBench 文件限 8 MiB");
      const m = file
        ? readMeasurement(await file.text(), file.name, context, checked)
        : await archivedMeasurement(context);
      if (seq !== serial.current) return;
      reconcile(m);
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
            导入真机 AISBench 结果对账（推演估算 / 真机实测）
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
                show(null);
              }}
            >
              <X />
            </button>
            {panel === "import" && (
              <>
                <b>导入 AISBench · default_perf</b>
                <span>选择本地 JSON / CSV，或查看仓库收录的 GLM-5.3 真机均值。</span>
                <label>
                  <input type="checkbox" checked={checked} onChange={(e) => confirm(e.target.checked)} />{" "}
                  缺少元数据时，我已核对同模型、同部署、同负载与 SLO，客户端全程、线性分位。
                </label>
                <input
                  aria-label="真机 AISBench 文件"
                  type="file"
                  accept=".json,.csv"
                  onChange={(e) => {
                    const f = e.currentTarget.files?.[0];
                    if (f) void read(f);
                    e.currentTarget.value = "";
                  }}
                />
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
