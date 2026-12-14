import { readMeasurement, readTrafficWindow } from "../../../sim/pareto/a3/measurements";
import {
  maxTraceBytes,
  type RequestTrace,
  readRequestTrace,
  traceStats,
} from "../../../sim/pareto/a3/requestTrace";
import type { MeasurementImportOutput } from "./studioWorkerProtocol";

const MAX_MEASUREMENT_BYTES = 64 * 1024 * 1024;

// Never send prompts, generations, log text or host metadata back to the UI.
export async function runMeasurementImport(file: File): Promise<MeasurementImportOutput> {
  if (file.size > MAX_MEASUREMENT_BYTES) {
    throw Error("单次最多读取 64 MiB。");
  }
  const text = await file.text();
  return /^\s*[[{]/.test(text) || /\.json$/i.test(file.name)
    ? { report: readMeasurement(text) }
    : { window: readTrafficWindow(text) };
}

export async function runTrafficImport(file: File): Promise<RequestTrace> {
  if (file.size > maxTraceBytes) {
    throw Error("请求轨迹文件超过 32 MiB");
  }
  const jobs = readRequestTrace(await file.text());
  return { jobs, stats: traceStats(jobs) };
}
