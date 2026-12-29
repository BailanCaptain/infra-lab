import { catalog, getCatalogModel } from "../../../modelspec/catalog";
import type { KvCacheDtype, WeightPrecision } from "../../../modelspec/deployCalculator";
import { inferExplicitA5CardFromText } from "../../../modelspec/deployCards";
import {
  type ResolvedModelSource,
  resolveModelFromHfConfigJsonFast,
  resolveModelFromPreset,
} from "../../../modelspec/modelResolution";
import { bindCheckpoint, isModelslimLoaded } from "../../../modelspec/modelslim";
import { parseHfConfig } from "../../../modelspec/parseHfConfig";
import { inferWeightPrecisionFromPath, KV_CACHE_DTYPES } from "../../../modelspec/precisions";
import type { ModelSpec } from "../../../modelspec/types";
import type { CudaGraphMode } from "../../../rules/types";
import type { Job } from "../events";
import {
  GLM52_CHALLENGE_ID,
  GLM52_CHALLENGE_SOURCE_META,
  GLM52_MODEL_SPEC,
  GLM52_QUANT_HINT,
  GLM52_QUANT_PRECISION_MAP,
  GLM52_RAW_CONFIG_JSON,
} from "../glm52ChallengePreset";
import {
  formatUnsupportedPdConnectorBlocker,
  normalizeSupportedPdConnector,
  type ParsedWorkbenchScript,
  type ResolvedWorkbenchModel,
  type ScriptParamAuditEntry,
  type ScriptParamModelingTier,
  type WorkbenchConfigOverrides,
  type WorkbenchModelInput,
} from "./types";

export function formatRequestLabel(id: number): string {
  return `#${String(id + 1).padStart(2, "0")}`;
}

export function parseWorkbenchTrafficCsv(csvText: string): readonly Job[] {
  const lines = csvText
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));
  if (!lines.length) throw new Error("请求流量 CSV 为空");
  const startIdx = /^arrival/i.test(lines[0]!) ? 1 : 0;
  if (startIdx >= lines.length) throw new Error("请求流量 CSV 不含任何数据行");
  const jobs: Job[] = [];
  let prevArrival = -1;
  let firstArrival = 0;
  for (let i = startIdx; i < lines.length; i++) {
    const parts = lines[i]!.split(",").map((s) => s.trim());
    if (parts.length < 3) throw new Error(`流量 CSV 第 ${i + 1} 行列数不足（需 arrivalMs,input,output）`);
    const arrivalMs = Number(parts[0]);
    const input = Number(parts[1]);
    const output = Number(parts[2]);
    if (
      !Number.isFinite(arrivalMs) ||
      arrivalMs < 0 ||
      arrivalMs < prevArrival ||
      !Number.isSafeInteger(input) ||
      input < 1 ||
      !Number.isSafeInteger(output) ||
      output < 1
    ) {
      throw new Error(`流量 CSV 第 ${i + 1} 行数值无效或到达时刻未按升序排列`);
    }
    if (jobs.length === 0) firstArrival = arrivalMs;
    prevArrival = arrivalMs;
    // Preserve relative timestamps verbatim; only rebase raw Unix-epoch millisecond logs (>= 1e11).
    const rebaseOffset = firstArrival >= 1e11 ? firstArrival : 0;
    jobs.push(Object.freeze({ arrivalMs: arrivalMs - rebaseOffset, input, output }));
  }
  return Object.freeze(jobs);
}

interface ScriptToken {
  readonly text: string;
  readonly line: number;
}

const SHORT_FLAG_ALIASES: Readonly<Record<string, string>> = {
  "-tp": "--tensor-parallel-size",
  "--tp": "--tensor-parallel-size",
  "--dp": "--data-parallel-size",
  "--enable-ep": "--enable-expert-parallel",
  "-dp": "--data-parallel-size",
  "-pp": "--pipeline-parallel-size",
  "-ep": "--enable-expert-parallel",
  "-q": "--quantization",
  "-cc": "--compilation-config",
};

const BOOLEAN_CLI_FLAGS = new Set<string>([
  "enable-expert-parallel",
  "enable-eplb",
  "enforce-eager",
  "trust-remote-code",
  "enable-prefix-caching",
  "no-enable-prefix-caching",
  "enable-log-requests",
  "no-enable-log-requests",
  "disable-log-requests",
  "enable-chunked-prefill",
  "no-enable-chunked-prefill",
  "async-scheduling",
]);

const JSON_OBJECT_FLAGS = new Set<string>([
  "compilation-config",
  "additional-config",
  "eplb-config",
  "kv-transfer-config",
  "speculative-config",
]);

function tokenizeShellStatements(raw: string): ScriptToken[][] {
  if (!raw || !raw.trim()) throw new Error("启动脚本为空，请提供包含 vllm serve 的启动命令");
  const src = `${raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n")}\n`;
  const statements: ScriptToken[][] = [];
  let quote = "";
  let buf = "";
  let line = 1;
  let tokenLine = 0;
  let current: ScriptToken[] = [];

  const flushToken = () => {
    if (tokenLine > 0) {
      current.push({ text: buf, line: tokenLine });
      buf = "";
      tokenLine = 0;
    }
  };
  const flushStmt = () => {
    flushToken();
    if (current.length > 0) {
      statements.push(current);
      current = [];
    }
  };

  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    const next = src[i + 1];
    if (!quote && ch === "#" && tokenLine === 0) {
      const nl = src.indexOf("\n", i);
      i = nl >= 0 ? nl - 1 : src.length;
      continue;
    }
    if (ch === "\\" && quote !== "'") {
      if (next === "\n") {
        i++;
        line++;
        continue;
      }
      if (next !== undefined) {
        if (!tokenLine) tokenLine = line;
        if (quote === '"' && next !== '"' && next !== "\\" && next !== "$") buf += "\\";
        buf += src[++i]!;
        continue;
      }
    }
    if (!quote && /\s/.test(ch)) {
      flushToken();
      if (ch === "\n") {
        flushStmt();
        line++;
      }
      continue;
    }
    if (!quote && (ch === ";" || ch === "&")) {
      flushToken();
      if (ch === ";") {
        flushStmt();
      } else if (next === "&") {
        i++;
        flushStmt();
      } else {
        current.push({ text: "&", line });
        flushStmt();
      }
      continue;
    }
    if (!tokenLine) tokenLine = line;
    if (!quote && (ch === '"' || ch === "'")) {
      quote = ch;
      continue;
    }
    if (ch === quote) {
      quote = "";
      continue;
    }
    buf += ch;
    if (ch === "\n") line++;
  }
  if (quote) throw new Error(`启动脚本第 ${line - 1} 行引号未闭合`);
  flushStmt();
  return statements;
}

function expandShellVars(raw: string, vars: ReadonlyMap<string, string>): string {
  return raw
    .replace(/\$\{([A-Za-z_]\w*):-([^}]*)\}/g, (_, k: string, fallback: string) => vars.get(k) ?? fallback)
    .replace(/\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/g, (full, a?: string, b?: string) => {
      const key = a ?? b ?? "";
      return vars.get(key) ?? full;
    });
}

function parseBoolScalar(v: string): boolean {
  if (/^(?:1|true|on|yes)$/i.test(v)) return true;
  if (/^(?:0|false|off|no)$/i.test(v)) return false;
  throw new Error(`布尔参数值 "${v}" 无效`);
}

function inferPrecisionFromPath(pathText: string): WeightPrecision | undefined {
  const fromTokens = inferWeightPrecisionFromPath(pathText, { isMoe: true });
  if (fromTokens) return fromTokens;
  const lower = pathText.toLowerCase();
  if (lower.includes("w8a8_static") || lower.includes("w8a8-static")) return "w8a8";
  if (lower.includes("w4a8")) return "w4a8";
  if (lower.includes("w8a8sc")) return "w8a8sc_310p";
  if (lower.includes("w8a8")) return "w8a8_dynamic";
  if (lower.includes("fp8")) return "fp8_block";
  if (lower.includes("bf16") || lower.includes("bfloat16")) return "bf16";
  if (lower.includes("fp16") || lower.includes("float16")) return "fp16";
  return undefined;
}

function detectUnmodeledPrecisionTag(pathText: string): string | null {
  const m = pathText.match(/(?:^|[-_/.])(w8a16|w4a16|awq|gptq|int4|nvfp4|fp4)(?:$|[-_/.])/i);
  return m?.[1] ? m[1].toUpperCase() : null;
}

export function parseWorkbenchScript(scriptText: string): ParsedWorkbenchScript {
  const statements = tokenizeShellStatements(scriptText);
  const vars = new Map<string, string>();
  const entries: ScriptParamAuditEntry[] = [];
  const warnings: string[] = [];
  const overrides: Record<string, unknown> = {};
  const speculativeConfigObj: Record<string, string | number | boolean> = {};
  let srfEnabled: boolean | undefined;
  let srfThreshold = 256;
  let srfMaxWait = 0;
  let primaryCommandLine = 0;
  let rawModelArg: string | null = null;
  let detectedPdRole: "mixed" | "prefill" | "decode" = "mixed";

  const pushEntry = (
    name: string,
    rawValue: string,
    normalizedValue: string | number | boolean,
    line: number,
    tier: ScriptParamModelingTier,
    impact: string,
    explanation: string,
  ) => {
    entries.push(
      Object.freeze({
        name,
        rawValue,
        normalizedValue,
        scriptValue: normalizedValue,
        ...(tier !== "unmodeled"
          ? {
              effectiveValue: normalizedValue,
              isOverridden: false,
              overrideSource: "script" as const,
            }
          : {
              isOverridden: false,
              overrideSource: "unmodeled" as const,
            }),
        line,
        tier,
        impact,
        explanation,
      }),
    );
  };

  const VALID_KV_CACHE_DTYPES = new Set<KvCacheDtype>(KV_CACHE_DTYPES);
  const VALID_CUDAGRAPH_MODES = new Set<CudaGraphMode>([
    "NONE",
    "PIECEWISE",
    "FULL",
    "FULL_DECODE_ONLY",
    "FULL_AND_PIECEWISE",
  ]);
  const parsePosInt = (s: string, min = 1, max = 1_048_576): number | null => {
    if (!/^\d+$/.test(s.trim())) return null;
    const n = Number(s);
    return Number.isSafeInteger(n) && n >= min && n <= max ? n : null;
  };
  const rejectUnmodeled = (displayName: string, rawVal: string, line: number, detail: string) => {
    pushEntry(displayName, rawVal, rawVal, line, "unmodeled", "参数取值未生效或未建模", detail);
  };

  const classifyOption = (key: string, rawVal: string, line: number, isEnv: boolean) => {
    const displayName = isEnv ? key : `--${key}`;
    if (/api[-_]?key|secret|token$|pass(?:word)?|credential|auth|cookie/i.test(key)) {
      pushEntry(
        displayName,
        "[REDACTED]",
        "[REDACTED]",
        line,
        "checked-only",
        "安全脱敏",
        "凭据参数已遮蔽，不影响算子计时",
      );
      return;
    }
    switch (key) {
      case "tensor-parallel-size": {
        const n = parsePosInt(rawVal, 1, 64);
        if (n === null) {
          rejectUnmodeled(displayName, rawVal, line, `${displayName} 取值 "${rawVal}" 非法，未写入并行配置`);
          return;
        }
        overrides.tpSize = n;
        pushEntry(
          displayName,
          rawVal,
          n,
          line,
          "modeled",
          "计时与显存切分",
          "决定权重/KV 张量切分、HCCL AllReduce 规模与逻辑 Die 数",
        );
        return;
      }
      case "data-parallel-size": {
        const n = parsePosInt(rawVal, 1, 64);
        if (n === null) {
          rejectUnmodeled(displayName, rawVal, line, `${displayName} 取值 "${rawVal}" 非法，未写入并行配置`);
          return;
        }
        overrides.dpSize = n;
        pushEntry(
          displayName,
          rawVal,
          n,
          line,
          "modeled",
          "通道并发与容量",
          "决定独立 DP 调度通道数、每通道 KV 块池与 MoE 聚合域",
        );
        return;
      }
      case "pipeline-parallel-size": {
        const n = parsePosInt(rawVal, 1, 64);
        if (n === null) {
          rejectUnmodeled(displayName, rawVal, line, `${displayName} 取值 "${rawVal}" 非法，未写入并行配置`);
          return;
        }
        overrides.ppSize = n;
        const tier: ScriptParamModelingTier = n === 1 ? "modeled" : "checked-only";
        pushEntry(
          displayName,
          rawVal,
          n,
          line,
          tier,
          "流水切分与显存",
          n === 1 ? "单段流水参与精确逐步计时" : "多段 PP 已核算各段显存，当前微步时钟仅支持 PP=1",
        );
        return;
      }
      case "data-parallel-size-local": {
        const n = parsePosInt(rawVal, 1, 64);
        if (n === null) {
          rejectUnmodeled(displayName, rawVal, line, `${displayName} 取值 "${rawVal}" 非法，未写入配置`);
          return;
        }
        overrides.dpLocalSize = n;
        pushEntry(
          displayName,
          rawVal,
          n,
          line,
          "checked-only",
          "机内放置校验",
          "校验本地 DP 整除全局 DP 与单节点放置",
        );
        return;
      }
      case "prefill-context-parallel-size": {
        const n = parsePosInt(rawVal, 1, 64);
        if (n === null) {
          rejectUnmodeled(displayName, rawVal, line, `${displayName} 取值 "${rawVal}" 非法，未写入配置`);
          return;
        }
        overrides.pcpSize = n;
        pushEntry(
          displayName,
          rawVal,
          n,
          line,
          n === 1 ? "checked-only" : "unmodeled",
          "上下文并行检查",
          n === 1 ? "PCP=1 默认路径" : "PCP>1 通信组已检查，未外推逐步算子耗时",
        );
        return;
      }
      case "decode-context-parallel-size": {
        const n = parsePosInt(rawVal, 1, 64);
        if (n === null) {
          rejectUnmodeled(displayName, rawVal, line, `${displayName} 取值 "${rawVal}" 非法，未写入配置`);
          return;
        }
        overrides.dcpSize = n;
        pushEntry(
          displayName,
          rawVal,
          n,
          line,
          n === 1 ? "checked-only" : "unmodeled",
          "解码上下文并行",
          n === 1 ? "DCP=1 默认路径" : "DCP>1 KV 切分已检查，未外推逐步算子耗时",
        );
        return;
      }
      case "enable-expert-parallel": {
        const b = parseBoolScalar(rawVal);
        overrides.enableEp = b;
        pushEntry(
          displayName,
          rawVal,
          b,
          line,
          "modeled",
          "MoE 专家放置与通信",
          "决定路由专家按 EP 切分及 Dispatch/Combine 集合通信路径",
        );
        return;
      }
      case "max-model-len": {
        const n = parsePosInt(rawVal, 1, 16_777_216);
        if (n === null) {
          rejectUnmodeled(
            displayName,
            rawVal,
            line,
            `${displayName} 取值 "${rawVal}" 非法，未写入上下文上限`,
          );
          return;
        }
        overrides.maxModelLen = n;
        pushEntry(
          displayName,
          rawVal,
          n,
          line,
          "modeled",
          "准入上限与单序列块校验",
          "决定引擎启动时单条最大上下文所需 KV 块准入门槛",
        );
        return;
      }
      case "max-num-batched-tokens": {
        const n = parsePosInt(rawVal, 1, 1_048_576);
        if (n === null) {
          rejectUnmodeled(
            displayName,
            rawVal,
            line,
            `${displayName} 取值 "${rawVal}" 非法，未写入每步 Token 上限`,
          );
          return;
        }
        overrides.maxNumBatchedTokens = n;
        pushEntry(
          displayName,
          rawVal,
          n,
          line,
          "modeled",
          "步内 Token 预算与激活峰值",
          "限制每步可塞入的混合 Token 总数，并改变 profile_run 激活显存与剩余 KV 块数",
        );
        return;
      }
      case "max-num-seqs": {
        const n = parsePosInt(rawVal, 1, 65_536);
        if (n === null) {
          rejectUnmodeled(
            displayName,
            rawVal,
            line,
            `${displayName} 取值 "${rawVal}" 非法，未写入并发序列上限`,
          );
          return;
        }
        overrides.maxNumSeqs = n;
        pushEntry(
          displayName,
          rawVal,
          n,
          line,
          "modeled",
          "并发序列槽位上限",
          "限制单通道同一步最多并发在算序列数（P/D 下直接决定 D 端拉取槽位）",
        );
        return;
      }
      case "gpu-memory-utilization": {
        const n = Number(rawVal);
        if (!Number.isFinite(n) || n <= 0 || n > 1) {
          rejectUnmodeled(
            displayName,
            rawVal,
            line,
            `${displayName} 取值 "${rawVal}" 超出 (0, 1] 合法比例范围，未生效`,
          );
          return;
        }
        overrides.gpuMemoryUtilization = n;
        pushEntry(
          displayName,
          rawVal,
          n,
          line,
          "modeled",
          "显存预算与可用 KV 块",
          "决定单 Die 分配给引擎的 HBM 比例（u），直接增减可用 KV 块池",
        );
        return;
      }
      case "block-size": {
        const n = parsePosInt(rawVal, 16, 1024);
        if (n === null || (n & (n - 1)) !== 0) {
          rejectUnmodeled(
            displayName,
            rawVal,
            line,
            `${displayName} 取值 "${rawVal}" 须为 16..1024 的 2 的幂，未生效`,
          );
          return;
        }
        overrides.blockSize = n;
        pushEntry(
          displayName,
          rawVal,
          n,
          line,
          "modeled",
          "KV 块粒度",
          "决定每块容纳的 Token 数与序列按整块向上取整边界",
        );
        return;
      }
      case "kv-cache-dtype": {
        if (!VALID_KV_CACHE_DTYPES.has(rawVal as KvCacheDtype)) {
          rejectUnmodeled(
            displayName,
            rawVal,
            line,
            `昇腾推演当前仅建模 auto / int8 / HiF8 / MXFP8 / MXFP4 KV 缓存类型，参数值 "${rawVal}" 未生效，已按未建模边界如实披露`,
          );
          return;
        }
        const v = rawVal as KvCacheDtype;
        overrides.kvCacheDtype = v;
        pushEntry(
          displayName,
          rawVal,
          v,
          line,
          "modeled",
          "KV 缓存字节宽度",
          "决定每块 KV 字节体积与可用块数",
        );
        return;
      }
      case "dtype": {
        if (rawVal === "bfloat16" || rawVal === "float16" || rawVal === "half") {
          const normalized = rawVal === "half" ? "float16" : rawVal;
          overrides.activationDtype = normalized;
          pushEntry(
            displayName,
            rawVal,
            normalized,
            line,
            "modeled",
            "激活与默认 KV 精度",
            `显式指定 ${normalized} 参与激活峰值与自动 KV 数据类型核算`,
          );
        } else if (rawVal === "auto") {
          pushEntry(
            displayName,
            rawVal,
            "auto",
            line,
            "checked-only",
            "激活与默认 KV 精度",
            "按模型 config.json 声明的原生浮点精度自动推导激活与默认 KV 类型",
          );
        } else {
          rejectUnmodeled(
            displayName,
            rawVal,
            line,
            `--dtype "${rawVal}" 不在已建模激活类型（bfloat16 / float16 / auto）范围内，未写入有效配置`,
          );
        }
        return;
      }
      case "enforce-eager": {
        const b = parseBoolScalar(rawVal);
        overrides.enforceEager = b;
        if (b) overrides.cudagraphMode = "NONE";
        pushEntry(
          displayName,
          rawVal,
          b,
          line,
          "modeled",
          "图捕获开关与显存预留",
          b ? "关闭 ACLGraph 捕获，释放录图预留显存" : "保持图模式设置",
        );
        return;
      }
      case "compilation-config.cudagraph_mode": {
        if (!VALID_CUDAGRAPH_MODES.has(rawVal as CudaGraphMode)) {
          rejectUnmodeled(displayName, rawVal, line, `未知的 cudagraph_mode "${rawVal}"，未生效`);
          return;
        }
        const mode = rawVal as CudaGraphMode;
        if (overrides.enforceEager) {
          pushEntry(
            displayName,
            rawVal,
            mode,
            line,
            "checked-only",
            "ACLGraph 捕获模式",
            "已被 --enforce-eager 覆盖为 NONE，不再生效",
          );
          return;
        }
        overrides.cudagraphMode = mode;
        pushEntry(
          displayName,
          rawVal,
          mode,
          line,
          "modeled",
          "ACLGraph 捕获模式",
          "决定捕获档位与图池显存占用（Host 启动微抖动未单独外推）",
        );
        return;
      }
      case "compilation-config.max_cudagraph_capture_size": {
        const n = parsePosInt(rawVal, 1, 1_048_576);
        if (n === null) {
          rejectUnmodeled(displayName, rawVal, line, `${displayName} 取值 "${rawVal}" 非法，未生效`);
          return;
        }
        overrides.maxCudagraphCaptureSize = n;
        pushEntry(
          displayName,
          rawVal,
          n,
          line,
          "modeled",
          "最大录图 Batch 尺度",
          "改变图捕获档位数量与显存预留",
        );
        return;
      }
      case "additional-config.weight_nz_mode": {
        const n = parsePosInt(rawVal, 0, 2);
        if (n === null) {
          rejectUnmodeled(
            displayName,
            rawVal,
            line,
            `weight_nz_mode 取值 "${rawVal}" 仅支持 0 / 1 / 2，未生效`,
          );
          return;
        }
        overrides.weightNzMode = n as 0 | 1 | 2;
        pushEntry(
          displayName,
          rawVal,
          n,
          line,
          "modeled",
          "昇腾权重分形排布",
          "参与权重对齐字节与昇腾格式校验",
        );
        return;
      }
      case "additional-config.enable_shared_expert_dp": {
        const b = parseBoolScalar(rawVal);
        overrides.enableSharedExpertDp = b;
        pushEntry(
          displayName,
          rawVal,
          b,
          line,
          b ? "checked-only" : "modeled",
          "共享专家放置",
          "改变共享专家权重切分方式",
        );
        return;
      }
      case "additional-config.enable_mlapo": {
        const b = parseBoolScalar(rawVal);
        overrides.enableMlapo = b;
        pushEntry(
          displayName,
          rawVal,
          b,
          line,
          "checked-only",
          "MLA 预处理融合检查",
          "校验 MLA 架构兼容性，未凭空假设未标定的融合加速收益",
        );
        return;
      }
      case "additional-config.scheduler_config.batch_job_sched_config.enabled": {
        const enabled = parseBoolScalar(rawVal);
        overrides.batchJobSchedEnabled = enabled;
        pushEntry(
          displayName,
          rawVal,
          enabled,
          line,
          "checked-only",
          "批作业调度",
          "检查与短请求优先的互斥条件",
        );
        return;
      }
      case "additional-config.scheduler_config.short_request_first_config.enabled": {
        srfEnabled = parseBoolScalar(rawVal);
        pushEntry(
          displayName,
          rawVal,
          srfEnabled,
          line,
          "modeled",
          "短请求优先队列重排",
          "启用 vLLM-Ascend 短请求优先等待队列（短提示词优先入批）",
        );
        return;
      }
      case "additional-config.scheduler_config.short_request_first_config.threshold": {
        const n = parsePosInt(rawVal, 0, 1_048_576);
        if (n === null) {
          rejectUnmodeled(displayName, rawVal, line, `${displayName} 取值 "${rawVal}" 非法，未生效`);
          return;
        }
        srfThreshold = n;
        pushEntry(
          displayName,
          rawVal,
          srfThreshold,
          line,
          srfEnabled === false ? "checked-only" : "modeled",
          "短请求判定阈值",
          srfEnabled === false
            ? "短请求优先开关为 false，该阈值当前不改变队列顺序"
            : "输入 Token <= threshold 的等待请求归入短请求优先桶",
        );
        return;
      }
      case "additional-config.scheduler_config.short_request_first_config.long_max_wait_ms": {
        const n = Number(rawVal);
        if (!Number.isFinite(n) || n < 0 || n > 86_400_000) {
          rejectUnmodeled(displayName, rawVal, line, `${displayName} 取值 "${rawVal}" 非法，未生效`);
          return;
        }
        srfMaxWait = n;
        pushEntry(
          displayName,
          rawVal,
          srfMaxWait,
          line,
          srfEnabled === false ? "checked-only" : "modeled",
          "长请求防饿死等待阈值",
          srfEnabled === false
            ? "短请求优先开关为 false，该等待阈值当前不改变队列顺序"
            : "长请求等待满该毫秒数后提权至新短请求之前（0 表示关闭提权）",
        );
        return;
      }
      case "enable-eplb": {
        const b = parseBoolScalar(rawVal);
        overrides.enableEplb = b;
        pushEntry(
          displayName,
          rawVal,
          b,
          line,
          "checked-only",
          "专家负载均衡校验",
          "计入冗余专家常驻显存；动态热点路由收益未伪造",
        );
        return;
      }
      case "eplb-config.num_redundant_experts": {
        const n = parsePosInt(rawVal, 0, 65_536);
        if (n === null) {
          rejectUnmodeled(displayName, rawVal, line, `${displayName} 取值 "${rawVal}" 非法，未生效`);
          return;
        }
        overrides.numRedundantExperts = n;
        pushEntry(
          displayName,
          rawVal,
          n,
          line,
          n > 0 ? "modeled" : "checked-only",
          "冗余专家常驻显存",
          n > 0
            ? "按冗余专家数精确增加每卡 MoE 权重占用（须配合 EP 与 EPLB 启用）"
            : "冗余专家数为 0，不增加额外权重占用",
        );
        return;
      }
      case "eplb-config.dynamic_eplb":
      case "dynamic-eplb": {
        const b = parseBoolScalar(rawVal);
        overrides.dynamicEplb = b;
        if (b && overrides.enableEplb === undefined) {
          overrides.enableEplb = true;
        }
        pushEntry(
          displayName,
          rawVal,
          b,
          line,
          "checked-only",
          "动态 EPLB 配置",
          "已贯通至容量校验与部署包配置；动态热点迁移耗时与收益未伪造",
        );
        return;
      }
      case "VLLM_ALLOW_LONG_MAX_MODEL_LEN": {
        const b = parseBoolScalar(rawVal);
        overrides.allowLongMaxModelLen = b;
        pushEntry(
          displayName,
          rawVal,
          b,
          line,
          b ? "modeled" : "checked-only",
          "超长上下文上限放行",
          b
            ? "允许 --max-model-len 超出模型原生 max_position_embeddings 进行容量与部署包核算"
            : "保持模型原生 max_position_embeddings 上限校验",
        );
        return;
      }
      case "num-speculative-tokens":
      case "speculative-config.num_speculative_tokens": {
        const n = parsePosInt(rawVal, 0, 64);
        if (n === null) {
          rejectUnmodeled(
            displayName,
            rawVal,
            line,
            `${displayName} 取值 "${rawVal}" 非法（须为 0..64 整数），未生效`,
          );
          return;
        }
        overrides.numSpecTokens = n;
        speculativeConfigObj.num_speculative_tokens = n;
        pushEntry(
          displayName,
          rawVal,
          n,
          line,
          n > 0 ? "modeled" : "checked-only",
          "投机解码草稿显存与 KV 预留",
          n > 0
            ? "已计入投机解码草稿层显存与 KV 预留，并透传至部署包（逐 Token 接受率提速未外推）"
            : "投机步数为 0，不额外增加草稿权重或 KV 占用",
        );
        return;
      }
      case "speculative-config.method": {
        if (!/^[A-Za-z0-9._-]{1,64}$/.test(rawVal)) {
          rejectUnmodeled(displayName, rawVal, line, `${displayName} 取值 "${rawVal}" 非法，未生效`);
          return;
        }
        speculativeConfigObj.method = rawVal;
        pushEntry(
          displayName,
          rawVal,
          rawVal,
          line,
          "modeled",
          "投机解码方法",
          "决定草稿权重口径（如 MTP）并透传至容量评估与部署包",
        );
        return;
      }
      case "speculative-config.draft_tensor_parallel_size":
      case "speculative-config.prompt_lookup_max":
      case "speculative-config.prompt_lookup_min": {
        const subKey = key.slice("speculative-config.".length);
        const n = parsePosInt(rawVal, 1, 1024);
        if (n === null) {
          rejectUnmodeled(displayName, rawVal, line, `${displayName} 取值 "${rawVal}" 非法，未生效`);
          return;
        }
        speculativeConfigObj[subKey] = n;
        pushEntry(
          displayName,
          rawVal,
          n,
          line,
          "checked-only",
          "投机解码草稿并行/查表配置",
          "已透传至容量检查与部署包配置",
        );
        return;
      }
      case "speculative-config.disable_padded_drafter_batch": {
        const b = parseBoolScalar(rawVal);
        speculativeConfigObj.disable_padded_drafter_batch = b;
        pushEntry(
          displayName,
          rawVal,
          b,
          line,
          "checked-only",
          "投机解码草稿批配置",
          "已透传至容量检查与部署包配置",
        );
        return;
      }
      case "speculative-config.quantization": {
        if (!/^[A-Za-z0-9._-]{1,64}$/.test(rawVal)) {
          rejectUnmodeled(displayName, rawVal, line, `${displayName} 取值 "${rawVal}" 非法，未生效`);
          return;
        }
        speculativeConfigObj.quantization = rawVal;
        pushEntry(
          displayName,
          rawVal,
          rawVal,
          line,
          "checked-only",
          "投机解码草稿量化配置",
          "已透传至容量检查与部署包配置",
        );
        return;
      }
      case "HCCL_BUFFSIZE": {
        const n = parsePosInt(rawVal, 1, 65_536);
        if (n === null) {
          rejectUnmodeled(displayName, rawVal, line, `${displayName} 取值 "${rawVal}" 非法，未生效`);
          return;
        }
        overrides.hcclBuffsizeMiB = n;
        pushEntry(
          displayName,
          rawVal,
          n,
          line,
          "modeled",
          "HCCL 通信缓存预留",
          "按通信域扣减每 Die 可用预算，直接影响剩余 KV 块数",
        );
        return;
      }
      case "VLLM_USE_V2_MODEL_RUNNER": {
        const warning =
          rawVal === "1"
            ? "VLLM_USE_V2_MODEL_RUNNER=1 已冗余（v0.34.0+ 已移除 MRV1 并无条件使用 MRV2），建议取消设置。"
            : `VLLM_USE_V2_MODEL_RUNNER=${rawVal} 在 v0.34.0+ 会直接抛出 ValueError（MRV1 已移除、无条件使用 MRV2），请取消设置该开关。`;
        warnings.push(warning);
        pushEntry(displayName, rawVal, rawVal, line, "checked-only", "旧版 Model Runner 开关", warning);
        return;
      }
      case "ASCEND_RT_VISIBLE_DEVICES": {
        const devs = rawVal
          .split(",")
          .map((s) => s.trim())
          .filter((s) => s.length > 0)
          .map(Number)
          .filter((n) => Number.isInteger(n) && n >= 0);
        overrides.visibleDevices = devs;
        pushEntry(
          displayName,
          rawVal,
          devs.join(","),
          line,
          "checked-only",
          "可见逻辑 Die 核对",
          "校验可见逻辑设备数是否满足 TP×DP×PP 并行总需求",
        );
        return;
      }
      case "quantization": {
        const qNorm = rawVal.trim().toLowerCase();
        if (qNorm === "fp8" || qNorm === "fp8_block") {
          overrides.weightPrecision = "fp8_block";
          pushEntry(
            displayName,
            rawVal,
            "fp8_block",
            line,
            "modeled",
            "FP8 块量化权重",
            "识别 --quantization fp8，按 FP8 Block 权重精度建模",
          );
          return;
        }
        pushEntry(
          displayName,
          rawVal,
          rawVal,
          line,
          "checked-only",
          "量化后端核对",
          "识别 ascend 量化后端，具体模块位宽由量化描述文件或精度配置决定",
        );
        return;
      }
      case "scheduling-policy": {
        overrides.schedulingPolicy = rawVal;
        const tier: ScriptParamModelingTier = rawVal === "fcfs" ? "checked-only" : "unmodeled";
        pushEntry(
          displayName,
          rawVal,
          rawVal,
          line,
          tier,
          "基础调度顺序",
          rawVal === "fcfs" ? "与先到先服务（及可选短请求优先）基线一致" : `尚未建模 ${rawVal} 调度策略`,
        );
        return;
      }
      case "enable-prefix-caching": {
        const b = parseBoolScalar(rawVal);
        if (!b) {
          pushEntry(
            displayName,
            rawVal,
            false,
            line,
            "checked-only",
            "冷前缀基线对齐",
            "脚本显式关闭前缀缓存，与当前 0% 命中冷前缀推演完全一致",
          );
        } else {
          pushEntry(
            displayName,
            rawVal,
            true,
            line,
            "unmodeled",
            "前缀命中率未建模",
            "当前按 0% 前缀命中（冷缓存）保守下界推演，未凭空计入命中加速",
          );
        }
        return;
      }
      case "kv-transfer-config.kv_connector": {
        const normalized = normalizeSupportedPdConnector(rawVal);
        if (!normalized) {
          const reason = formatUnsupportedPdConnectorBlocker(rawVal);
          rejectUnmodeled(displayName, rawVal, line, reason);
          const existingReasons = Array.isArray(overrides.exportBlockReasons)
            ? (overrides.exportBlockReasons as readonly string[])
            : [];
          overrides.exportBlockReasons = [...existingReasons, reason];
          return;
        }
        overrides.kvConnector = normalized;
        pushEntry(
          displayName,
          rawVal,
          normalized,
          line,
          "modeled",
          "P/D KV 连接器",
          normalized === "MooncakeConnectorV1"
            ? "已提取并贯通 MooncakeConnectorV1 跨池协议核算与部署包"
            : `已提取并贯通 ${normalized} 静态容量与跨池规则核算（动态算子回放仅标定 MooncakeConnectorV1）`,
        );
        return;
      }
      case "kv-transfer-config.kv_role": {
        if (rawVal === "kv_producer" || rawVal === "kv_consumer" || rawVal === "kv_both")
          overrides.kvRole = rawVal;
        if (rawVal === "kv_producer") detectedPdRole = "prefill";
        else if (rawVal === "kv_consumer") detectedPdRole = "decode";
        pushEntry(
          displayName,
          rawVal,
          rawVal,
          line,
          "checked-only",
          "P/D 实例角色识别",
          `识别当前脚本属于 ${rawVal} 角色`,
        );
        return;
      }
      case "host":
      case "port":
      case "served-model-name":
      case "trust-remote-code":
      case "download-dir":
      case "tokenizer":
      case "uvicorn-log-level":
      case "log-config-file":
      case "enable-log-requests":
      case "disable-log-requests": {
        const val = BOOLEAN_CLI_FLAGS.has(key) ? parseBoolScalar(rawVal) : rawVal;
        pushEntry(
          displayName,
          rawVal,
          val,
          line,
          "checked-only",
          "服务接入/日志元数据",
          "仅影响 HTTP 监听或日志打印，不改变设备显存与算子步耗时",
        );
        return;
      }
      default: {
        pushEntry(
          displayName,
          rawVal,
          rawVal,
          line,
          "unmodeled",
          "尚未纳入本次仿真模型",
          `参数 ${displayName} 当前未参与容量或微步算子计时，已如实披露且未伪造任何收益`,
        );
      }
    }
  };

  const pendingExportedEnvs: { key: string; val: string; line: number }[] = [];
  const referencedVars = new Set<string>();
  const expandTracking = (raw: string): string => {
    raw.replace(
      /\$(?:\{([A-Za-z_]\w*)(?::-([^}]*))?\}|([A-Za-z_]\w*))/g,
      (_, a?: string, _fb?: string, b?: string) => {
        const k = a ?? b;
        if (k && vars.has(k)) referencedVars.add(k);
        return "";
      },
    );
    return expandShellVars(raw, vars);
  };

  const flattenJsonFlag = (stem: string, jsonText: string, line: number) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      throw new Error(`启动脚本第 ${line} 行 --${stem} 的 JSON 解析失败`);
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error(`启动脚本第 ${line} 行 --${stem} 须为 JSON 对象`);
    }
    const walk = (node: Record<string, unknown>, prefix: string) => {
      const entriesList = Object.entries(node);
      if (entriesList.length === 0) {
        classifyOption(prefix, "{}", line, false);
        return;
      }
      for (const [k, v] of entriesList) {
        const nextPath = `${prefix}.${k}`;
        if (v !== null && typeof v === "object" && !Array.isArray(v)) {
          walk(v as Record<string, unknown>, nextPath);
        } else {
          classifyOption(nextPath, typeof v === "string" ? v : JSON.stringify(v), line, false);
        }
      }
    };
    const root = parsed as Record<string, unknown>;
    if (stem === "additional-config") {
      // SchedulerConfig.from_additional_config (4fdaeb39 ascend_config.py#L1815-L1841)
      // prefers the nested subconfig as a whole over its deprecated top-level form.
      const scheduler = root.scheduler_config;
      if (
        scheduler === undefined ||
        (scheduler && typeof scheduler === "object" && !Array.isArray(scheduler))
      ) {
        const nested = (scheduler ?? {}) as Record<string, unknown>;
        for (const key of ["short_request_first_config", "batch_job_sched_config"]) {
          if (!Object.hasOwn(root, key)) continue;
          if (!Object.hasOwn(nested, key)) nested[key] = root[key];
          delete root[key];
          root.scheduler_config = nested;
          warnings.push(
            `additional_config.${key} 已弃用，请使用 additional_config.scheduler_config.${key}，嵌套配置优先。`,
          );
        }
      }
    }
    walk(root, stem);
  };

  for (const stmt of statements) {
    if (stmt.length === 0) continue;
    const first = stmt[0]!.text;
    if (
      first === "set" ||
      first === "echo" ||
      first === "if" ||
      first === "then" ||
      first === "else" ||
      first === "fi" ||
      first === "exit"
    ) {
      continue;
    }
    if (first === "export") {
      for (let i = 1; i < stmt.length; i++) {
        const tok = stmt[i]!;
        const eq = tok.text.indexOf("=");
        if (eq > 0) {
          const k = tok.text.slice(0, eq);
          const v = expandTracking(tok.text.slice(eq + 1));
          vars.set(k, v);
          pendingExportedEnvs.push({ key: k, val: v, line: tok.line });
        }
      }
      continue;
    }
    // Check leading VAR=VAL assignments
    let idx = 0;
    const inlineEnvs: { key: string; val: string; line: number }[] = [];
    while (idx < stmt.length && /^[A-Za-z_]\w*=/.test(stmt[idx]!.text)) {
      const tok = stmt[idx]!;
      const eq = tok.text.indexOf("=");
      const k = tok.text.slice(0, eq);
      const v = expandTracking(tok.text.slice(eq + 1));
      vars.set(k, v);
      inlineEnvs.push({ key: k, val: v, line: tok.line });
      idx++;
    }
    if (idx >= stmt.length) continue;

    while (idx < stmt.length && (stmt[idx]!.text === "nohup" || stmt[idx]!.text === "exec")) {
      idx++;
    }
    if (idx >= stmt.length) continue;

    let cmdStart = -1;
    let positionalModelAllowed = false;
    if (stmt[idx]!.text === "vllm" && stmt[idx + 1]?.text === "serve") {
      primaryCommandLine = stmt[idx]!.line;
      cmdStart = idx + 2;
      positionalModelAllowed = true;
    } else if (
      /^python3?(?:\.\d+)?$/.test(stmt[idx]!.text) &&
      stmt[idx + 1]?.text === "-m" &&
      stmt[idx + 2]?.text.includes("vllm.entrypoints")
    ) {
      primaryCommandLine = stmt[idx]!.line;
      cmdStart = idx + 3;
      positionalModelAllowed = false;
    }
    if (cmdStart < 0) continue;

    for (const envItem of inlineEnvs) {
      pendingExportedEnvs.push(envItem);
    }

    // Strip trailing redirections and background '&'
    const args: ScriptToken[] = [];
    for (let i = cmdStart; i < stmt.length; i++) {
      const t = stmt[i]!.text;
      if (t === "&" || t === "2>&1" || t === "1>&2") continue;
      if (t === ">" || t === ">>" || /^[12]?>>?$/.test(t)) {
        i++;
        continue;
      }
      if (/^[12]?>>?.+/.test(t)) continue;
      args.push({ text: expandTracking(t), line: stmt[i]!.line });
    }

    let i = 0;
    if (positionalModelAllowed && args[0] && !args[0].text.startsWith("-")) {
      rawModelArg = args[0].text;
      i = 1;
    }

    while (i < args.length) {
      const tok = args[i]!;
      let rawFlag = tok.text;
      let inlineValue: string | undefined;
      const eqPos = rawFlag.indexOf("=");
      if (rawFlag.startsWith("-") && eqPos > 0) {
        inlineValue = rawFlag.slice(eqPos + 1);
        rawFlag = rawFlag.slice(0, eqPos);
      }
      const mapped = SHORT_FLAG_ALIASES[rawFlag] ?? rawFlag;
      if (!mapped.startsWith("--")) {
        pushEntry(
          mapped,
          mapped,
          mapped,
          tok.line,
          "unmodeled",
          "未识别位置参数",
          `未识别的位置参数 "${mapped}"`,
        );
        i++;
        continue;
      }
      const flagKey = mapped.slice(2);
      if (flagKey === "model") {
        const val = inlineValue ?? args[++i]?.text ?? "";
        rawModelArg = val;
        i++;
        continue;
      }
      if (flagKey === "no-enable-prefix-caching") {
        classifyOption("enable-prefix-caching", "false", tok.line, false);
        i++;
        continue;
      }
      if (flagKey === "no-enable-log-requests" || flagKey === "disable-log-requests") {
        classifyOption("enable-log-requests", "false", tok.line, false);
        i++;
        continue;
      }
      if (BOOLEAN_CLI_FLAGS.has(flagKey)) {
        let boolStr = inlineValue;
        if (boolStr === undefined) {
          const peek = args[i + 1]?.text;
          if (peek && /^(?:true|false|0|1|yes|no|on|off)$/i.test(peek)) {
            boolStr = peek;
            i++;
          } else {
            boolStr = flagKey.startsWith("no-") ? "false" : "true";
          }
        }
        const canonicalKey = flagKey.startsWith("no-") ? flagKey.slice(3) : flagKey;
        classifyOption(canonicalKey, boolStr, tok.line, false);
        i++;
        continue;
      }
      const val = inlineValue ?? args[++i]?.text;
      if (val === undefined) {
        throw new Error(`启动脚本第 ${tok.line} 行选项 --${flagKey} 缺少参数值`);
      }
      const stem = flagKey.split(".")[0]!;
      if (JSON_OBJECT_FLAGS.has(flagKey) || (JSON_OBJECT_FLAGS.has(stem) && val.trim().startsWith("{"))) {
        flattenJsonFlag(flagKey, val, tok.line);
      } else {
        classifyOption(flagKey, val, tok.line, false);
      }
      i++;
    }
  }

  if (!primaryCommandLine) {
    throw new Error("启动脚本中未找到 vllm serve 或 vllm.entrypoints 启动命令");
  }

  for (const envItem of pendingExportedEnvs) {
    if (referencedVars.has(envItem.key) && !/^(?:HCCL_|VLLM_|ASCEND_)/.test(envItem.key)) {
      continue;
    }
    classifyOption(envItem.key, envItem.val, envItem.line, true);
  }

  if (Object.keys(speculativeConfigObj).length > 0) {
    overrides.speculativeConfig = Object.freeze({ ...speculativeConfigObj });
  }

  if (srfEnabled === true) {
    overrides.shortRequestFirst = Object.freeze({
      enabled: true,
      thresholdTokens: srfThreshold,
      maxLongWaitMs: srfMaxWait,
    });
  } else {
    if (srfEnabled === false) {
      overrides.shortRequestFirst = Object.freeze({
        enabled: false,
        thresholdTokens: srfThreshold,
        maxLongWaitMs: srfMaxWait,
      });
    }
    for (let idx = 0; idx < entries.length; idx++) {
      const e = entries[idx]!;
      if (
        (e.name === "--additional-config.scheduler_config.short_request_first_config.threshold" ||
          e.name === "--additional-config.scheduler_config.short_request_first_config.long_max_wait_ms") &&
        e.tier === "modeled"
      ) {
        entries[idx] = Object.freeze({
          ...e,
          tier: "checked-only" as const,
          explanation: "短请求优先开关未开启（enabled !== true），该子参数当前不改变等待队列顺序",
        });
      }
    }
  }

  const cleanedModelArg = rawModelArg?.replace(/[\\/]+$/, "") ?? "";
  const modelPathHint = cleanedModelArg ? (cleanedModelArg.split(/[\\/]/).pop() ?? cleanedModelArg) : "";
  if (overrides.cardId === undefined) {
    const explicitA5Card =
      inferExplicitA5CardFromText(cleanedModelArg) ?? inferExplicitA5CardFromText(scriptText);
    if (explicitA5Card) {
      overrides.cardId = explicitA5Card;
    }
  }
  const precisionHint = inferPrecisionFromPath(modelPathHint || cleanedModelArg);
  if (precisionHint && overrides.weightPrecision === undefined) {
    overrides.weightPrecision = precisionHint;
  } else if (!precisionHint && overrides.weightPrecision === undefined) {
    const unmodeledTag = detectUnmodeledPrecisionTag(modelPathHint || cleanedModelArg);
    if (unmodeledTag) {
      pushEntry(
        "weight-precision-tag",
        unmodeledTag,
        unmodeledTag,
        primaryCommandLine || 1,
        "unmodeled",
        "未建模权重精度后缀",
        `模型路径包含未纳入量化权重建模的精度后缀 "${unmodeledTag}"，已按回退精度估算并阻止导出可执行部署包`,
      );
      warnings.push(
        `模型路径包含未纳入量化权重建模的精度后缀 "${unmodeledTag}"，当前将按回退精度试算，请结合实机权重格式核对显存占用。`,
      );
    }
  }

  const modeledParams = Object.freeze(entries.filter((e) => e.tier === "modeled"));
  const checkedOnlyParams = Object.freeze(entries.filter((e) => e.tier === "checked-only"));
  const unmodeledParams = Object.freeze(entries.filter((e) => e.tier === "unmodeled"));
  if (unmodeledParams.length > 0) {
    warnings.push(
      `脚本包含 ${unmodeledParams.length} 项尚未纳入动态计时的参数（${unmodeledParams.map((p) => p.name).join("、")}），已如实列为未建模边界，绝不伪造收益。`,
    );
  }

  return Object.freeze({
    rawText: scriptText,
    primaryCommandLine,
    rawModelArg,
    modelPathHint,
    ...(precisionHint !== undefined ? { precisionHint } : {}),
    detectedPdRole,
    entries: Object.freeze(entries),
    modeledParams,
    checkedOnlyParams,
    unmodeledParams,
    extractedOverrides: Object.freeze(overrides as Partial<WorkbenchConfigOverrides>),
    warnings: Object.freeze(warnings),
  });
}

export function resolveWorkbenchModel(
  input?: WorkbenchModelInput,
  weightRevisionOverride?: string | null,
): ResolvedWorkbenchModel {
  const rawWeightRev = weightRevisionOverride !== undefined ? weightRevisionOverride : input?.weightRevision;
  const explicitlyUnbound =
    rawWeightRev === null || (typeof rawWeightRev === "string" && rawWeightRev.trim().length === 0);
  const requestedWeightRev =
    typeof rawWeightRev === "string" && rawWeightRev.trim().length > 0 ? rawWeightRev.trim() : undefined;
  if (!input || (!input.configJson && (!input.presetId || input.presetId === GLM52_CHALLENGE_ID))) {
    const displayName = input?.displayName ?? "GLM-5.2";
    const canonicalRev = GLM52_CHALLENGE_SOURCE_META.revision;
    const revMatchesFixed =
      !explicitlyUnbound && (!requestedWeightRev || requestedWeightRev === canonicalRev);
    const source: ResolvedModelSource = {
      tier: "hf-config-json",
      spec: GLM52_MODEL_SPEC,
      displayName,
      confidence: "exact-config",
      presetId: GLM52_CHALLENGE_ID,
      rawConfigJson: GLM52_RAW_CONFIG_JSON,
      quantHint: GLM52_QUANT_HINT,
      ...(revMatchesFixed ? { quantPrecisionMap: GLM52_QUANT_PRECISION_MAP } : {}),
      needsWeightConfirmation: !revMatchesFixed,
    };
    return Object.freeze({
      id: GLM52_CHALLENGE_ID,
      displayName,
      spec: GLM52_MODEL_SPEC,
      source,
      isMoe: GLM52_MODEL_SPEC.layers.some((l) => l.mlp.kind === "moe"),
      unrecognizedFields: Object.freeze([...GLM52_MODEL_SPEC.unrecognized]),
      ...(revMatchesFixed ? { quantPrecisionMap: GLM52_QUANT_PRECISION_MAP } : {}),
      quantHint: GLM52_QUANT_HINT,
      originRepo: GLM52_CHALLENGE_SOURCE_META.repo,
      originRevision: canonicalRev,
      ...(revMatchesFixed ? { weightRevision: canonicalRev } : {}),
      quantSource: revMatchesFixed ? ("verified-checkpoint" as const) : ("uniform-estimate" as const),
      isChallengePreset: true,
    });
  }

  if (input.configJson !== undefined) {
    const jsonText =
      typeof input.configJson === "string" ? input.configJson : JSON.stringify(input.configJson);
    const rawObj =
      typeof input.configJson === "string" ? (JSON.parse(input.configJson) as unknown) : input.configJson;
    const directParsed = parseHfConfig(rawObj);
    const res = resolveModelFromHfConfigJsonFast(jsonText, {
      ...(input.displayName ? { displayName: input.displayName } : {}),
      ...(input.quantDescriptionJson ? { quantDescriptionJson: input.quantDescriptionJson } : {}),
    });
    if (!res.ok) {
      throw new Error(res.error);
    }
    const resolved = res.resolved;
    const spec: ModelSpec =
      resolved.spec.unrecognized.length >= directParsed.unrecognized.length
        ? resolved.spec
        : { ...resolved.spec, unrecognized: directParsed.unrecognized };
    const displayName = input.displayName ?? resolved.displayName;
    const source: ResolvedModelSource = { ...resolved, spec, displayName };
    return Object.freeze({
      id: "custom-hf-config",
      displayName,
      spec,
      source,
      isMoe: spec.layers.some((l) => l.mlp.kind === "moe"),
      unrecognizedFields: Object.freeze([...spec.unrecognized]),
      ...(source.quantPrecisionMap ? { quantPrecisionMap: source.quantPrecisionMap } : {}),
      ...(source.quantHint ? { quantHint: source.quantHint } : {}),
      quantSource: source.quantPrecisionMap
        ? ("uploaded-description" as const)
        : ("uniform-estimate" as const),
      isChallengePreset: false,
    });
  }

  const presetId = input.presetId!;
  let catModel =
    getCatalogModel(presetId) ?? catalog.find((m) => m.id.toLowerCase() === presetId.toLowerCase());
  let boundRevision: string | undefined;
  if (!explicitlyUnbound && catModel && requestedWeightRev && isModelslimLoaded()) {
    try {
      catModel = bindCheckpoint(catModel, requestedWeightRev);
      boundRevision = requestedWeightRev;
    } catch {
      // Unknown or mismatched revision gracefully falls back to base catalog model.
    }
  }
  const baseSource = catModel ? catModel.source : resolveModelFromPreset(presetId);
  const { quantPrecisionMap: baseQuantMap, ...baseSourceWithoutMap } = baseSource;
  const source: ResolvedModelSource = explicitlyUnbound
    ? baseSourceWithoutMap
    : baseQuantMap
      ? { ...baseSourceWithoutMap, quantPrecisionMap: baseQuantMap }
      : baseSourceWithoutMap;
  const displayName = input.displayName ?? catModel?.name ?? source.displayName;
  const quantSource = explicitlyUnbound
    ? ("uniform-estimate" as const)
    : boundRevision || source.quantPrecisionMap
      ? ("verified-checkpoint" as const)
      : ("uniform-estimate" as const);
  return Object.freeze({
    id: catModel?.id ?? presetId,
    displayName,
    spec: source.spec,
    source: { ...source, displayName },
    isMoe: source.spec.layers.some((l) => l.mlp.kind === "moe"),
    unrecognizedFields: Object.freeze([...source.spec.unrecognized]),
    ...(source.quantPrecisionMap ? { quantPrecisionMap: source.quantPrecisionMap } : {}),
    ...(source.quantHint ? { quantHint: source.quantHint } : {}),
    ...(catModel?.origin.repo ? { originRepo: catModel.origin.repo } : {}),
    ...(catModel?.origin.revision ? { originRevision: catModel.origin.revision } : {}),
    ...(boundRevision ? { weightRevision: boundRevision } : {}),
    quantSource,
    isChallengePreset: false,
  });
}
