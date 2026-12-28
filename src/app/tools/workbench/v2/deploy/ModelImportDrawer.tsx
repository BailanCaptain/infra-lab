import { X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import deepSeek from "@/sim/modelspec/presets/DeepSeek-V3.2.config.json";
import { EXPERIMENT_FORMAT } from "@/sim/pareto/a3/experimentFieldRegistry";
import { evaluateWorkbenchDeployment } from "@/sim/pareto/a3/trace/deploymentEvaluator";
import { parseWorkbenchScript } from "@/sim/pareto/a3/trace/scriptParser";
import type {
  WorkbenchConfigOverrides,
  WorkbenchDeploymentReport,
  WorkbenchModelInput,
} from "@/sim/pareto/a3/trace/types";
import type { RestoredExperiment } from "@/sim/pareto/a3/workbenchExperiment";
import { DEPLOYMENT_DEFAULTS } from "@/sim/pareto/a3/workbenchSnapshots";
import { formatDefaultScriptForPreset } from "../../v25/shell/workbenchV25State";
import { GLM52_CHALLENGE_ID } from "../../workbenchDeployBridge";

const EXPERIMENT_FORMAT_ID = EXPERIMENT_FORMAT;

const CONFIG_BYTES = 1024 * 1024;

// File.size counts UTF-8 bytes, unlike String.length.
const tooLarge = (text: string, bytes: number) =>
  text.length > bytes || (text.length * 3 > bytes && new Blob([text]).size > bytes);

async function readJsonFile(file: File): Promise<string> {
  if (file.size > CONFIG_BYTES) {
    throw new Error("config.json 不能超过 1 MiB。");
  }
  return file.text();
}

export interface ModelSelection {
  load?: RestoredExperiment["load"];
  jobs?: RestoredExperiment["jobs"];
  model: WorkbenchModelInput;
  scriptText: string;
  overrides: WorkbenchConfigOverrides;
  versionProvenance?: RestoredExperiment["versionProvenance"];
}
const command = "vllm serve ./model --tp 16 --enable-ep --max-model-len 71680 --dtype bfloat16";
const example = JSON.stringify(
  { ...deepSeek, moe_intermediate_size: 1408, quantization_config: undefined, custom_sparse_indexer: true },
  null,
  2,
);
type Tab = "教学模型" | "近期主力" | "外部导入";

export function ModelImportDrawer({
  report,
  onImport,
  onClose,
  onSettings,
}: {
  report: WorkbenchDeploymentReport;
  onImport: (input: ModelSelection) => void;
  onClose: () => void;
  onSettings: () => void;
}) {
  useEffect(() => {
    function dismiss(e: KeyboardEvent) {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      onClose();
    }
    document.addEventListener("keydown", dismiss);
    return () => document.removeEventListener("keydown", dismiss);
  }, [onClose]);
  const [tab, setTab] = useState<Tab>("外部导入");
  const [json, setJson] = useState(
    report.model.isChallengePreset ? "" : (report.model.source.rawConfigJson ?? ""),
  );
  const [script, setScript] = useState(
    report.model.isChallengePreset ? "" : (report.scriptAudit?.rawText ?? ""),
  );
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(!json);
  const input = useRef<HTMLInputElement>(null);
  const fileId = useRef(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      fileId.current++;
    };
  }, []);
  async function load(file?: File) {
    if (!file) return;
    const seq = ++fileId.current;
    try {
      const text = await readJsonFile(file);
      if (mountedRef.current && seq === fileId.current) {
        if (JSON.parse(text)?.format === EXPERIMENT_FORMAT_ID) {
          void apply(text, "", false, seq);
          return;
        }
        setJson(text);
        setEditing(true);
        setError("");
      }
    } catch (e) {
      if (mountedRef.current && seq === fileId.current) setError(String(e));
    }
  }
  async function apply(raw: string, cmd: string, demo = false, expectedSeq?: number) {
    const seq = expectedSeq ?? ++fileId.current;
    try {
      if (tooLarge(raw, 1024 * 1024) || tooLarge(cmd, 65536))
        throw new Error("配置限 1 MiB，命令限 64 KiB。");
      const config = JSON.parse(raw);
      if (!config || Array.isArray(config) || typeof config !== "object")
        throw new Error("需要 config.json 对象");
      if (config.format === EXPERIMENT_FORMAT_ID) {
        const { restoreExperiment } = await import("@/sim/pareto/a3/workbenchExperiment");
        if (!mountedRef.current || seq !== fileId.current) return;
        const restored = restoreExperiment(config);
        fileId.current++;
        onImport(restored);
        onClose();
        return;
      }
      const audit = cmd.trim() ? parseWorkbenchScript(cmd) : null;
      if (cmd.trim() && !/\bvllm\s+serve\b/.test(cmd)) throw new Error("请输入 vllm serve 命令，或留空。");
      const o = audit?.extractedOverrides;
      const ranks = (o?.tpSize ?? 1) * (o?.dpSize ?? 1) * (o?.pcpSize ?? 1) * (o?.ppSize ?? 1);
      if (ranks > 128 || ranks < 1 || !Number.isSafeInteger(ranks))
        throw new Error("当前交互舞台支持 1–128 个 Rank。");
      const name = typeof config.model_type === "string" ? config.model_type.slice(0, 40) : "自定义 HF 模型";
      const detectedPd = (audit !== null && audit.detectedPdRole !== "mixed") || o?.topology === "pd";
      const unmodeledNames = audit?.unmodeledParams.map((p) => p.name) ?? [];
      const selection: ModelSelection = {
        model: { configJson: raw, displayName: demo ? "DeepSeek-V3.2 · 教学变体" : name },
        scriptText: cmd,
        overrides: {
          topology: detectedPd ? "pd" : "mixed",
          ...(demo ? { weightPrecision: "bf16" } : {}),
          ...(unmodeledNames.length > 0
            ? { exportBlockReasons: [`启动脚本包含未建模执行参数（${unmodeledNames.join("、")}）`] }
            : {}),
        },
      };
      evaluateWorkbenchDeployment(selection);
      fileId.current++;
      setError("");
      setJson(raw);
      setScript(cmd);
      setEditing(false);
      onImport(selection);
    } catch (e) {
      setError(e instanceof Error ? e.message : "无法解析配置");
    }
  }
  const spec = report.model.spec;
  const layer = spec.layers.find((l) => l.mlp.kind === "moe")?.mlp;
  const extra = report.model.unrecognizedFields;
  const unknown = report.scriptAudit?.unmodeledParams.map((p) => p.name) ?? [];
  const scriptLen = report.scriptAudit?.extractedOverrides.maxModelLen;
  const configLen = useMemo(() => {
    const raw = report.model.source.rawConfigJson;
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as { max_position_embeddings?: unknown };
      return typeof parsed.max_position_embeddings === "number" ? parsed.max_position_embeddings : null;
    } catch {
      return null;
    }
  }, [report.model.source.rawConfigJson]);
  return (
    <section className="wb2-drawer" data-testid="wb2-import" aria-label="模型导入">
      <button type="button" className="wb2-close" onClick={onClose} aria-label="收起模型导入">
        <X size={16} />
      </button>
      <div className="wb2-import-tabs">
        {(["教学模型", "近期主力", "外部导入"] as const).map((t) => (
          <button type="button" key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
      </div>
      {tab !== "外部导入" ? (
        <div className="wb2-choices">
          <button
            type="button"
            onClick={() => {
              onImport({
                model: { presetId: GLM52_CHALLENGE_ID },
                scriptText: formatDefaultScriptForPreset(GLM52_CHALLENGE_ID),
                overrides: DEPLOYMENT_DEFAULTS,
              });
              onClose();
            }}
          >
            GLM-5.2 · 3P+2D 双池
          </button>
          {tab === "教学模型" ? (
            <>
              <button
                type="button"
                onClick={() => {
                  onImport({
                    model: { presetId: "qwen3-8b" },
                    scriptText: formatDefaultScriptForPreset("qwen3-8b"),
                    overrides: { topology: "mixed", cardId: "a2-64g", weightPrecision: "bf16", tpSize: 1 },
                  });
                  onClose();
                }}
              >
                Qwen3-8B · Dense 单卡教学模型
              </button>
              <button
                type="button"
                onClick={() => {
                  onImport({
                    model: { presetId: "qwen3-30b-a3b" },
                    scriptText: formatDefaultScriptForPreset("qwen3-30b-a3b"),
                    overrides: {
                      topology: "mixed",
                      cardId: "a2-64g",
                      weightPrecision: "w8a8_dynamic",
                      tpSize: 2,
                      enableEp: true,
                    },
                  });
                  onClose();
                }}
              >
                Qwen3-30B-A3B · 轻量 MoE 教学模型
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab("外部导入");
                  void apply(example, command, true);
                }}
              >
                DeepSeek-V3.2 教学变体 · 单机 OOM
              </button>
            </>
          ) : (
            <>
              {(
                [
                  ["qwen4-35b-a3b", "Qwen4-35B-A3B · QSA + PLE"],
                  ["deepseek-v4-1-flash-1214", "DeepSeek-V4.1-Flash-1214 · CED + Engram"],
                  ["glm-5.4", "GLM-5.4 · Looped DSA MoE"],
                  ["kimi-k3.1-pro", "Kimi-K3.1-Pro · 2.8T KDA + DSA"],
                  ["hy4", "HY4 · 770B IHC + Gated MLA"],
                  ["hy4-flash", "Hy4-flash · 压缩索引 + Engram"],
                  ["minimax-m3.1-flash", "MiniMax-M3.1-Flash · MSA 块稀疏"],
                ] as const
              ).map(([presetId, label]) => (
                <button
                  key={presetId}
                  type="button"
                  onClick={() => {
                    onImport({
                      model: { presetId },
                      scriptText: formatDefaultScriptForPreset(presetId),
                      overrides: { topology: "mixed" },
                    });
                    onClose();
                  }}
                >
                  {label}
                </button>
              ))}
              <button type="button" onClick={onSettings}>
                浏览全部模型与量化配置 →
              </button>
            </>
          )}
        </div>
      ) : editing ? (
        <div className="wb2-editor">
          <div className="wb2-actions">
            <button type="button" onClick={() => input.current?.click()}>
              选择配置 / 实验 JSON
            </button>
            <input
              type="file"
              ref={input}
              hidden
              accept=".json"
              onChange={(e) => void load(e.target.files?.[0])}
            />
            <button
              type="button"
              data-testid="wb2-oom-example"
              onClick={() => void apply(example, command, true)}
            >
              载入单机 OOM 教学样例
            </button>
          </div>
          <textarea
            aria-label="config.json"
            value={json}
            placeholder="拖入或粘贴 config.json 或已保存的实验 JSON"
            onChange={(e) => {
              fileId.current++;
              setJson(e.target.value);
            }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              void load(e.dataTransfer.files[0]);
            }}
          />
          <textarea
            aria-label="vllm serve"
            value={script}
            onChange={(e) => setScript(e.target.value)}
            placeholder="vllm serve 启动命令（可选）"
          />
          <div className="wb2-actions">
            <span>仅本地解析，不执行命令</span>
            <button type="button" onClick={() => void apply(json, script)}>
              解析并部署
            </button>
          </div>
        </div>
      ) : (
        <>
          <p className="wb2-fact">
            {spec.numLayers} 层 + {spec.numMtpLayers} 层 MTP{" "}
            {layer?.kind === "moe" ? ` · ${layer.numExperts} 专家 Top-${layer.topK}` : " · Dense"}
          </p>
          {spec.visionConfigOmitted && (
            <p className="wb2-fact is-unknown" data-testid="wb2-import-vlm-disclosure">
              [多模态口径] 仅文本主干（不含视觉编码器 ViT 显存）
            </p>
          )}
          {extra.length > 0 && (
            <p className="wb2-fact is-unknown">[未知字段] {extra.join("、")} · 未计入估算</p>
          )}
          {unknown.length > 0 && <p className="wb2-fact is-unknown">[未建模参数] {unknown.join("、")}</p>}
          {script && <pre>{script}</pre>}
          {!!scriptLen && (
            <p>
              脚本 max_model_len={scriptLen.toLocaleString("en-US")}
              {typeof configLen === "number" ? ` 覆盖 config ${configLen.toLocaleString("en-US")}` : ""}
            </p>
          )}
          <button type="button" className="wb2-edit" onClick={() => setEditing(true)}>
            编辑配置与脚本
          </button>
        </>
      )}
      {error && <div role="alert">{error}</div>}
    </section>
  );
}
