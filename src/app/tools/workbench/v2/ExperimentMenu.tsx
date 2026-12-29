import "../../../../design/workbench-v2-controls.css";
import {
  ChartColumn,
  Check,
  ChevronDown,
  FileCode2,
  FileInput,
  ImageDown,
  Link2,
  Package,
  Save,
  X,
} from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { Measurement } from "@/sim/pareto/a3/aisBenchReconcile";
import type { RuntimeLoad } from "@/sim/pareto/a3/workbenchSnapshots";
import type { WorkbenchDeploymentReport, WorkbenchModelInput } from "@/sim/pareto/a3/workbenchTrace";
import type { VersionProvenance } from "@/sim/rules/versionNormalization";
import type { ExportSweepDataset } from "@/viz2d/workbench/v2/export/exportSweepData";
import type { ChartExportTheme } from "@/viz2d/workbench/v2/export/monographTheme";
import { serializeCustomModelForShareFast } from "../workbenchHandoffLite";
import { buildExportFilename } from "./export/rasterizeSvgToPng";

const LazyExportChartsPanel = lazy(() =>
  import("./export/ExportChartsPanel").then((m) => ({ default: m.ExportChartsPanel })),
);

export interface ExperimentActions {
  model: WorkbenchModelInput;
  report: WorkbenchDeploymentReport;
  jobs: WorkbenchDeploymentReport["jobs"] | undefined;
  load: RuntimeLoad;
  openModel: () => void;
  measurement: Measurement | null;
  reconcile: (m: Measurement | null) => void;
  exportBlockedReason?: string | null;
  /** Optional legacy version redirect provenance preserved when exporting experiment JSON. */
  versionProvenance?: VersionProvenance | null;
  /** Optional A/B baseline report for diff tables & dual-series export plots. */
  baselineReport?: WorkbenchDeploymentReport | null;
  /** Optional live simulated sweep dataset (falls back to analytical physics curves). */
  sweepData?: ExportSweepDataset | null;
  /** Optional explicit theme override (defaults to active page data-theme). */
  theme?: ChartExportTheme;
  /** Optional plugin payload bag consumed by registered ChartExportSerializer extensions. */
  chartExtras?: Readonly<Record<string, unknown>>;
}

function resolveActiveTheme(explicit?: ChartExportTheme): ChartExportTheme {
  if (explicit) return explicit;
  if (typeof document !== "undefined" && document.documentElement.dataset.theme === "basalt") {
    return "basalt";
  }
  return "porcelain";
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
  defaultPanel = null,
}: {
  actions: ExperimentActions;
  label: string;
  pause?: () => void;
  live?: boolean;
  defaultPanel?: "menu" | "import" | "charts" | "error" | null;
}) {
  const { model, report, jobs, load, openModel, reconcile } = actions;
  const [panel, show] = useState<"menu" | "import" | "charts" | "error" | null>(defaultPanel);
  const [error, fail] = useState(""),
    [checked, confirm] = useState(false),
    [copiedLink, setCopiedLink] = useState(false),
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
          new Blob([saveExperiment(report, model, load, jobs, actions.versionProvenance)], {
            type: "application/json",
          }),
          "infra-lab-experiment.json",
        );
      }
      show(null);
    } catch (e) {
      fail((e as Error).message);
      show("error");
    }
  }
  async function copyShareUrl() {
    if (typeof window === "undefined") return;
    let shareHref: string;
    try {
      const url = new URL(window.location.href);
      const isHashRoute = url.hash.includes("?");
      const hashBase = isHashRoute ? url.hash.slice(0, url.hash.indexOf("?")) : url.hash;
      const sp = new URLSearchParams(isHashRoute ? url.hash.slice(url.hash.indexOf("?") + 1) : url.search);
      if (sp.get("wb.source") === "imported") {
        fail(
          "当前会话含本地私密导入（脚本/自定义文件），无法通过分享链接还原；请改用「保存当前实验配置」导出脱敏 JSON。",
        );
        show("error");
        return;
      }
      for (const secretKey of ["cmd", "pcmd", "dcmd", "hint", "token", "api_key", "key", "secret"]) {
        sp.delete(secretKey);
      }
      const rawCustom = sp.get("customModel");
      if (rawCustom !== null) {
        const sanitized = serializeCustomModelForShareFast(rawCustom);
        if (!sanitized.ok) {
          fail(
            "当前自定义模型包含不可安全分享的配置或超出链接上限，请使用「保存当前实验配置」导出脱敏 JSON。",
          );
          show("error");
          return;
        }
        sp.set("customModel", sanitized.compact);
      }
      const qs = sp.toString();
      if (isHashRoute) {
        url.hash = qs ? `${hashBase}?${qs}` : hashBase;
      } else {
        url.search = qs ? `?${qs}` : "";
      }
      shareHref = url.toString();
    } catch {
      fail("当前页面链接格式异常，无法生成脱敏分享链接。");
      show("error");
      return;
    }
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareHref);
      } else {
        const ta = document.createElement("textarea");
        ta.value = shareHref;
        ta.setAttribute("readonly", "true");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
      }
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      fail("无法访问剪贴板，请直接复制浏览器地址栏链接。");
      show("error");
    }
  }
  async function exportOfflineReport() {
    try {
      const { buildOfflineEngineeringReportHtml } = await import(
        "@/viz2d/workbench/v2/export/offlineHtmlReport"
      );
      const html = buildOfflineEngineeringReportHtml({
        report,
        modelInput: model,
        load,
        jobs,
        baselineReport: actions.baselineReport ?? null,
        measurement: actions.measurement,
        sweepData: actions.sweepData ?? null,
        versionProvenance: actions.versionProvenance ?? null,
        theme: resolveActiveTheme(actions.theme),
        extras: actions.chartExtras,
      });
      download(
        new Blob([html], { type: "text/html;charset=utf-8" }),
        buildExportFilename("review-report", report.model.displayName, "html"),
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
          <button
            type="button"
            role="menuitem"
            data-testid="wb5-menu-export-charts"
            onClick={() => show("charts")}
          >
            <ImageDown />
            导出矢量图表 (.svg / 2× .png)
          </button>
          <button
            type="button"
            role="menuitem"
            data-testid="wb5-menu-export-html"
            onClick={() => void exportOfflineReport()}
          >
            <FileCode2 />
            导出工程评审报告 (.html)
          </button>
          <button
            type="button"
            role="menuitem"
            data-testid="wb5-menu-copy-share-url"
            onClick={() => void copyShareUrl()}
          >
            {copiedLink ? <Check /> : <Link2 />}
            {copiedLink ? "已复制当前分享链接" : "复制分享链接（含当前双池与参数配置）"}
          </button>
        </div>
      ) : (
        panel && (
          <div
            className={panel === "charts" ? "wb5-pop wb5-import wb5-export-pop" : "wb5-pop wb5-import"}
            role="dialog"
            aria-label={panel === "charts" ? "导出出版级矢量图表" : "实验文件"}
          >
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
            {panel === "charts" && (
              <Suspense fallback={<p role="status">正在准备矢量图表导出面板…</p>}>
                <LazyExportChartsPanel
                  actions={actions}
                  defaultTheme={resolveActiveTheme(actions.theme)}
                  onDone={() => show(null)}
                />
              </Suspense>
            )}
            {error && <p role="alert">{error}</p>}
          </div>
        )
      )}
    </div>
  );
}
