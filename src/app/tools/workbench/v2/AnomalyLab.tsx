import "@/design/anomaly-lab.css";
import { ArrowRight, BookOpen, Upload, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router";
import {
  type AnomalyCase,
  anomalyCases,
  measuredContext as context,
  localAnomaly,
  measuredSource,
} from "@/content/wiki/anomalyCases";
import { workshopLink } from "@/content/wiki/labLearningIntent";
import { readTraceSummary } from "@/sim/pareto/a3/traceSummary";

function Breakdown({ item }: { item: AnomalyCase }) {
  const rows =
    item.tpot?.map((r) => ({
      name: r.name,
      value: r.ms,
      label: r.ms.toFixed(2),
      count: null,
      role: "control",
    })) ??
    item.kernels.map((r) => ({
      name: r.name,
      value: r.totalUs,
      label: r.totalUs.toLocaleString(
        "en-US",
        item.provenance === "M"
          ? { minimumFractionDigits: 2, maximumFractionDigits: 2 }
          : { maximumSignificantDigits: 14 },
      ),
      count: r.count,
      role: r.role,
    }));
  const max = Math.max(...rows.map((r) => r.value));
  return (
    <div className="al-breakdown">
      <table>
        <thead>
          <tr>
            <th>{item.tpot ? "部署方式" : "算子 / 事件"}</th>
            {!item.tpot && <th>次数</th>}
            <th colSpan={2}>{item.tpot ? "TPOT · ms" : "累计时长 · µs"}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name}>
              <th scope="row">{r.name}</th>
              {r.count !== null && <td>{r.count}</td>}
              <td className="al-track">
                <div>
                  <i data-role={r.role} style={{ width: `${max ? (r.value / max) * 100 : 0}%` }} />
                </div>
              </td>
              <td>{r.label}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function AnomalyLab({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const [item, select] = useState<AnomalyCase>(anomalyCases[0]!);
  const [local, setLocal] = useState<AnomalyCase>();
  const [error, setError] = useState("");
  const [drag, setDrag] = useState(false);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const choose = (value: AnomalyCase) => {
    generation.current++;
    setError("");
    select(value);
  };
  async function load(file?: File) {
    if (!file) return;
    const id = ++generation.current;
    try {
      const result = localAnomaly(await readTraceSummary(file));
      if (id !== generation.current) return;
      setLocal(result);
      choose(result);
    } catch (e) {
      if (id === generation.current) setError(e instanceof Error ? e.message : "读取文件失败");
    }
  }
  const measured = item.provenance === "M";
  return createPortal(
    <dialog ref={dialog} className="anomaly-lab" aria-labelledby="al-title" onClose={onClose}>
      <div className="al-top">
        <h2 id="al-title">异常档案</h2>
        <button type="button" aria-label="关闭异常档案" onClick={() => dialog.current?.close()}>
          <X size={18} />
        </button>
      </div>
      <div className="al-grid">
        <aside>
          <h3>910B3 · 真机实测</h3>
          {[...anomalyCases, ...(local ? [local] : [])].map((c, i) => (
            <button
              key={c.intent.caseId ?? "local"}
              type="button"
              aria-pressed={item === c}
              onClick={() => choose(c)}
            >
              <span>{c === local ? "↳" : `0${i + 1}`}</span>
              {c.title}
            </button>
          ))}
          <input
            ref={fileInput}
            hidden
            aria-label="选择轨迹摘要"
            type="file"
            accept=".json,application/json"
            onChange={(e) => {
              void load(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            className="al-drop"
            data-drag={drag}
            onClick={() => fileInput.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              void load(e.dataTransfer.files[0]);
            }}
          >
            <Upload size={18} />
            拖入或选择摘要
            <small>Top-Kernel JSON · ≤ 5 MB</small>
          </button>
          <p>只在本机读取。大文件请先运行</p>
          <code>infra-lab-mcp summarize-trace trace.json &gt; summary.json</code>
          {error && <p role="alert">{error}</p>}
        </aside>
        <article>
          <div className="al-meta">
            <strong data-measured={measured}>
              {measured ? `[M] ${context.device} · ${context.version}` : "用户导入 · 未核验"}
            </strong>
            {measured && (
              <span>
                CANN {context.cann} · vllm-ascend@{context.ascend} · vllm@{context.vllm}
              </span>
            )}
          </div>
          <h3 aria-live="polite">{item.title}</h3>
          <p>{item.context}</p>
          <Breakdown key={item.title} item={item} />
          <small>{item.scope} · 条长相对本表最大值</small>
          <dl>
            <dt>观测</dt>
            <dd>{item.observation}</dd>
            <dt>判读边界</dt>
            <dd>{item.boundary}</dd>
          </dl>
          {measured && (
            <p className="al-source">
              CANNLab 同机真机采集，已对齐 releases/v0.34.0（CANN 9.3.0）正式基线。
              <br />
              {context.benchmark}
            </p>
          )}
          <footer>
            <BookOpen size={15} aria-hidden />
            {measured && <Link to={`/wiki/${measuredSource}`}>实测原文</Link>}
            <Link to={{ pathname: `/wiki/${item.intent.pageId}`, hash: item.intent.anchor ?? "" }}>
              {item.concept}
            </Link>
            {item.related && <Link to={`/wiki/${item.related.pageId}`}>{item.related.title}</Link>}
            <Link className="al-launch" {...workshopLink(item.intent)}>
              前往工坊 <ArrowRight size={15} />
            </Link>
          </footer>
        </article>
      </div>
    </dialog>,
    document.body,
  );
}
