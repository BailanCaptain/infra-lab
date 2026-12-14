import { ArrowRight, FileJson, Upload, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Model } from "../../../sim/modelspec/catalog";
import { workbenchHandoffStore } from "../workbenchHandoff";
import { CheckpointList } from "./CheckpointList";
import { fetchHubConfig, importConfig, readJsonFile, withoutQuant, withQuant } from "./importModel";
import { ModelDirectory } from "./ModelDirectory";
import type { Plan } from "./plan";
import { StudioDialog } from "./StudioDialog";
import { useSimDataHydration } from "./useSimDataHydration";

type Source = "目录" | "本地配置" | "Hugging Face" | "ModelSlim";
export function ModelPicker({
  current,
  plan,
  pool,
  initial,
  imported,
  pick,
  close,
}: {
  current: Model;
  plan: Plan;
  pool: number;
  initial: Source;
  imported: Model[];
  pick: (m: Model, bind?: boolean) => void;
  close: () => void;
}) {
  const [source, choose] = useState(initial);
  const pickerHydration = useSimDataHydration(["modelslim", "corpus"]);
  const [name, setName] = useState("");
  const [incoming] = useState(() =>
    initial === "本地配置" ? workbenchHandoffStore.getState().calculatorConfigPayload : null,
  );
  useEffect(() => {
    if (incoming) workbenchHandoffStore.consumeCalculatorConfig();
  }, [incoming]);
  const [config, setConfig] = useState(incoming?.configJsonText ?? "");
  const [repo, setRepo] = useState("");
  const [revision, setRevision] = useState("");
  const [quant, setQuant] = useState("");
  const [weights, setWeights] = useState("");
  const [commit, setCommit] = useState("");
  const [error, fail] = useState("");
  const [busy, setBusy] = useState(false);
  const action = useRef<AbortController | null>(null);
  function clearWeights() {
    setQuant("");
    setWeights("");
    setCommit("");
  }
  function switchSource(next: Source) {
    if (next === source) return;
    fail("");
    clearWeights();
    choose(next);
  }
  useEffect(() => {
    return () => action.current?.abort();
  }, []);
  async function selectFile(file: File, asQuant: boolean) {
    fail("");
    setBusy(true);
    try {
      const raw = await readJsonFile(file, asQuant);
      if (asQuant) setQuant(raw);
      else {
        setConfig(raw);
        if (file.name !== "config.json" && !name) setName(file.name.replace(/\.json$/i, ""));
      }
    } catch (err) {
      fail(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }
  function fileButton(asQuant = false) {
    return (
      <label className="st-file mc-btn">
        <Upload />
        {asQuant ? "quant_model_description.json" : "config.json"}
        <input
          className="sr-only"
          aria-label={asQuant ? "选择量化描述文件" : "选择模型配置文件"}
          type="file"
          accept=".json,application/json"
          disabled={busy}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void selectFile(f, asQuant);
          }}
        />
      </label>
    );
  }
  async function apply() {
    if (busy) return;
    const controller = new AbortController();
    action.current = controller;
    const timeout = window.setTimeout(() => {
      if (controller.signal.aborted) return;
      controller.abort();
      fail("读取 Hugging Face 超时，请重试或从本地导入 config.json。");
    }, 30000);
    setBusy(true);
    fail("");
    try {
      if (source === "ModelSlim") {
        if (!quant.trim()) throw Error("请选择或粘贴量化描述。");
        pick(withQuant(current, quant, weights.trim(), commit.trim()), true);
        return;
      }
      const raw =
        source === "Hugging Face"
          ? await fetchHubConfig(repo, revision, controller.signal)
          : { json: config, origin: { kind: "local" as const } };
      if (!controller.signal.aborted) {
        const model = importConfig(raw.json, raw.origin, source === "本地配置" ? name : "");
        pick(withQuant(model, quant, weights.trim(), commit.trim()));
      }
    } catch (err) {
      if (!controller.signal.aborted)
        fail(
          source === "Hugging Face" && err instanceof TypeError
            ? "连接 Hugging Face 失败，可下载 config.json 后本地导入。"
            : err instanceof Error
              ? err.message
              : String(err),
        );
    } finally {
      window.clearTimeout(timeout);
      action.current = null;
      setBusy(false);
    }
  }
  return (
    <StudioDialog
      className={source === "目录" ? "st-picker st-directory" : "st-picker"}
      title="选择部署模型"
      dismiss={close}
    >
      <div className="st-row">
        <h2>选择部署模型</h2>
        <button type="button" aria-label="关闭" onClick={close}>
          <X />
        </button>
      </div>
      <div className="mc-options">
        {(["目录", "本地配置", "Hugging Face", "ModelSlim"] as const).map((k) => (
          <button
            type="button"
            key={k}
            disabled={busy}
            aria-pressed={source === k}
            onClick={() => switchSource(k)}
          >
            {k}
          </button>
        ))}
      </div>
      {source === "目录" ? (
        <>
          <ModelDirectory
            key={pickerHydration.ready ? "ready" : "pending"}
            current={current}
            plan={plan}
            pool={pool}
            imported={imported}
            onSelect={(m) => (current.id === m.id ? close() : pick(m))}
          />
          {!pickerHydration.ready && pickerHydration.error && (
            <div className="st-row" role="alert">
              <small>{pickerHydration.error.message}</small>
              <button type="button" className="st-text" onClick={pickerHydration.retry}>
                重试载入权重与实测标签
              </button>
            </div>
          )}
          <div className="st-row">
            <small>切换后保留硬件、部署模式和版本，按新模型重置参数。</small>
            <button type="button" className="mc-btn" onClick={() => switchSource("本地配置")}>
              <FileJson />
              导入配置
            </button>
          </div>
        </>
      ) : (
        <form
          className="st-import"
          onSubmit={(e) => {
            e.preventDefault();
            void apply();
          }}
        >
          {source === "本地配置" && (
            <>
              <div className="st-row">
                {fileButton()}
                <small>最多 1 MiB · 仅在浏览器内解析</small>
              </div>
              <label>
                或粘贴 config.json
                <textarea
                  value={config}
                  data-testid="calc-custom-config-input"
                  disabled={busy}
                  onChange={(e) => setConfig(e.target.value)}
                  spellCheck={false}
                  placeholder='{ "model_type": "qwen3", … }'
                />
              </label>
              <label>
                显示名称（可选）
                <input
                  maxLength={96}
                  disabled={busy}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="从配置读取"
                />
              </label>
            </>
          )}
          {source === "Hugging Face" && (
            <>
              <label>
                公开模型仓库
                <input
                  value={repo}
                  disabled={busy}
                  onChange={(e) => setRepo(e.target.value)}
                  required
                  placeholder="Qwen/Qwen3.5-397B-A17B"
                />
              </label>
              <label>
                分支、标签或完整提交号
                <input
                  disabled={busy}
                  value={revision}
                  onChange={(e) => setRevision(e.target.value)}
                  placeholder="main"
                />
              </label>
              <p>只读取公开的 config.json，记录解析到的固定提交号。不会下载权重或执行仓库代码。</p>
            </>
          )}
          {source === "ModelSlim" && (
            <p>
              为 {current.name} 绑定昇腾量化描述，按模块识别精度与浮点回退。切换其他精度时按候选权重试算。
            </p>
          )}
          {source === "ModelSlim" && (
            <CheckpointList
              current={current}
              plan={plan}
              pool={pool}
              busy={busy}
              choose={(m) => pick(m, true)}
            />
          )}
          {source === "ModelSlim" && current.quant && (
            <div className="st-row">
              <small>
                {current.quant.repo ?? "已绑定量化描述"} ·{" "}
                {current.source.quantPrecisionMap?.mappedModuleCount} 个模块
              </small>
              <button
                type="button"
                className="st-text"
                disabled={busy}
                onClick={() => pick(withoutQuant(current), true)}
              >
                解除绑定
              </button>
            </div>
          )}
          <div className="st-row">
            {fileButton(true)}
            {quant ? (
              <button type="button" disabled={busy} onClick={clearWeights}>
                清除量化描述
              </button>
            ) : (
              <small>{source === "ModelSlim" ? "最多 32 MiB" : "可选 · ModelSlim"}</small>
            )}
          </div>
          {source === "ModelSlim" && (
            <label>
              或粘贴量化描述
              <textarea
                aria-label="量化描述 JSON"
                value={quant}
                onChange={(e) => setQuant(e.target.value)}
                spellCheck={false}
              />
            </label>
          )}
          {(quant || source === "ModelSlim") && (
            <details>
              <summary>量化权重版本（可选）</summary>
              <label>
                权重仓库
                <input
                  value={weights}
                  disabled={busy}
                  onChange={(e) => setWeights(e.target.value)}
                  placeholder="组织名/模型名"
                />
              </label>
              <label>
                权重提交号
                <input
                  value={commit}
                  disabled={busy}
                  onChange={(e) => setCommit(e.target.value)}
                  placeholder="完整的 40 位提交号"
                />
              </label>
              <p>作为用户声明记录，不访问仓库或校验权重。</p>
            </details>
          )}
          {error && <p role="alert">{error}</p>}
          <button type="submit" className="mc-primary" disabled={busy}>
            {busy ? "正在读取…" : source === "ModelSlim" ? "应用量化描述" : "解析并使用"}
            <ArrowRight />
          </button>
        </form>
      )}
    </StudioDialog>
  );
}
