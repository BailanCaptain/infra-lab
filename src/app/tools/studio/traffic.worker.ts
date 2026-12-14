import { maxTraceBytes, readRequestTrace, traceStats } from "../../../sim/pareto/a3/requestTrace";

self.onmessage = async ({ data: file }: MessageEvent<File>) => {
  try {
    if (file.size > maxTraceBytes) throw Error("请求轨迹文件超过 32 MiB");
    const jobs = readRequestTrace(await file.text());
    self.postMessage({ source: { jobs, stats: traceStats(jobs) } });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : "请求轨迹读取失败" });
  }
};
