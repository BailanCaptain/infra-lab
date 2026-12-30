import { Upload } from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";
import type { AisBenchImportResult } from "../../../../../sim/pareto/a3/aisBenchImport";
import { importAisBenchPerformanceFile } from "../../../../../sim/pareto/a3/aisBenchImport";
import type { Slo } from "../../../../../sim/pareto/a3/workbenchV25Contracts";
import { DEFAULT_V25_SLO } from "../../../../../sim/pareto/a3/workbenchV25Contracts";
import type { ClassifiedScriptParam } from "../../types";

export interface SettingsSloTabProps {
  readonly slo: Slo;
  readonly defaultSlo?: Slo;
  readonly onChangeSlo: (next: Slo) => void;
}

function formatSloLimitLabel(ms: number | null): string {
  if (ms === null) return "不限";
  return ms >= 1000 && ms % 1000 === 0 ? `${ms / 1000}s` : `${ms}ms`;
}

function parseNullablePositive(raw: string): number | null {
  const t = raw.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function SettingsSloTab({
  slo,
  defaultSlo = DEFAULT_V25_SLO,
  onChangeSlo,
}: SettingsSloTabProps): React.ReactElement {
  return (
    <div className="wb25-drawer-section" data-testid="wb25-drawer-slo-panel">
      <p className="wb25-drawer-hint">
        联合达标 Goodput 要求单条成功请求同时满足下列所有已启用阈值（边界 ≤）。清空输入框即不启用该项约束。
      </p>

      <div className="wb25-field-grid">
        <label className="wb25-field">
          <span>TTFT 上限 (ms)</span>
          <input
            type="number"
            min={1}
            step={100}
            className="wb25-input wb25-mono"
            data-testid="wb25-slo-ttft"
            value={slo.ttftMs ?? ""}
            placeholder="8000"
            onChange={(e) => onChangeSlo({ ...slo, ttftMs: parseNullablePositive(e.target.value) })}
          />
        </label>

        <label className="wb25-field">
          <span>TPOT 上限 (ms)</span>
          <input
            type="number"
            min={1}
            step={5}
            className="wb25-input wb25-mono"
            data-testid="wb25-slo-tpot"
            value={slo.tpotMs ?? ""}
            placeholder="150"
            onChange={(e) => onChangeSlo({ ...slo, tpotMs: parseNullablePositive(e.target.value) })}
          />
        </label>

        <label className="wb25-field">
          <span>E2EL 上限 (ms)</span>
          <input
            type="number"
            min={1}
            step={1000}
            className="wb25-input wb25-mono"
            data-testid="wb25-slo-e2el"
            value={slo.e2elMs ?? ""}
            placeholder="30000"
            onChange={(e) => onChangeSlo({ ...slo, e2elMs: parseNullablePositive(e.target.value) })}
          />
        </label>

        <label className="wb25-field">
          <span>最大 ITL 上限 (ms)</span>
          <input
            type="number"
            min={1}
            step={10}
            className="wb25-input wb25-mono"
            data-testid="wb25-slo-max-itl"
            value={slo.maxItlMs ?? ""}
            placeholder="留空不限"
            onChange={(e) => onChangeSlo({ ...slo, maxItlMs: parseNullablePositive(e.target.value) })}
          />
        </label>
      </div>

      <label className="wb25-field">
        <span>单输出 Token 请求 TPOT 口径</span>
        <select
          className="wb25-select-full"
          data-testid="wb25-slo-single-token"
          value={slo.singleToken}
          onChange={(e) =>
            onChangeSlo({
              ...slo,
              singleToken: e.target.value as Slo["singleToken"],
            })
          }
        >
          <option value="zeroForSlo">仅 SLO 判定视作 0 ms（不混入普通分布）</option>
          <option value="exclude">从 SLO 分母排除</option>
          <option value="fail">按未达标计</option>
        </select>
      </label>

      <label className="wb25-checkbox-row">
        <input
          type="checkbox"
          data-testid="wb25-slo-untruncated"
          checked={slo.requireUntruncated}
          onChange={(e) => onChangeSlo({ ...slo, requireUntruncated: e.target.checked })}
        />
        <span>要求请求未被长度截断（finish_reason ≠ length）</span>
      </label>

      <button type="button" className="wb25-quiet-btn" onClick={() => onChangeSlo({ ...defaultSlo })}>
        {`恢复默认 SLO（TTFT≤${formatSloLimitLabel(defaultSlo.ttftMs)} · TPOT≤${formatSloLimitLabel(defaultSlo.tpotMs)} · E2EL≤${formatSloLimitLabel(defaultSlo.e2elMs)}）`}
      </button>
    </div>
  );
}

export interface SettingsImportTabProps {
  readonly scriptText: string;
  readonly rawTrafficCsv: string;
  readonly classifiedParams: readonly ClassifiedScriptParam[];
  readonly slo: Slo;
  readonly onApplyScript: (nextScript: string) => string | null;
  readonly onImportConfigJson: (jsonText: string) => string | null;
  readonly onImportTrafficCsv: (csvText: string) => string | null;
  readonly onImportAisBench: (result: AisBenchImportResult) => void;
}

export function SettingsImportTab({
  scriptText,
  rawTrafficCsv,
  classifiedParams,
  slo,
  onApplyScript,
  onImportConfigJson,
  onImportTrafficCsv,
  onImportAisBench,
}: SettingsImportTabProps): React.ReactElement {
  const [draftScript, setDraftScript] = useState(scriptText);
  const [draftConfigJson, setDraftConfigJson] = useState("");
  const [draftCsv, setDraftCsv] = useState(rawTrafficCsv);
  const [draftAisBench, setDraftAisBench] = useState("");
  const [draftPromBefore, setDraftPromBefore] = useState("");
  const [aisBenchFileName, setAisBenchFileName] = useState("aisbench_summary.csv");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    setDraftScript(scriptText);
  }, [scriptText]);

  useEffect(() => {
    setDraftCsv(rawTrafficCsv);
  }, [rawTrafficCsv]);

  const handleImportAisBenchText = () => {
    setErrorText(null);
    setFeedback(null);
    if (!draftAisBench.trim()) {
      setErrorText("请粘贴 AISBench / vLLM Bench / msServiceProfiler / Prometheus 性能遥测内容。");
      return;
    }
    try {
      const result = importAisBenchPerformanceFile(draftAisBench, aisBenchFileName, {
        sourceKey: aisBenchFileName,
        slo,
        beforeText: draftPromBefore.trim() || null,
      });
      const hasAnySampleMetric = Object.values(result.importedReport.sampleRows).some((row) =>
        Object.values(row.cells).some((cell) => cell.value !== null),
      );
      const hasAnyWindowMetric = Object.values(result.importedReport.totals).some(
        (row) => row.scalar.value !== null,
      );
      if (
        (!result.rawSamples || result.rawSamples.length === 0) &&
        !hasAnySampleMetric &&
        !hasAnyWindowMetric
      ) {
        setErrorText(
          result.warnings.length > 0
            ? `性能遥测无效：${result.warnings.join("；")}`
            : "性能遥测未包含任何有效指标或逐请求样本，已保留当前视图。",
        );
        return;
      }
      onImportAisBench(result);
      const fmtLabel = result.telemetryMeta?.formatLabel ?? "AISBench";
      setFeedback(`已识别并导入 ${fmtLabel}（${aisBenchFileName}），已切换至 03 报表视图。`);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : "性能遥测解析失败");
    }
  };

  const handleAisBenchFilePick = (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    setAisBenchFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setDraftAisBench(reader.result);
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="wb25-drawer-section" data-testid="wb25-drawer-import-panel">
      {errorText && (
        <div role="alert" className="wb25-alert is-danger">
          {errorText}
        </div>
      )}
      {feedback && (
        <div role="status" className="wb25-alert is-info">
          {feedback}
        </div>
      )}

      {/* 1. Multi-Source Telemetry Import */}
      <div className="wb25-subblock">
        <div className="wb25-subblock-head">
          <strong>真机性能遥测导入（自动识别 4 类格式）</strong>
          <label className="wb25-file-pick">
            <Upload size={14} aria-hidden="true" />
            <span>选文件</span>
            <input
              type="file"
              accept=".csv,.json,.txt,.prom,.metrics"
              onChange={handleAisBenchFilePick}
              hidden
            />
          </label>
        </div>
        <p className="wb25-drawer-hint">
          自动识别 AISBench CSV/JSON、<code>vllm bench serve --save-result</code> JSON、
          <code>msServiceProfiler</code> 与 Prometheus <code>/metrics</code>
          。仅保留真实字段与原值口径；无逐请求明细时禁跳 02 硬件现场，导入数据仅存于本地会话。
        </p>
        <textarea
          className="wb25-textarea wb25-mono"
          rows={4}
          data-testid="wb25-import-aisbench-textarea"
          placeholder="粘贴 AISBench CSV/JSON、vllm bench serve JSON、msServiceProfiler 或 Prometheus /metrics 文本"
          value={draftAisBench}
          onChange={(e) => setDraftAisBench(e.target.value)}
        />
        <details className="wb25-prom-before-details">
          <summary style={{ cursor: "pointer", fontSize: 12 }}>
            Prometheus Before 基线快照（用于 Before+After 窗口差分 · 可选）
          </summary>
          <textarea
            className="wb25-textarea wb25-mono"
            rows={3}
            style={{ marginTop: 6 }}
            data-testid="wb25-import-prom-before-textarea"
            placeholder="可选：粘贴压测前的 /metrics 文本（与上方 After 文本做严格单调差分）"
            value={draftPromBefore}
            onChange={(e) => setDraftPromBefore(e.target.value)}
          />
        </details>
        <button
          type="button"
          className="wb25-quiet-btn"
          data-testid="wb25-import-aisbench-submit"
          onClick={handleImportAisBenchText}
        >
          导入并在 03 报表查看
        </button>
      </div>

      {/* 2. Startup Script */}
      <div className="wb25-subblock">
        <div className="wb25-subblock-head">
          <strong>启动脚本（已解析 {classifiedParams.length} 项）</strong>
        </div>
        <p className="wb25-drawer-hint">
          重新解析将按完整 <code>vllm serve</code> 启动命令重置当前基线配置（清空单池草稿覆盖）。
        </p>
        <textarea
          className="wb25-textarea wb25-mono"
          rows={5}
          data-testid="wb25-script-textarea"
          value={draftScript}
          onChange={(e) => setDraftScript(e.target.value)}
        />
        <button
          type="button"
          className="wb25-quiet-btn"
          data-testid="wb25-apply-script-btn"
          onClick={() => {
            setErrorText(null);
            setFeedback(null);
            if (!draftScript.trim()) {
              setErrorText("请先输入 vllm serve 启动脚本。");
              return;
            }
            const err = onApplyScript(draftScript);
            if (err) {
              setErrorText(err);
              return;
            }
            setFeedback("已重新解析启动脚本并更新基线核算。");
          }}
        >
          重新解析脚本
        </button>
      </div>

      {/* 3. Custom HF config.json */}
      <div className="wb25-subblock">
        <div className="wb25-subblock-head">
          <strong>导入自定义 HuggingFace config.json</strong>
        </div>
        <textarea
          className="wb25-textarea wb25-mono"
          rows={4}
          data-testid="wb25-import-config-textarea"
          placeholder='{"model_type":"deepseek_v3","hidden_size":7168,...}'
          value={draftConfigJson}
          onChange={(e) => setDraftConfigJson(e.target.value)}
        />
        <button
          type="button"
          className="wb25-quiet-btn"
          data-testid="wb25-import-config-submit"
          onClick={() => {
            setErrorText(null);
            setFeedback(null);
            if (!draftConfigJson.trim()) {
              setErrorText("请先粘贴合法的 config.json 内容。");
              return;
            }
            const err = onImportConfigJson(draftConfigJson);
            if (err) {
              setErrorText(err);
              return;
            }
            setFeedback("已加载自定义模型结构配置。");
          }}
        >
          解析自定义模型
        </button>
      </div>

      {/* 4. Traffic CSV */}
      <div className="wb25-subblock">
        <div className="wb25-subblock-head">
          <strong>自定义请求轨迹 CSV</strong>
        </div>
        <textarea
          className="wb25-textarea wb25-mono"
          rows={4}
          data-testid="wb25-import-csv-textarea"
          value={draftCsv}
          onChange={(e) => setDraftCsv(e.target.value)}
        />
        <button
          type="button"
          className="wb25-quiet-btn"
          data-testid="wb25-import-csv-submit"
          onClick={() => {
            setErrorText(null);
            setFeedback(null);
            if (!draftCsv.trim()) {
              setErrorText("请先输入合法的请求轨迹 CSV。");
              return;
            }
            const err = onImportTrafficCsv(draftCsv);
            if (err) {
              setErrorText(err);
              return;
            }
            setFeedback("已应用自定义请求轨迹。");
          }}
        >
          应用请求轨迹
        </button>
      </div>
    </div>
  );
}
