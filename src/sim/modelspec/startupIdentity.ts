import type { DeployPlanReport } from "./deployCalculator";

const fields = {
  tensor_parallel_size: "tpSize",
  data_parallel_size: "dpSize",
  pipeline_parallel_size: "ppSize",
  prefill_context_parallel_size: "pcpSize",
  decode_context_parallel_size: "dcpSize",
  gpu_memory_utilization: "gpuMemoryUtilization",
  num_speculative_tokens: "numSpecTokens",
  max_model_len: "maxModelLen",
  max_num_batched_tokens: "maxNumBatchedTokens",
  max_num_seqs: "maxNumSeqs",
  enable_expert_parallel: "enableEp",
  max_cudagraph_capture_size: "maxCudagraphCaptureSize",
  cudagraph_mode: "cudagraphMode",
  cudagraph_capture_sizes: "cudagraphCaptureSizes",
  enforce_eager: "enforceEager",
} as const satisfies Record<string, keyof DeployPlanReport["inputSummary"]>;

type Field = keyof typeof fields;
export type StartupSettings = Partial<
  Record<Field, number | boolean | DeployPlanReport["inputSummary"]["cudagraphMode"] | number[]>
>;

/** Extract a narrow whitelist from vLLM's Python repr (or JSON mirrors).
 * Never evaluate a log or retain the args line, which may include credentials.
 * Ignore missing / inferred settings. Agreement does not verify the checkpoint. */
export function readStartupSettings(line: string): StartupSettings | undefined {
  const prefix = /\bnon-default args:\s*\{/i.exec(line);
  if (!prefix) return;
  const row: StartupSettings = {};
  // The draft can run eager under a graphed target. Match only named scopes
  // one level deep, never quoted representations of nested arguments.
  const text = line.slice(prefix.index + prefix[0].length);
  const tokenAt = /\s*:\s*(-?\d+(?:\.\d+)?|true|false)\s*(?=[,}])/iy;
  const dictionary = /\s*:\s*\{/y;
  const modeAt =
    /\s*:\s*(?:<CUDAGraphMode\.|["'])(NONE|PIECEWISE|FULL_DECODE_ONLY|FULL_AND_PIECEWISE|FULL)(?=[:'"])/y;
  const sizesAt = /\s*:\s*\[\s*(\d+(?:\s*,\s*\d+)*)\s*,?\s*\]/y;
  const scopeAt = new Map<number, string>();
  let depth = 1,
    scope: string | undefined;
  for (const m of text.matchAll(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[{}[\]()]/g)) {
    const v = m[0];
    if ("{[(".includes(v)) {
      if (depth === 1) scope = scopeAt.get(m.index);
      depth++;
      continue;
    }
    if ("}])".includes(v)) {
      if (--depth === 0) break;
      continue;
    }
    const field = v.slice(1, -1);
    const next = m.index + v.length;
    if (depth === 1 && (field === "speculative_config" || field === "compilation_config")) {
      dictionary.lastIndex = next;
      if (dictionary.test(text)) scopeAt.set(dictionary.lastIndex - 1, field);
    }
    if (!Object.hasOwn(fields, field)) continue;
    const graph = field.includes("cudagraph_");
    if (
      depth !== 1 &&
      !(
        depth === 2 &&
        ((scope === "speculative_config" && field === "num_speculative_tokens") ||
          (scope === "compilation_config" && graph))
      )
    )
      continue;
    if (field === "cudagraph_mode") {
      modeAt.lastIndex = next;
      const mode = modeAt.exec(text)?.[1];
      if (mode) row.cudagraph_mode = mode as DeployPlanReport["inputSummary"]["cudagraphMode"];
      continue;
    }
    if (field === "cudagraph_capture_sizes") {
      sizesAt.lastIndex = next;
      const values = sizesAt.exec(text)?.[1];
      if (values) row.cudagraph_capture_sizes = values.split(",").map(Number);
      continue;
    }
    tokenAt.lastIndex = next;
    const token = tokenAt.exec(text)?.[1]?.toLowerCase();
    if (!token) continue;
    const value = token === "true" || token === "false" ? token === "true" : Number(token);
    if (field === "max_model_len" && value === -1) continue;
    row[field as Field] = value;
  }
  return Object.keys(row).length ? row : undefined;
}

export function checkStartupSettings(
  log: { launchSettings?: readonly StartupSettings[]; gpuMemoryUtilization: number | null },
  target: DeployPlanReport["inputSummary"],
) {
  const rows = log.launchSettings ?? [];
  function check(field: Field, actual: unknown) {
    const expected = target[fields[field]];
    // Explicit conflicts only. Unspecified graph caps can be resolved by
    // platform defaults at runtime, so matching the other fields is not proof.
    if (
      expected === undefined &&
      (field === "max_cudagraph_capture_size" || field === "cudagraph_capture_sizes")
    )
      return;
    if (Array.isArray(actual) && Array.isArray(expected)) {
      const canonical = (values: number[]) =>
        Array.from(new Set(values))
          .sort((a, b) => a - b)
          .join(",");
      if (canonical(actual) === canonical(expected)) return;
    }
    if (typeof actual === "number" && typeof expected === "number" && Math.abs(actual - expected) < 1e-8)
      return;
    if (actual !== expected) throw Error(`启动日志的 ${field} 为 ${actual}，与当前方案的 ${expected} 不一致`);
  }
  if (log.gpuMemoryUtilization !== null) check("gpu_memory_utilization", log.gpuMemoryUtilization);
  for (const row of rows) {
    for (const field of Object.keys(row) as Field[]) check(field, row[field]);
  }
}
