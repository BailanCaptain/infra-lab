import { type BenchReport, readTrafficWindow, type TrafficWindow } from "../../../sim/pareto/a3/measurements";
import { readMeasurement } from "./measurement";

export type ImportReply = { report: BenchReport } | { window: TrafficWindow } | { error: string };

// Never send prompts, generations, log text or host metadata back to the UI.
self.onmessage = async ({ data: file }: MessageEvent<File>) => {
  let answer: ImportReply;
  try {
    if (file.size > 64 * 1024 * 1024) throw Error("单次最多读取 64 MiB。");
    const text = await file.text();
    answer =
      /^\s*[[{]/.test(text) || /\.json$/i.test(file.name)
        ? { report: readMeasurement(text) }
        : { window: readTrafficWindow(text) };
  } catch (e) {
    answer = { error: e instanceof Error ? e.message : "文件读取失败。" };
  }
  self.postMessage(answer);
};
