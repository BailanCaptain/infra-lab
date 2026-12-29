/** Shared wire contract. Durations are inclusive event sums, never wall time. */
export interface KernelRow {
  name: string;
  count: number;
  totalUs: number;
}

export interface TraceSummaryV1 {
  version: 1;
  topKernels: KernelRow[];
  omittedKernels: number;
}

export const MAX_TRACE_BYTES = 5 * 1024 * 1024;
export const MAX_KERNELS = 4096;
export const MAX_NAME_LENGTH = 512;
const hint = "请用 infra-lab-mcp summarize-trace trace.json > summary.json 生成摘要。";

function checkSize(bytes: number) {
  if (bytes > MAX_TRACE_BYTES) throw new Error(`摘要超过 5 MB。${hint}`);
}

function record(x: unknown): x is Record<string, unknown> {
  return typeof x === "object" && x !== null && !Array.isArray(x);
}

export function normalizeTraceSummary(input: unknown): TraceSummaryV1 {
  const data = Array.isArray(input) ? { topKernels: input } : input;
  if (
    !record(data) ||
    (data.version !== undefined && data.version !== 1) ||
    !Array.isArray(data.topKernels) ||
    !data.topKernels.length ||
    data.topKernels.length > MAX_KERNELS ||
    Object.keys(data).some((k) => !["version", "topKernels", "omittedKernels"].includes(k))
  ) {
    throw new Error(`需要包含 1–${MAX_KERNELS} 行的 Top-Kernel 数组或 v1 摘要。${hint}`);
  }
  const omittedKernels = data.omittedKernels === undefined ? 0 : data.omittedKernels;
  if (typeof omittedKernels !== "number" || !Number.isSafeInteger(omittedKernels) || omittedKernels < 0)
    throw new Error("omittedKernels 必须为非负整数。");
  const names = new Set<string>();
  const topKernels = data.topKernels.map((row: unknown, i) => {
    const error = new Error(`第 ${i + 1} 行需要唯一的 name、正整数 count 和非负微秒数 totalUs。`);
    if (!record(row) || Object.keys(row).length !== 3) throw error;
    const { name, count, totalUs } = row;
    if (
      typeof name !== "string" ||
      !name.trim() ||
      name.length > MAX_NAME_LENGTH ||
      names.has(name.trim()) ||
      typeof count !== "number" ||
      !Number.isSafeInteger(count) ||
      count <= 0 ||
      typeof totalUs !== "number" ||
      !Number.isFinite(totalUs) ||
      totalUs < 0
    )
      throw error;
    names.add(name.trim());
    return { name: name.trim(), count, totalUs };
  });
  topKernels.sort((a, b) => b.totalUs - a.totalUs);
  return { version: 1, topKernels, omittedKernels };
}

export function parseTraceSummary(text: string) {
  checkSize(new TextEncoder().encode(text).byteLength);
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error(`无法解析 JSON。${hint}`);
  }
  return normalizeTraceSummary(data);
}

export async function readTraceSummary(file: Pick<Blob, "size" | "text">) {
  checkSize(file.size);
  return parseTraceSummary(await file.text());
}
