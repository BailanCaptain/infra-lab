import type { DeployPlanReport } from "./deployCalculator";
import { checkStartupSettings } from "./startupIdentity";
import type { ParsedStartupLog } from "./startupLogParser";

type CacheEvidence = Pick<
  ParsedStartupLog,
  "maxConcurrency" | "maxConcurrencyModelLen" | "kvCacheTokens" | "matchedLines"
>;

export type StartupPool =
  | { kind: "unavailable" | "conflict"; reason: string }
  | {
      perDp?: readonly number[];
      observedDp?: number;
      kind: "bounded";
      low: number;
      high: number;
      point: number;
      basis: "rounded" | "tokens" | "both";
    };

/** vLLM v0.24.0 kv_cache_utils.py L919–937, L1795–1798, L2138–2150.
 * The log reports raw num_blocks/blocksPerMaxSeq, not the service's
 * aggregate DP concurrency. Preserve the two-decimal rounding interval
 * until intersecting it with the independently truncated token count.
 * Only applies to a matching engine layout, including all KV groups. */
function invertPool(log: CacheEvidence, maxModelLen: number, blocksPerMaxSeq: number): StartupPool {
  const { maxConcurrency: c, maxConcurrencyModelLen: len, kvCacheTokens: t } = log;
  const positive = (x: number) => Number.isSafeInteger(x) && x > 0;
  if (!positive(maxModelLen) || !positive(blocksPerMaxSeq)) return conflict("当前 KV 布局无法换算块数");
  if (c === null && t === null) return { kind: "unavailable", reason: "日志中缺少 KV token 容量和满长并发" };
  if ((len !== null && len !== maxModelLen) || (c !== null && len === null))
    return conflict("启动日志的满长与当前方案不一致");
  // Conservative around exact x.xx5 ties. Different Python float
  // representations may print either endpoint. Do not invent precision.
  let low = 2,
    high = Number.MAX_SAFE_INTEGER;
  if (c !== null) {
    if (!Number.isFinite(c) || c < 0 || Math.abs(c * 100 - Math.round(c * 100)) > 1e-7)
      return conflict("无法识别满长并发精度");
    const ticks = Math.round(c * 100) * 2;
    if (!Number.isSafeInteger((ticks + 1) * blocksPerMaxSeq)) return conflict("满长并发超出可换算范围");
    low = Math.max(low, Math.ceil(((ticks - 1) * blocksPerMaxSeq) / 200));
    high = Math.floor(((ticks + 1) * blocksPerMaxSeq) / 200);
  }
  if (t !== null) {
    if (!positive(t) || !Number.isSafeInteger((t + 1) * blocksPerMaxSeq))
      return conflict("日志中的 KV token 数无效");
    // int((N/B)*length) may be one below the exact integer at the
    // lower floating-point boundary. Check the actual upstream formula.
    const min = Math.max(low, Math.floor((t * blocksPerMaxSeq) / maxModelLen));
    const max = Math.min(high, Math.ceil(((t + 1) * blocksPerMaxSeq) / maxModelLen));
    function lowerBound(value: number) {
      let a = min,
        b = max + 1;
      while (a < b) {
        const m = a + Math.floor((b - a) / 2);
        if (Math.floor((m / blocksPerMaxSeq) * maxModelLen) < value) a = m + 1;
        else b = m;
      }
      return a;
    }
    low = lowerBound(t);
    high = lowerBound(t + 1) - 1;
  }
  if (high < low) return conflict("KV token 容量、满长并发与当前块布局无法同时成立");
  // Block zero is the null block. Subtract exactly once, after inversion.
  return {
    kind: "bounded",
    low: low - 1,
    high: high - 1,
    point: low + Math.floor((high - low) / 2) - 1,
    basis: t === null ? "rounded" : c === null ? "tokens" : "both",
  };
}

const conflict = (reason: string): StartupPool => ({ kind: "conflict", reason });

/** A DP engine owns its own KV allocator. Validate identities before
 * joining separate token / concurrency lines, even when numbers agree. */
export function startupPool(
  log: CacheEvidence & Partial<Pick<ParsedStartupLog, "detectedErrors">>,
  maxModelLen: number,
  blocksPerMaxSeq: number,
  dpSize?: number,
): StartupPool {
  if (log.detectedErrors?.length) return conflict(log.detectedErrors.join(" "));
  if (dpSize !== undefined && (!Number.isSafeInteger(dpSize) || dpSize <= 0))
    return conflict("当前 DP 数无效");
  const scopes = new Map<string, { pid?: string; value: CacheEvidence }>();
  let device: string | undefined;
  for (const { field, rawLine, rankLabel } of log.matchedLines) {
    if (field !== "maxConcurrency" && field !== "kvCacheTokens") continue;
    const dp = /^EngineCore_DP(\d+)$/i.exec(rankLabel ?? "")?.[1];
    if (
      dp !== undefined &&
      (!Number.isSafeInteger(Number(dp)) || (dpSize !== undefined && Number(dp) >= dpSize))
    )
      return conflict("日志中的 DP 编号超出当前方案");
    const key = dp === undefined ? "unknown" : String(Number(dp));
    const scope = scopes.get(key) ?? {
      value: { maxConcurrency: null, maxConcurrencyModelLen: null, kvCacheTokens: null, matchedLines: [] },
    };
    const pid = /\bEngineCore(?:_DP\d+)?\s+pid=(\d+)/i.exec(rawLine)?.[1];
    if (pid && scope.pid && scope.pid !== pid)
      return conflict("同一 DP 出现多个引擎进程，请选择单次启动记录");
    if (pid) scope.pid = pid;
    const v = scope.value;
    if (field === "maxConcurrency") {
      const m = /Maximum concurrency for\s*([\d,]+)\s*tokens per request:\s*(\d+\.\d\d)x/i.exec(rawLine);
      if (
        !m ||
        Number(m[1]!.replaceAll(",", "")) !== maxModelLen ||
        (v.maxConcurrency !== null && v.maxConcurrency !== Number(m[2]))
      )
        return conflict("存在多组满长并发、长度不符或日志精度不明，请选择单次启动记录");
      v.maxConcurrency = Number(m[2]);
      v.maxConcurrencyModelLen = maxModelLen;
    } else {
      const m = /\b(GPU|NPU)\s+KV cache size:\s*([\d,]+)\s*tokens/i.exec(rawLine);
      if (
        !m ||
        (device && device !== m[1]!.toUpperCase()) ||
        (v.kvCacheTokens !== null && v.kvCacheTokens !== Number(m[2]!.replaceAll(",", "")))
      )
        return conflict("存在多组 KV 容量或设备不一致，请选择单次启动记录");
      device = m[1]!.toUpperCase();
      v.kvCacheTokens = Number(m[2]!.replaceAll(",", ""));
    }
    scopes.set(key, scope);
  }
  if (!scopes.size) return invertPool(log, maxModelLen, blocksPerMaxSeq);
  if (scopes.size === 1) {
    const [key, scope] = scopes.entries().next().value!;
    const pool = invertPool(scope.value, maxModelLen, blocksPerMaxSeq);
    return dpSize && dpSize > 1 && pool.kind === "bounded" && key !== "unknown"
      ? { ...pool, observedDp: Number(key) }
      : pool;
  }
  if (scopes.has("unknown") || (dpSize !== undefined && scopes.size !== dpSize))
    return conflict("多副本记录不完整或缺少 DP 编号");
  const perDp: number[] = [];
  let first: Extract<StartupPool, { kind: "bounded" }> | undefined;
  for (let dp = 0; dp < scopes.size; dp++) {
    const scope = scopes.get(String(dp));
    if (!scope) return conflict("多副本记录缺少连续的 DP 编号");
    const pool = invertPool(scope.value, maxModelLen, blocksPerMaxSeq);
    if (pool.kind !== "bounded") return pool;
    first ??= pool;
    if (first.basis !== pool.basis) return conflict("各 DP 记录的 KV 字段不完整");
    if (
      (first.low !== first.high || pool.low !== pool.high) &&
      (pool.low !== first.low || pool.high !== first.high)
    )
      return conflict("各 DP 的取整区间不同，请同时保留 KV token 与满长并发");
    perDp.push(pool.point);
  }
  if (!first || first.low !== first.high) return first ?? conflict("缺少 DP 记录");
  const min = perDp.reduce((a, b) => Math.min(a, b));
  return { kind: "bounded", low: min, high: min, point: min, basis: first.basis, perDp };
}

/** Project the log onto observed cache capacity before crossing a worker
 * boundary. The input, paths, process ids, argument lines and free-form
 * diagnostics stay local. One known rank cannot establish other ranks. */
export function checkedStartupPool(log: ParsedStartupLog, plan: DeployPlanReport) {
  checkStartupSettings(log, plan.inputSummary);
  const { maxModelLen, dpSize } = plan.inputSummary;
  const minimum = plan.fourQuestions.q2Capacity.blocksPerMaxSeq;
  const pool = startupPool(log, maxModelLen, minimum, dpSize);
  if (pool.kind !== "bounded") throw Error(pool.reason);
  if (pool.high < minimum) throw Error("启动日志推算的每个 DP 可用块数不足一条满长请求");
  return pool;
}
