import type { ModelSpec } from "./types";

/** MRv1's idle DP follows the padded token count. The MTP dummy_run clamps
 * requests during profiling only. Scope: one draft slot per request, normal
 * TP all-gather without reduce-sampling, 16-bit logits.
 * Ascend c09d3e20 worker/model_runner_v1.py:4283 and spec_decode/
 * llm_base_proposer.py:941–990. Upstream all_gather uses movedim + reshape.
 */
export function draftGatherPressure(
  spec: ModelSpec,
  budget: number,
  sequences: number,
  tp: number,
  draft: number,
) {
  if (
    tp <= 1 ||
    draft < 1 ||
    spec.numMtpLayers !== 1 ||
    !spec.layers.every((l) => l.attention.kind === "dsa" && l.attention.kvLoraRank && !l.attention.v4)
  )
    return;
  const rows = Math.floor(budget / (draft + 1));
  if (rows <= sequences || spec.vocab % tp !== 0) return;
  const gatherBytes = rows * spec.vocab * 2;
  if (!Number.isSafeInteger(gatherBytes)) return;
  const mib = gatherBytes / 2 ** 20;
  // A size class for comparison, not a guarantee of contiguous free space.
  // NPUCachingAllocator::get_allocation_size, large allocations, 2 MiB.
  return {
    rows,
    profileRows: sequences,
    gatherBytes,
    reshapePeakBytes: 2 * gatherBytes + gatherBytes / tp,
    largeAllocationMiB: mib >= 10 ? 2 * Math.ceil(mib / 2) : null,
  };
}

export interface AllocationFailure {
  kind: "draft-gather" | "capture" | "other";
  requestMiB: number;
  freeMiB?: number;
  line: number;
}
interface Trace {
  capture: boolean;
  dummy: boolean;
  draft: boolean;
  logits: boolean;
  gather: boolean;
  age: number;
}
const fresh = (): Trace => ({
  capture: false,
  dummy: false,
  draft: false,
  logits: false,
  gather: false,
  age: 0,
});
function mib(n: string, unit: string) {
  return Number(n) * ({ gib: 1024, mib: 1, kib: 1 / 1024 }[unit.toLowerCase()] ?? NaN);
}

/** Bounded state per worker/pid. A generic OOM never proves *which* phase
 * was active. Require a traceback from the same process as the allocation.
 * Keep only sizes and line numbers, never raw log lines. */
export function allocationTracker() {
  const traces = new Map<string, Trace>();
  const failures: AllocationFailure[] = [];
  function read(key: string | undefined, line: string, number: number) {
    const f = key ? traces.get(key) : undefined;
    if (
      key &&
      f &&
      (++f.age > 512 ||
        line.includes("Traceback (most recent call last)") ||
        (line.includes("Error:") && !line.includes("OutOfMemoryError")))
    )
      traces.delete(key);
    if (key && line.includes("File ")) {
      const name = /File ["'][^"'\n]+["'], line \d+, in (\w+)/.exec(line)?.[1];
      if (name === "capture_model" || name === "_capture_cudagraphs" || name === "execute_dummy_batch") {
        const trace = fresh();
        trace.dummy = name === "execute_dummy_batch";
        trace.capture = !trace.dummy;
        traces.set(key, trace);
      }
      const t = traces.get(key);
      if (t?.dummy && name === "_run_merged_draft") t.draft = true;
      if (t?.draft && name === "_gather_logits") t.logits = true;
      if (t?.logits && name === "all_gather") t.gather = true;
    }
    if (!/NPU out of memory/i.test(line)) return;
    const trace = key ? traces.get(key) : undefined;
    if (key) traces.delete(key);
    const alloc = /Tried to allocate (\d+(?:\.\d+)?) ([KMG]iB)\b/i.exec(line);
    if (!alloc) return;
    const requestMiB = mib(alloc[1]!, alloc[2]!);
    if (!Number.isFinite(requestMiB) || !(requestMiB > 0)) return;
    const available = /(\d+(?:\.\d+)?) ([KMG]iB) free\b/i.exec(line);
    const free = available ? mib(available[1]!, available[2]!) : NaN;
    const kind = trace?.capture ? "capture" : trace?.gather ? "draft-gather" : "other";
    if (failures.length < 128)
      failures.push({ kind, requestMiB, line: number, ...(Number.isFinite(free) ? { freeMiB: free } : {}) });
  }
  return { read, failures };
}

export function allocationMessages(failures: readonly AllocationFailure[]) {
  const out = new Map<string, string>();
  for (const f of failures) {
    if (f.kind === "other" || out.has(f.kind)) continue;
    const usage = `申请 ${f.requestMiB} MiB` + (f.freeMiB !== undefined ? `，当时空闲 ${f.freeMiB} MiB` : "");
    if (f.kind === "draft-gather")
      out.set(
        f.kind,
        `第 ${f.line} 行，DP 空闲补跑在草稿模型词表聚合时发生 OOM。${usage}。优先对照关闭投机解码或缩小批 token 预算的同一负载，核查补齐后的聚合行数。`,
      );
    else
      out.set(
        f.kind,
        `第 ${f.line} 行，图捕获期间发生 OOM。${usage}。可用 eager 或更小的录图上限对照。KV 已分配不代表捕获会成功。`,
      );
  }
  return [...out.values()];
}
