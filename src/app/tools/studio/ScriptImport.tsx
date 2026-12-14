import { ArrowRight, Search, Upload } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { inferEffectiveSpeculativeMethod } from "../../../sim/doctor/cliParser";
import { catalog, describeModel, getCatalogModel, type Model } from "../../../sim/modelspec/catalog";
import { ASCEND_CALC_CARDS, type AscendCalcCardId } from "../../../sim/modelspec/deployCards";
import { defaultSpeculativeMethod } from "../../../sim/modelspec/draftWeights";
import { resolveEstimatedSkeletonFromPath } from "../../../sim/modelspec/modelResolution";
import { normalizeUniversalServeCommand } from "../workbenchContext";
import { workbenchHandoffStore } from "../workbenchHandoff";
import type { DetailProps } from "./Details";
import { importConfig, readJsonFile, withQuant } from "./importModel";
import { originLabel, type Plan, quant } from "./plan";
import { SAMPLE_DEPLOY_SCRIPTS, type ScriptSampleKind } from "./scriptSamples";
import { importPlan, scriptPrecision, scripts } from "./scripts";

export function ScriptSummary({
  model,
  result,
}: {
  model?: Model | undefined;
  result: ReturnType<typeof scripts>;
}) {
  const hint = model?.source.quantHint;
  return (
    <>
      {hint && (
        <p data-testid="calc-resolver-quant-hint">
          ModelSlim · 量化模块 {hint.quantizedModuleCount} · 保留浮点 {hint.floatModuleCount}
        </p>
      )}
      {result.list.map(({ extractedParams: p }, i) => {
        const method = p.speculativeConfig
          ? inferEffectiveSpeculativeMethod(p.speculativeConfig)
          : p.numSpecTokens
            ? model
              ? defaultSpeculativeMethod(model.spec)
              : "待确认"
            : null;
        if (!method) return null;
        return (
          <p key={i === 0 ? "main" : "decode"}>
            {result.side ? (i ? "Decode" : "Prefill") : "实例"}投机解码 · {method}
            {p.numSpecTokens ? ` × ${p.numSpecTokens}` : ""}
            {["draft_model", "eagle3", "eagle", "dflash"].includes(method) &&
              "。独立草稿权重需在高级参数中附加 config.json。"}
          </p>
        );
      })}
    </>
  );
}
export function ScriptEstimate({
  result,
  onSelect,
}: {
  result: ReturnType<typeof scripts>;
  onSelect: (m: Model) => void;
}) {
  if (result.model) return null;
  const est = resolveEstimatedSkeletonFromPath(result.main.rawModelArg);
  return (
    <div className="st-callout">
      <p>路径未匹配模型。请附加实际权重目录中的 config.json，或从目录中选择结构。</p>
      {est && (
        <button
          type="button"
          data-testid="calc-resolver-guess-apply"
          className="mc-btn"
          onClick={() =>
            onSelect(describeModel("local", est, { kind: "estimate" }, JSON.parse(est.compactConfigJson!)))
          }
        >
          按名称推测骨架 · {est.pathClueGuess?.shortLabel}
        </button>
      )}
    </div>
  );
}
export default function ScriptImport({ current, apply }: DetailProps) {
  const { m, s, out } = current;
  const [incoming] = useState(() => workbenchHandoffStore.getState().calculatorScriptPayload);
  useEffect(() => {
    if (incoming) workbenchHandoffStore.consumeCalculatorScript();
  }, [incoming]);
  const [pd, separate] = useState(incoming?.topology === "pd");
  const [text, set] = useState(incoming?.scriptText ?? incoming?.prefillScriptText ?? "");
  const [decode, setD] = useState(incoming?.decodeScriptText ?? "");
  const [config, attach] = useState(incoming?.configJsonText ?? "");
  const [quantText, bind] = useState("");
  const [error, fail] = useState("");
  const [result, preview] = useState<ReturnType<typeof scripts>>();
  const [custom, choose] = useState<Model>();
  const [card, hardware] = useState<AscendCalcCardId>(incoming?.cardId ?? s.cardId);
  const [dCard, dHardware] = useState<AscendCalcCardId>(incoming?.decodeCardId ?? s.decode.cardId);
  const version = incoming?.version ?? s.version;
  const picked = custom ?? result?.model;
  const bound = useMemo(() => {
    if (!picked) return {};
    try {
      return { model: withQuant(picked, quantText) };
    } catch (e) {
      return { invalid: e instanceof Error ? e.message : "量化描述无效。" };
    }
  }, [picked, quantText]);
  const selected = bound.model ?? picked;
  const [precision, setPrecision] = useState<Partial<Record<number, Plan["weightPrecision"]>>>({});
  const prior = picked === m ? s : undefined;
  function clear() {
    fail("");
    preview(undefined);
    choose(undefined);
    setPrecision({});
  }
  function fill(sample?: ScriptSampleKind) {
    clear();
    attach("");
    bind("");
    const script = sample
      ? SAMPLE_DEPLOY_SCRIPTS[sample]
      : { single: out.commands[0], prefill: undefined, decode: out.commands[1] };
    separate(!!script.decode);
    set(script.single ?? script.prefill ?? "");
    setD(script.decode ?? "");
  }
  function parse() {
    clear();
    try {
      const next = scripts(
        normalizeUniversalServeCommand(text),
        pd ? normalizeUniversalServeCommand(decode) : undefined,
        version,
      );
      if (config) choose(importConfig(config));
      else if (next.model?.id === m.id || next.main.rawModelArg === "MODEL_PATH") choose(m);
      hardware(incoming?.cardId ?? next.main.extractedParams.suggestedCardId ?? s.cardId);
      dHardware(incoming?.decodeCardId ?? next.side?.extractedParams.suggestedCardId ?? s.decode.cardId);
      preview(next);
    } catch (e) {
      fail(e instanceof Error ? e.message : "请检查命令。");
    }
  }
  function submit() {
    if (!selected || !result || bound.invalid) return;
    try {
      const plan = importPlan(selected, result.bundle, version, card, dCard, prior);
      if (precision[0]) plan.weightPrecision = precision[0];
      if (precision[1]) plan.decode.weightPrecision = precision[1];
      else if (!plan.split) plan.decode.weightPrecision = plan.weightPrecision;
      apply(selected, plan);
    } catch (e) {
      fail(e instanceof Error ? e.message : "配置无法导入。");
    }
  }
  function file(asQuant = false) {
    return (
      <label className="st-file mc-btn">
        <Upload />
        {asQuant ? "附加量化描述" : "附加 config.json"}
        <input
          type="file"
          accept=".json,application/json"
          className="sr-only"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            try {
              const value = await readJsonFile(f, asQuant);
              if (asQuant) bind(value);
              else {
                choose(importConfig(value));
                attach(value);
              }
              fail("");
            } catch (e) {
              fail(e instanceof Error ? e.message : "文件无效");
            }
          }}
        />
      </label>
    );
  }
  return (
    <form
      className="st-form st-script"
      data-testid="calc-script-import-panel"
      onSubmit={(e) => {
        e.preventDefault();
        if (result) submit();
        else parse();
      }}
    >
      <div className="st-row">
        <div className="mc-options">
          {["自动识别", "P / D 双命令"].map((label, i) => (
            <button
              type="button"
              key={label}
              aria-pressed={!!i === pd}
              onClick={() => {
                separate(!!i);
                clear();
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <button type="button" className="st-text" onClick={() => fill()}>
          填入当前方案
        </button>
      </div>
      <select
        aria-label="填入示例命令"
        value=""
        onChange={(e) => {
          if (e.target.value) fill(e.target.value as ScriptSampleKind);
        }}
      >
        <option value="">填入示例命令…</option>
        {Object.entries(SAMPLE_DEPLOY_SCRIPTS).map(([k, sample]) => (
          <option key={k} value={k}>
            {sample.label}
          </option>
        ))}
      </select>
      <p>
        {incoming?.sourceLabel && incoming.sourceLabel + " · "}vLLM-Ascend {version} ·
        在本浏览器解析，不执行脚本。支持多行命令与环境变量。请先移除敏感信息。
      </p>
      <label>
        {pd ? "Prefill 启动命令" : "启动命令"}
        <textarea
          required
          spellCheck={false}
          data-testid={pd ? "calc-script-prefill-textarea" : "calc-script-single-textarea"}
          value={text}
          placeholder="vllm serve Qwen/Qwen3-8B --tensor-parallel-size 2"
          onChange={(e) => {
            set(e.target.value);
            clear();
          }}
        />
      </label>
      {pd && (
        <label>
          Decode 启动命令
          <textarea
            required
            data-testid="calc-script-decode-textarea"
            spellCheck={false}
            value={decode}
            onChange={(e) => {
              setD(e.target.value);
              clear();
            }}
          />
        </label>
      )}
      <div className="st-row">
        {file()}
        {file(true)}
        {config && (
          <button
            type="button"
            onClick={() => {
              attach("");
              clear();
            }}
          >
            移除配置
          </button>
        )}
        {quantText && (
          <button type="button" onClick={() => bind("")}>
            移除量化描述
          </button>
        )}
      </div>
      {result && (
        <>
          <div className="st-import-summary">
            <strong>
              {result.side ? "Prefill / Decode 分离" : "混部"}
              {result.bundle.autoSplitFromSinglePaste ? " · 已自动拆分" : ""}
            </strong>
            {result.list.map((cmd, i) => {
              const p = cmd.extractedParams;
              const selectedPrecision =
                precision[i] ??
                scriptPrecision(selected, cmd, i ? prior?.decode.weightPrecision : prior?.weightPrecision);
              return (
                <div key={cmd === result.main ? "main" : "decode"} className="st-script-side">
                  <p>
                    {result.side ? (i ? "Decode" : "Prefill") : "实例"}　{cmd.rawModelArg ?? "未识别模型"} ·
                    TP {p.tpSize ?? 1} / DP {p.dpSize ?? 1} / PP {p.ppSize ?? 1}
                  </p>
                  {cmd.parseWarnings.map((msg) => (
                    <p key={msg}>{msg}</p>
                  ))}
                  {cmd.unmappedFlags.length > 0 && <p>未计入　{cmd.unmappedFlags.join("、")}</p>}
                  {cmd.unresolvedEnvVars.length > 0 && <p>未展开　{cmd.unresolvedEnvVars.join("、")}</p>}
                  <label>
                    {result.side ? (i ? "Decode" : "Prefill") : "实例"}权重精度
                    <select
                      value={selectedPrecision}
                      onChange={(e) =>
                        setPrecision({ ...precision, [i]: e.target.value as Plan["weightPrecision"] })
                      }
                    >
                      {Object.entries(quant).map(([k, title]) => (
                        <option key={k} value={k}>
                          {title}
                        </option>
                      ))}
                    </select>
                  </label>
                  {cmd.parsed.rawQuantization === "ascend" && (
                    <p>
                      ascend 只指定量化后端。请核对权重位宽{quantText ? "，应用时优先读取附加的模块描述" : ""}
                      。
                    </p>
                  )}
                  {selected?.source.quantHint?.suggestedPrecision &&
                    selectedPrecision !== selected.source.quantHint.suggestedPrecision && (
                      <p role="alert">精度与模块描述不符，按所选精度试算。</p>
                    )}
                </div>
              );
            })}
            <ScriptSummary result={result} model={selected} />
            <p>
              未指定的并行度按 1，序列与调度缺省值按工作台假设补齐。只回填识别到的部署设置，原脚本不会保存。
            </p>
          </div>
          <div className="st-fields">
            <label>
              核对模型结构
              <select
                value={selected?.id ?? ""}
                onChange={(e) => {
                  setPrecision({});
                  choose(e.target.value === m.id ? m : getCatalogModel(e.target.value));
                }}
              >
                <option value="" disabled>
                  请选择模型或附加配置
                </option>
                {[
                  ...new Map([...(custom ? [custom] : []), m, ...catalog].map((x) => [x.id, x])).values(),
                ].map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} · {originLabel[item.origin.kind]}
                  </option>
                ))}
              </select>
            </label>
            {result.list.map((cmd, i) => (
              <label key={cmd === result.main ? "main" : "decode"}>
                {result.side ? (i ? "Decode" : "Prefill") : "目标"}硬件
                <select
                  value={i ? dCard : card}
                  onChange={(e) => (i ? dHardware : hardware)(e.target.value as AscendCalcCardId)}
                >
                  {ASCEND_CALC_CARDS.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.shortName}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          {!custom && <ScriptEstimate result={result} onSelect={choose} />}
          {selected?.origin.kind === "estimate" && (
            <p>骨架仅适合估量级。需要真实 config.json 才能核对层结构、显存和适配。</p>
          )}
        </>
      )}
      {bound.invalid && <p role="alert">{bound.invalid}</p>}
      {error && <p role="alert">{error}</p>}
      <button className="mc-primary" type="submit" disabled={!!result && (!selected || !!bound.invalid)}>
        {result ? (
          <>
            应用到工作台 <ArrowRight />
          </>
        ) : (
          <>
            <Search />
            解析命令
          </>
        )}
      </button>
    </form>
  );
}
