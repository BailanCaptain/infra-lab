import { FileUp } from "lucide-react";
import { useRef } from "react";
import { duration, compactNumber as num } from "./perfFormat";
import { useTraffic } from "./TrafficProvider";
import "./trafficSource.css";

const example = '[{"arrivalMs":0,"input":768,"output":96},{"arrivalMs":45,"input":4096,"output":240}]';
export function TrafficSource({ search = false }: { search?: boolean }) {
  const { source, loading, error, read } = useTraffic();
  const file = useRef<HTMLInputElement>(null);
  const s = source?.stats;
  return (
    <fieldset className="st-traffic" aria-label="本地请求轨迹">
      <div className="st-row">
        <input
          ref={file}
          hidden
          type="file"
          aria-label="选择请求轨迹 JSON"
          accept=".json,application/json"
          onChange={(e) => {
            const selected = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (selected) read(selected);
          }}
        />
        <button type="button" className="mc-btn" onClick={() => file.current?.click()}>
          <FileUp />
          {source ? "更换轨迹" : "导入轨迹 JSON"}
        </button>
        {(source || loading || error) && (
          <button type="button" className="st-text" onClick={() => read()}>
            {loading ? "取消读取" : "清除轨迹"}
          </button>
        )}
        <span>仅在当前工作台内存中使用</span>
      </div>
      {loading && <p role="status">正在检查请求字段与到达时间…</p>}
      {error && (
        <p className="pf-alert" role="alert">
          {error}
        </p>
      )}
      {s && (
        <>
          <div className="st-traffic-data">
            <span>
              请求 <b>{s.requests}</b>
            </span>
            <span>
              到达跨度 <b>{s.spanMs === 0 ? "同一时刻" : duration(s.spanMs)}</b>
            </span>
            <span>
              最忙 1 秒 <b>{s.peakInSecond} 条</b>
            </span>
            <span>
              最长上下文 <b>{num(s.maxContext)}</b>
            </span>
            <span>
              P95 输入 / 输出{" "}
              <b>
                {num(s.input.p95, 2)} / {num(s.output.p95, 2)}
              </b>
            </span>
          </div>
          <p>
            按文件中的到达时刻和逐条长度回放，客户端排队计入达标判断。
            {search && "搜索列表按原固定长度筛出，未列出的配置不会参与对照。"}
            {s.cachedTokens > 0 &&
              "命中 " + num(s.cachedTokens) + " tokens。确认各部署能复用相同前缀，分池仅支持冷拉取。"}
          </p>
        </>
      )}
      <details>
        <summary>轨迹格式与示例</summary>
        <p>
          仅提供相对到达时间 arrivalMs（毫秒）、输入 input 与输出 output（token 数）。可选 cachedTokens
          表示本次可直接复用的整块前缀长度。请按目标模型的分词器计数。
        </p>
        <code>{example}</code>
        <p>UTF-8 JSON 数组，最多 262144 条、32 MiB。请去除原文、标识符和其他字段。不会上传或随方案保存。</p>
      </details>
    </fieldset>
  );
}
