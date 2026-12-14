import { ChevronRight, Copy, ExternalLink } from "lucide-react";
import { useState } from "react";
import {
  type AscendKnobSpec,
  applyKnobFixAction,
  formatKnobVersionRangeLabel,
  getKnobDisplayName,
  type KnobEntryKind,
  type KnobEvaluationResult,
  type KnobSandboxContext,
  type KnobSelectionMap,
  stringifyLosslessJson,
  URL_SEL_CORRUPT_SENTINEL_PREFIX,
} from "../../sim/knobs";
import { buildFixActionPreviewLines } from "./knobLink";
import { copyTextToClipboard } from "./workbenchHandoff";
import "./KnobEditor.css";

export interface Recipe {
  context: KnobSandboxContext;
  selections: KnobSelectionMap;
}
export type Source = "all" | KnobEntryKind;
export function SourceSelect({ value, change }: { value: Source; change: (v: Source) => void }) {
  return (
    <select aria-label="参数入口" value={value} onChange={(e) => change(e.target.value as Source)}>
      <option value="all">全部入口</option>
      <option value="env">环境变量</option>
      <option value="cli_core">CLI</option>
      <option value="additional_config">additional_config</option>
    </select>
  );
}

const severity = {
  blocker: "启动阻断",
  "silent-reset": "静默改写",
  "perf-trap": "性能风险",
  synergy: "组合建议",
};
const safe = (value: unknown) =>
  String(value ?? "未指定").includes(URL_SEL_CORRUPT_SENTINEL_PREFIX) ? "值无效" : String(value ?? "未指定");
export function KnobEditor({
  context,
  selections,
  result,
  matches,
  update,
}: Recipe & {
  result: KnobEvaluationResult;
  matches: readonly AscendKnobSpec[];
  update: (next: Recipe) => void;
}) {
  return (
    <div className="kn-fields">
      {result.findings.length > 0 && (
        <div className="kn-findings">
          {result.findings.map((f) => {
            const fix = f.fixAction;
            const lines = fix ? buildFixActionPreviewLines(fix, context, selections) : [];
            return (
              <details key={f.id} open={f.severity === "blocker"}>
                <summary>
                  <span data-level={f.severity}>{severity[f.severity]}</span>
                  {f.title}
                </summary>
                <p>{f.detail}</p>
                {fix && lines.length > 0 && (
                  <>
                    <pre>{lines.map((l) => safe(l.text)).join("\n")}</pre>
                    <button
                      type="button"
                      className="kn-action"
                      onClick={() => update(applyKnobFixAction(context, selections, fix))}
                    >
                      {fix.label}
                    </button>
                  </>
                )}
              </details>
            );
          })}
        </div>
      )}
      {matches.map((k) => {
        const opts = k.recommendedValuesByVersion?.[context.version] ?? k.recommendedValues;
        const val = selections[k.id];
        const idx = opts.findIndex((o) => o.value === val);
        const supported = k.statusByVersion[context.version] === "supported";
        const value = result.activeKnobs.find((v) => v.spec.id === k.id);
        return (
          <section data-testid={"knob-card-" + k.id} key={k.id}>
            <div className="kn-line">
              <code>{k.name}</code>
              <select
                aria-label={k.name}
                value={val === undefined ? "" : String(idx)}
                disabled={!supported && val === undefined}
                onChange={(e) => {
                  const v = e.target.value;
                  const next = { ...selections };
                  if (!v) delete next[k.id];
                  else if (opts[Number(v)]) next[k.id] = opts[Number(v)]!.value;
                  update({ context, selections: next });
                }}
              >
                <option value="">{supported ? "未指定" : "版本不支持"}</option>
                {idx === -1 && val !== undefined && (
                  <option value="-1" disabled>
                    {safe(val)}
                  </option>
                )}
                {opts.map((o, i) => (
                  <option
                    data-testid={`knob-val-${k.id}-${String(o.value)}`}
                    value={i}
                    disabled={!supported}
                    key={o.label}
                  >
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            <p>{k.summaryZh}</p>
            {value?.overriddenByRuleId && (
              <p>
                生效值　<del>{safe(val)}</del> → {safe(value.effectiveValue)}
              </p>
            )}
            <details>
              <summary>
                <ChevronRight />
                适用条件与代价　{formatKnobVersionRangeLabel(k, context.version)}
              </summary>
              <p>
                {k.defaultSummary}　{k.mechanismZh}
              </p>
              <p>
                {k.tradeoffZh} {k.replacementHintZh}
              </p>
              <a
                href={"#/wiki/" + k.wikiPageId + (k.wikiAnchor ? "#" + k.wikiAnchor : "")}
                target="_blank"
                rel="noreferrer"
              >
                查看依据 <ExternalLink />
              </a>
            </details>
          </section>
        );
      })}
      {!matches.length && <p data-testid="knob-empty-catalog">没有找到匹配项。请核对拼写或版本。</p>}
    </div>
  );
}

export function KnobPreview({
  command,
  config,
  blocked,
  changes,
  original,
  selections,
}: {
  command: string;
  config: Record<string, unknown>;
  blocked: boolean;
  changes: string[];
  original: KnobSelectionMap;
  selections: KnobSelectionMap;
}) {
  const [status, mark] = useState("");
  const json = stringifyLosslessJson(config, 2);
  function copy(text: string, key: string, title: string) {
    return (
      <button
        type="button"
        className="kn-action"
        data-testid={"knob-copy-" + key}
        disabled={blocked}
        onClick={async () => mark((await copyTextToClipboard(text)) ? key + text : "failed")}
      >
        <Copy />
        {status === key + text ? "已复制" : title}
      </button>
    );
  }
  return (
    <div className="kn-preview">
      {changes.map((k) => (
        <p key={k}>
          {getKnobDisplayName(k)}　{safe(original[k])} → {safe(selections[k])}
        </p>
      ))}
      {blocked && <p role="alert">请先解决启动阻断，再复制配置。</p>}
      <pre data-testid="knob-shell-preview">{command}</pre>
      <div className="kn-line">
        {copy(command, "cmd", "复制命令")}
        {copy(json, "json", "复制 additional_config")}
      </div>
      {status === "failed" && <p role="status">浏览器无法写入剪贴板，请手动复制。</p>}
      <details>
        <summary>查看 additional_config</summary>
        <pre data-testid="knob-json-preview">{json}</pre>
      </details>
    </div>
  );
}
