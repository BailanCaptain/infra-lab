import { ArrowRight, Copy, Download, GitCompareArrows, Save, Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ensureModelslimLoaded, tryGetWeightCatalog } from "../../../sim/modelspec/modelslim";
import { copyTextToClipboard } from "../workbenchHandoff";
import { fileLimit, pack, unpack } from "./archive";
import type { DetailProps } from "./Details";
import { quant, solve } from "./plan";
import { shareLink } from "./route";

const hasModelscopeWeightRef = (rawJson: string) => /"kind"\s*:\s*"modelscope"/.test(rawJson);

async function unpackPlanAsync(rawJson: string) {
  if (tryGetWeightCatalog() === null && hasModelscopeWeightRef(rawJson)) {
    await ensureModelslimLoaded();
  }
  return unpack(rawJson);
}

const prefix = "infra-lab.studio.v1.";
function savedPlans() {
  const list = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(prefix)) continue;
      try {
        const { title } = JSON.parse(localStorage.getItem(key) ?? "{}");
        list.push({ key, title: String(title).slice(0, 100), saved: Number(key.slice(prefix.length)) });
      } catch {
        list.push({ key, title: "无法读取的方案", saved: 0 });
      }
    }
  } catch {
    return [];
  }
  return list.sort((a, b) => b.saved - a.saved);
}
export default function Plans({ current, apply, compare, view }: DetailProps) {
  const { m, s, w } = current;
  const [name, rename] = useState(`${m.name} · ${quant[s.weightPrecision]} · TP${s.tpSize} DP${s.dpSize}`);
  const [saved, refresh] = useState(savedPlans);
  const [notice, say] = useState("");
  const [error, fail] = useState("");
  const [undo, remember] = useState<{ key: string; json: string }>();
  const [preview, review] = useState<ReturnType<typeof unpack>>();
  const input = useRef<HTMLInputElement>(null);
  const loadSeqRef = useRef(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      loadSeqRef.current++;
    };
  }, []);
  async function run(action: () => void | Promise<void>) {
    fail("");
    say("");
    try {
      await action();
    } catch (e) {
      if (!mountedRef.current) return;
      fail(
        e instanceof DOMException
          ? "浏览器无法保存，可能空间不足或禁止存储，请直接导出文件。"
          : e instanceof Error
            ? e.message
            : "操作未完成。",
      );
    }
  }
  async function open(json: string, asBase = false) {
    const seq = ++loadSeqRef.current;
    const config = await unpackPlanAsync(json);
    if (!mountedRef.current || seq !== loadSeqRef.current) return;
    if (asBase) compare({ ...config, out: solve(config.m, config.s, config.w.isolated) });
    else apply(config.m, config.s, config.w);
  }
  return (
    <div className="st-form st-library">
      <label>
        方案名称
        <input maxLength={100} value={name} onChange={(e) => rename(e.target.value)} />
      </label>
      <div className="st-actions">
        <button
          type="button"
          className="mc-primary"
          onClick={() =>
            run(() => {
              const key = prefix + Date.now();
              localStorage.setItem(key, pack(current, name));
              refresh(savedPlans());
              say("已在本浏览器保存新版本。");
            })
          }
        >
          <Save />
          保存到本机
        </button>
        <button
          type="button"
          className="mc-btn"
          onClick={() =>
            run(() => {
              const data = pack(current, name);
              const a = document.createElement("a");
              const url = URL.createObjectURL(new Blob([data], { type: "application/json" }));
              a.href = url;
              a.download = (name.replace(/[^\p{L}0-9_.-]+/gu, "-") || "infer") + ".json";
              a.click();
              setTimeout(() => URL.revokeObjectURL(url), 3000);
            })
          }
        >
          <Download />
          导出 JSON
        </button>
        <button
          type="button"
          className="mc-btn"
          onClick={() =>
            run(async () => {
              const url = shareLink(m, s, w, view);
              if (!(await copyTextToClipboard(url))) throw Error("浏览器不允许复制链接，请导出文件。");
              say("方案链接已复制。");
            })
          }
        >
          <Copy />
          复制分享链接
        </button>
        <button type="button" className="mc-btn" onClick={() => input.current?.click()}>
          <Upload />
          打开文件
        </button>
        <input
          ref={input}
          type="file"
          hidden
          aria-label="导入方案文件"
          accept=".json,application/json"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file)
              void run(async () => {
                const seq = ++loadSeqRef.current;
                review(undefined);
                if (file.size > fileLimit) throw Error("方案文件超过 40 MiB。");
                const unpacked = await unpackPlanAsync(await file.text());
                if (!mountedRef.current || seq !== loadSeqRef.current) return;
                review(unpacked);
              });
          }}
        />
      </div>
      <p>
        保存部署参数和服务目标，打开时重新计算。模型路径会替换为占位符，不含脚本、日志和固定基准。分享链接包含模型结构和版本，请确认可以分享。
      </p>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {preview && (
        <div className="st-import-summary">
          <strong>{preview.title}</strong>
          <p>
            {preview.m.name} · {quant[preview.s.weightPrecision]} · {preview.s.version} · {preview.w.input} →{" "}
            {preview.w.output} tokens
          </p>
          <div className="st-actions">
            <button
              type="button"
              className="mc-btn"
              onClick={() => compare({ ...preview, out: solve(preview.m, preview.s, preview.w.isolated) })}
            >
              <GitCompareArrows />
              用作基准
            </button>
            <button
              type="button"
              className="mc-primary"
              onClick={() => apply(preview.m, preview.s, preview.w)}
            >
              载入方案
              <ArrowRight />
            </button>
          </div>
        </div>
      )}
      <div className="st-row">
        <strong>本机方案 · {saved.length}</strong>
        {undo && (
          <button
            className="st-text"
            type="button"
            onClick={() =>
              run(() => {
                localStorage.setItem(undo.key, undo.json);
                remember(undefined);
                refresh(savedPlans());
              })
            }
          >
            撤销删除
          </button>
        )}
      </div>
      <div>
        {saved.map((item) => (
          <div className="st-row st-saved" key={item.key}>
            <span>
              {item.title}
              <small>{new Date(item.saved).toLocaleString()}</small>
            </span>
            <button
              type="button"
              className="mc-btn"
              onClick={() => run(() => open(localStorage.getItem(item.key) ?? "", true))}
            >
              用作基准
            </button>
            <button
              type="button"
              className="mc-btn"
              onClick={() => run(() => open(localStorage.getItem(item.key) ?? ""))}
            >
              载入
            </button>
            <button
              type="button"
              aria-label={"删除 " + item.title}
              onClick={() =>
                run(() => {
                  remember({ key: item.key, json: localStorage.getItem(item.key) ?? "" });
                  localStorage.removeItem(item.key);
                  refresh(savedPlans());
                })
              }
            >
              <Trash2 />
            </button>
          </div>
        ))}
        {!saved.length && <p>保存后，可以载入旧版本，或用它和当前方案对比。</p>}
      </div>
    </div>
  );
}
