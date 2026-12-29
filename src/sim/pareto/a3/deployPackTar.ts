import { getWeightPrecisionSpec, isNativeFloat } from "../../modelspec/precisions";
import { EXPERIMENT_FIELD_BY_KEY } from "./experimentFieldRegistry";
import type { RoleDeployment } from "./workbenchContracts";
import type { WorkbenchDeploymentReport } from "./workbenchTrace";

const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
const encode = new TextEncoder();

const VALID_CUDAGRAPH_MODES = new Set([
  "NONE",
  "PIECEWISE",
  "FULL_DECODE_ONLY",
  "FULL",
  "FULL_AND_PIECEWISE",
]);
const VALID_PD_GATEWAY_POLICIES = new Set(["round-robin-proxy", "motor-kv-aware"]);
const VALID_PD_CONNECTORS = new Set(["MooncakeConnectorV1", "MooncakeLayerwiseConnector", "NixlConnector"]);
const SAFE_SPEC_KEY_RE = /^[a-z][a-z0-9_]{0,63}$/;
const SAFE_SPEC_STR_RE = /^[A-Za-z0-9._-]{1,64}$/;
const KNOWN_EFFECTIVE_CONFIG_KEYS = new Set<string>(EXPERIMENT_FIELD_BY_KEY.keys());

type ExtendedEffectiveConfig = WorkbenchDeploymentReport["effectiveConfig"] & {
  readonly dynamicEplb?: boolean;
  readonly eplbRedundantExperts?: number;
  readonly numSpecTokens?: number;
  readonly speculativeConfig?: Readonly<Record<string, unknown>>;
  readonly decodeNumSpecTokens?: number;
  readonly decodeSpeculativeConfig?: Readonly<Record<string, unknown>>;
  readonly allowLongMaxModelLen?: boolean;
};

// POSIX ustar: ASCII paths under 100 bytes, fixed uid/gid and timestamp.
function archive(files: Map<string, string>) {
  const chunks: Uint8Array[] = [];
  for (const [path, text] of files) {
    if (!/^[A-Za-z0-9_/-]+\.[a-z]+$/.test(path) || path.length > 99 || path.startsWith("/"))
      throw Error("非法归档路径");
    const data = encode.encode(text),
      header = new Uint8Array(512);
    const put = (offset: number, s: string) => header.set(encode.encode(s), offset);
    const oct = (offset: number, n: number, len: number) =>
      put(offset, `${n.toString(8).padStart(len - 1, "0")}\0`);
    put(0, path);
    oct(100, path.endsWith(".sh") ? 0o755 : 0o644, 8);
    oct(108, 0, 8);
    oct(116, 0, 8);
    oct(124, data.length, 12);
    oct(136, 0, 12);
    put(148, "        0");
    put(257, "ustar\x0000");
    put(265, "root");
    put(297, "root");
    oct(
      148,
      header.reduce((s, v) => s + v, 0),
      7,
    );
    chunks.push(header, data, new Uint8Array((512 - (data.length % 512)) % 512));
  }
  const bytes = new Uint8Array(chunks.reduce((n, c) => n + c.length, 1024));
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.length;
  }
  return bytes;
}

function int(n: number, max = 1048576) {
  if (!Number.isSafeInteger(n) || n < 1 || n > max) throw Error("启动参数超出安全范围");
  return n;
}

function nonNegInt(n: number, max = 1048576) {
  if (!Number.isSafeInteger(n) || n < 0 || n > max) throw Error("启动参数超出安全范围");
  return n;
}

function formatShellJson(value: unknown, label: string): string {
  const serialized = JSON.stringify(value);
  if (!serialized || /['\r\n\0]/.test(serialized)) {
    throw Error(`参数 ${label} 无法安全序列化为 POSIX 启动脚本，已阻止导出。`);
  }
  return serialized;
}

function sanitizeSpeculativeConfig(
  raw: Readonly<Record<string, unknown>> | undefined,
  numSpecTokens: number | undefined,
): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  if (raw) {
    if (typeof raw !== "object" || Array.isArray(raw)) {
      throw Error("speculative_config 格式不受支持，无法安全序列化为可执行部署包。");
    }
    for (const [k, v] of Object.entries(raw)) {
      if (v === undefined) continue;
      if (!SAFE_SPEC_KEY_RE.test(k)) {
        throw Error(`speculative_config 包含不受支持的键 "${k}"，已阻止生成不一致部署包。`);
      }
      if (typeof v === "boolean") {
        out[k] = v;
      } else if (typeof v === "number" && Number.isFinite(v)) {
        out[k] = v;
      } else if (typeof v === "string" && SAFE_SPEC_STR_RE.test(v)) {
        out[k] = v;
      } else {
        throw Error(`speculative_config.${k} 包含路径或非安全值，无法安全序列化为可执行部署包。`);
      }
    }
  }
  if (numSpecTokens !== undefined && numSpecTokens > 0) {
    out.num_speculative_tokens = int(numSpecTokens, 64);
  }
  if (out.num_speculative_tokens !== undefined && out.method === undefined) {
    out.method = "mtp";
  }
  return out;
}

function assertSupportedEffectiveConfig(c: ExtendedEffectiveConfig) {
  const unknownKeys = Object.entries(c)
    .filter(([k, v]) => v !== undefined && !KNOWN_EFFECTIVE_CONFIG_KEYS.has(k))
    .map(([k]) => k);
  if (unknownKeys.length > 0) {
    throw Error(
      `部署包导出受阻：存在无法安全序列化为可执行脚本的实验参数（${unknownKeys.join("、")}），已阻止生成不一致部署包。`,
    );
  }
  if (c.topology === "pd" && c.decodeCardId !== undefined && c.decodeCardId !== c.cardId) {
    throw Error(
      `部署包导出受阻：当前 Prefill 池（${c.cardId}）与 Decode 池（${c.decodeCardId}）采用异构硬件卡型，Motor 单一 hardware_type 部署模板暂不支持异构 P/D 一键打包，请统一双池卡型后再导出。`,
    );
  }
  if (c.cudagraphMode !== undefined && !VALID_CUDAGRAPH_MODES.has(c.cudagraphMode)) {
    throw Error(`部署包导出受阻：不支持的 cudagraph_mode（${String(c.cudagraphMode)}）。`);
  }
  if (c.decodeCudagraphMode !== undefined && !VALID_CUDAGRAPH_MODES.has(c.decodeCudagraphMode)) {
    throw Error(`部署包导出受阻：不支持的 decode cudagraph_mode（${String(c.decodeCudagraphMode)}）。`);
  }
  if (c.weightNzMode !== undefined && c.weightNzMode !== 0 && c.weightNzMode !== 1 && c.weightNzMode !== 2) {
    throw Error(`部署包导出受阻：不支持的 weight_nz_mode（${String(c.weightNzMode)}）。`);
  }
  if (c.pdGatewayPolicy !== undefined && !VALID_PD_GATEWAY_POLICIES.has(c.pdGatewayPolicy)) {
    throw Error(`部署包导出受阻：不支持的 P/D 网关策略（${String(c.pdGatewayPolicy)}）。`);
  }
  if (c.kvConnector !== undefined && !VALID_PD_CONNECTORS.has(c.kvConnector)) {
    throw Error(`部署包导出受阻：不支持的 P/D KV 连接器（${String(c.kvConnector)}）。`);
  }
  if (c.speculativeConfig !== undefined) {
    sanitizeSpeculativeConfig(c.speculativeConfig, c.numSpecTokens);
  }
  if (c.decodeSpeculativeConfig !== undefined) {
    sanitizeSpeculativeConfig(c.decodeSpeculativeConfig, c.decodeNumSpecTokens);
  }
}

type MultiNodeLayout =
  | { kind: "single"; podNpuNum: number; localDp: number }
  | { kind: "dp"; podNpuNum: number; localDp: number }
  | { kind: "ray"; podNpuNum: number }
  | { kind: "dp-ray"; podNpuNum: number; nodesPerDpReplica: number };

function resolveMultiNodeLayout(
  role: RoleDeployment,
  pcp: number,
  explicitLocalDp: number | undefined,
): MultiNodeLayout {
  const nodes = int(role.nodesPerInstance, 128);
  const worldSize = int(role.tpSize * role.dpSize * role.ppSize * pcp, 16384);
  if (worldSize % nodes !== 0) {
    throw Error(
      `跨机并行拓扑无法均匀映射到 ${nodes} 个节点（单实例总 Rank=${worldSize}，TP${role.tpSize}·PP${role.ppSize}·DP${role.dpSize}·PCP${pcp}），无法导出一致部署包。`,
    );
  }
  const podNpuNum = int(worldSize / nodes, 128);
  if (nodes === 1) {
    return { kind: "single", podNpuNum, localDp: int(role.dpSize, 128) };
  }
  const ranksPerDpReplica = int(role.tpSize * role.ppSize * pcp, 16384);
  if (
    role.dpSize > 1 &&
    role.dpSize % nodes === 0 &&
    ranksPerDpReplica <= podNpuNum &&
    podNpuNum % ranksPerDpReplica === 0
  ) {
    const localDp = int(role.dpSize / nodes, 128);
    if (explicitLocalDp !== undefined && explicitLocalDp !== localDp) {
      throw Error(
        `跨机 DP 切分冲突：data-parallel-size-local=${explicitLocalDp} 与 ${nodes} 节点均分（localDp=${localDp}）不一致。`,
      );
    }
    return { kind: "dp", podNpuNum, localDp };
  }
  if (role.dpSize === 1 && ranksPerDpReplica === worldSize && ranksPerDpReplica > podNpuNum) {
    return { kind: "ray", podNpuNum };
  }
  if (
    role.dpSize > 1 &&
    ranksPerDpReplica > podNpuNum &&
    ranksPerDpReplica % podNpuNum === 0 &&
    nodes === role.dpSize * (ranksPerDpReplica / podNpuNum)
  ) {
    return { kind: "dp-ray", podNpuNum, nodesPerDpReplica: ranksPerDpReplica / podNpuNum };
  }
  throw Error(
    `不支持的跨机并行切分（TP${role.tpSize}·PP${role.ppSize}·DP${role.dpSize}·PCP${pcp} 跨 ${nodes} 节点，单节点 ${podNpuNum} Rank），无法安全生成启动脚本。`,
  );
}

interface RoleSerialization {
  readonly config: Record<string, unknown>;
  readonly env: Record<string, string>;
  readonly flags: string[];
  readonly layout: MultiNodeLayout;
  readonly pcp: number;
  readonly nodes: number;
  readonly defaultModelPath: string;
}

function hasDistinctRolePrecisions(report: WorkbenchDeploymentReport): boolean {
  if (report.effectiveConfig.topology !== "pd") return false;
  const pRole = report.roles.find((r) => r.role === "prefill");
  const dRole = report.roles.find((r) => r.role === "decode");
  if (!pRole || !dRole) return false;
  return pRole.plan.inputSummary.weightPrecision !== dRole.plan.inputSummary.weightPrecision;
}

function defaultModelPathForRole(report: WorkbenchDeploymentReport, pool: RoleDeployment["role"]): string {
  if (!hasDistinctRolePrecisions(report)) return "/mnt/weight/model";
  return pool === "decode" ? "/mnt/weight/decode-model" : "/mnt/weight/prefill-model";
}

function serializeRole(report: WorkbenchDeploymentReport, role: RoleDeployment): RoleSerialization {
  const c = report.effectiveConfig as ExtendedEffectiveConfig;
  const pool = role.role;
  const summary = role.plan.inputSummary;
  const pcp = int(pool === "decode" ? (c.decodePcpSize ?? c.pcpSize) : c.pcpSize, 128);
  const dcp = int(pool === "decode" ? (c.decodeDcpSize ?? c.dcpSize) : c.dcpSize, 128);
  const explicitLocalDp = pool === "decode" ? (c.decodeDpLocalSize ?? c.dpLocalSize) : c.dpLocalSize;
  const nodes = int(role.nodesPerInstance, 128);
  const layout = resolveMultiNodeLayout(role, pcp, explicitLocalDp);

  const effectiveGpuMemoryUtilization = summary.gpuMemoryUtilization;
  if (
    !Number.isFinite(effectiveGpuMemoryUtilization) ||
    effectiveGpuMemoryUtilization <= 0 ||
    effectiveGpuMemoryUtilization > 1
  ) {
    throw Error("显存比例越界");
  }

  const roleCudagraphMode =
    pool === "decode"
      ? c.decodeEnforceEager
        ? "NONE"
        : (c.decodeCudagraphMode ?? summary.cudagraphMode ?? c.cudagraphMode)
      : (summary.cudagraphMode ?? c.cudagraphMode);
  const eager =
    pool === "decode"
      ? Boolean(c.decodeEnforceEager || roleCudagraphMode === "NONE")
      : Boolean(c.enforceEager || roleCudagraphMode === "NONE");
  const compilationConfig: Record<string, unknown> | undefined = eager
    ? undefined
    : {
        cudagraph_mode: roleCudagraphMode,
        ...(c.maxCudagraphCaptureSize !== undefined
          ? { max_cudagraph_capture_size: int(c.maxCudagraphCaptureSize, 1048576) }
          : {}),
      };

  const rawRedundant = c.numRedundantExperts ?? c.eplbRedundantExperts ?? summary.numRedundantExperts ?? 0;
  const redundantExperts = nonNegInt(rawRedundant, 65536);
  const dynamicEplb = Boolean(c.dynamicEplb);
  const enableEplb = Boolean(role.enableEp && (c.enableEplb || summary.enableEplb || dynamicEplb));
  const eplbConfig = enableEplb
    ? {
        num_redundant_experts: redundantExperts,
        ...(dynamicEplb ? { dynamic_eplb: true } : {}),
      }
    : undefined;

  // Align exported speculative flags strictly with each role's evaluated plan:
  // in PD mode, Prefill NEVER carries speculative draft flags (evaluated = 0); Decode & Mixed follow summary/role overrides.
  const decodeSpecDisabled = pool === "decode" && c.decodeNumSpecTokens === 0;
  const roleSpecTokens =
    pool === "prefill" || decodeSpecDisabled
      ? undefined
      : pool === "decode"
        ? summary.numSpecTokens > 0
          ? summary.numSpecTokens
          : (c.decodeNumSpecTokens ?? c.numSpecTokens)
        : summary.numSpecTokens > 0
          ? summary.numSpecTokens
          : c.numSpecTokens;
  const rawSpecConfig =
    pool === "prefill" || decodeSpecDisabled
      ? undefined
      : pool === "decode"
        ? (summary.speculativeConfig ?? c.decodeSpeculativeConfig ?? c.speculativeConfig)
        : (summary.speculativeConfig ?? c.speculativeConfig);
  const speculativeConfig =
    rawSpecConfig || (roleSpecTokens !== undefined && roleSpecTokens > 0)
      ? sanitizeSpeculativeConfig(rawSpecConfig, roleSpecTokens)
      : undefined;

  const additionalConfig: Record<string, unknown> = {};
  const weightNzMode = c.weightNzMode ?? summary.weightNzMode;
  if (weightNzMode !== undefined) {
    additionalConfig.weight_nz_mode = weightNzMode;
  }
  if (role.enableEp && (c.enableSharedExpertDp || summary.enableSharedExpertDp)) {
    additionalConfig.enable_shared_expert_dp = true;
  }
  if (c.enableMlapo !== undefined) {
    additionalConfig.enable_mlapo = Boolean(c.enableMlapo);
  }
  if (pool !== "decode" && c.shortRequestFirst?.enabled) {
    additionalConfig.scheduler_config = {
      short_request_first_config: {
        enabled: true,
        ...(c.shortRequestFirst.thresholdTokens !== undefined
          ? { threshold: nonNegInt(c.shortRequestFirst.thresholdTokens, 1048576) }
          : {}),
        ...(c.shortRequestFirst.maxLongWaitMs !== undefined
          ? { long_max_wait_ms: nonNegInt(c.shortRequestFirst.maxLongWaitMs, 86_400_000) }
          : {}),
      },
    };
  }

  const roleWeightPrecision = summary.weightPrecision;
  const cliQuantFlag =
    getWeightPrecisionSpec(roleWeightPrecision)?.cliQuantizationFlag ??
    (roleWeightPrecision.startsWith("w") || isNativeFloat(roleWeightPrecision) ? "ascend" : null);
  const defaultModelPath = defaultModelPathForRole(report, pool);
  const config: Record<string, unknown> = {
    model: defaultModelPath,
    served_model_name: "infra-lab",
    tensor_parallel_size: int(role.tpSize, 128),
    data_parallel_size: int(role.dpSize, 128),
    pipeline_parallel_size: int(role.ppSize, 128),
    ...(layout.kind === "ray" || layout.kind === "dp-ray" ? { distributed_executor_backend: "ray" } : {}),
    ...(role.enableEp ? { enable_expert_parallel: true } : {}),
    ...(enableEplb ? { enable_eplb: true, eplb_config: eplbConfig } : {}),
    ...(eager ? { enforce_eager: true } : { compilation_config: compilationConfig }),
    ...(cliQuantFlag ? { quantization: cliQuantFlag } : {}),
    ...(c.kvCacheDtype !== "auto" ? { kv_cache_dtype: c.kvCacheDtype } : {}),
    dtype: c.activationDtype === "float16" || roleWeightPrecision === "fp16" ? "float16" : "bfloat16",
    max_model_len: int(role.maxModelLen, 16777216),
    max_num_seqs: int(role.maxNumSeqs),
    block_size: int(role.blockSizeTokens),
    max_num_batched_tokens: int(role.maxNumBatchedTokens, 16777216),
    gpu_memory_utilization: effectiveGpuMemoryUtilization,
    ...(pcp > 1 ? { prefill_context_parallel_size: pcp } : {}),
    ...(dcp > 1 ? { decode_context_parallel_size: dcp } : {}),
    ...(speculativeConfig ? { speculative_config: speculativeConfig } : {}),
    ...(report.model.spec.visionSpec && !c.includeVisionEncoder
      ? { limit_mm_per_prompt: { image: 0, video: 0 } }
      : {}),
    ...(Object.keys(additionalConfig).length > 0 ? { additional_config: additionalConfig } : {}),
  };

  const hccl = int(c.hcclBuffsizeMiB ?? 200, 65536);
  const roleEnv: Record<string, string> = { HCCL_BUFFSIZE: String(hccl) };
  const allowLong = Boolean(
    c.allowLongMaxModelLen ||
      summary.allowLongMaxModelLen ||
      role.maxModelLen > report.model.spec.maxPosition,
  );
  if (allowLong) {
    roleEnv.VLLM_ALLOW_LONG_MAX_MODEL_LEN = "1";
  }
  const visibleDevices = pool === "decode" ? (c.decodeVisibleDevices ?? c.visibleDevices) : c.visibleDevices;
  if (visibleDevices && visibleDevices.length > 0) {
    const seen = new Set<number>();
    const cleanDevs = visibleDevices.map((d) => {
      const idx = nonNegInt(d, 1023);
      if (seen.has(idx)) throw Error("ASCEND_RT_VISIBLE_DEVICES 包含重复设备编号");
      seen.add(idx);
      return idx;
    });
    roleEnv.ASCEND_RT_VISIBLE_DEVICES = cleanDevs.join(",");
  }

  const flags = Object.entries(config)
    .filter(([k]) => k !== "model")
    .map(([k, v]) => {
      const cli = `--${k.replaceAll("_", "-")}`;
      if (v === true) return cli;
      if (typeof v === "object" && v !== null) return `${cli} '${formatShellJson(v, k)}'`;
      return `${cli} ${String(v)}`;
    });

  return { config, env: roleEnv, flags, layout, pcp, nodes, defaultModelPath };
}

/** Build a clean single-role `vllm serve` command string for Doctor handoff. */
export function buildRoleServeCommand(report: WorkbenchDeploymentReport, role: RoleDeployment): string {
  const { env, flags, defaultModelPath } = serializeRole(report, role);
  const envPrefix = Object.entries(env)
    .map(([k, v]) => `${k}=${v}`)
    .join(" ");
  return `${envPrefix ? `${envPrefix} ` : ""}vllm serve ${defaultModelPath} ${flags.join(" ")}`;
}

/** Only typed, validated numbers and constants enter shell source. No raw
 * command, imported config, credentials, host paths or model names. */
export function deployPackTar(report: WorkbenchDeploymentReport) {
  if (!report.canBoot) throw Error("部署受阻，请先修复容量或配置后导出。");
  const unsupportedEntries = [report.ascendSupport?.primary, report.ascendSupport?.decode].filter(
    (s): s is NonNullable<typeof s> => Boolean(s?.unsupported),
  );
  if (unsupportedEntries.length > 0) {
    const first = unsupportedEntries[0]!;
    const badItems = [
      ...(first.state === "no" ? [`模型 ${first.model ?? report.model.displayName}`] : []),
      ...(first.weightMark === "no" ? [`权重精度 ${first.mode}`] : []),
      ...first.features.filter((f) => f.state === "no").map((f) => f.key),
    ];
    throw Error(
      `部署包导出受阻：vLLM-Ascend ${first.version} 官方支持矩阵明确标示 ${first.hardware} 不支持当前组合（${badItems.join("、") || "矩阵标记 no"}），仅保留容量推演，已阻止生成可执行部署包。`,
    );
  }
  const unmodeledScriptParams =
    report.unmodeledScriptParams && report.unmodeledScriptParams.length > 0
      ? report.unmodeledScriptParams
      : (report.scriptAudit?.unmodeledParams.map((p) => p.name) ?? []);
  if (unmodeledScriptParams.length > 0) {
    throw Error(
      `部署包导出受阻：启动脚本包含尚未纳入建模的执行参数（${unmodeledScriptParams.join("、")}），已阻止生成与原脚本语义不一致的部署包。`,
    );
  }
  const requestedWeightRev = report.effectiveConfig.weightRevision;
  if (requestedWeightRev && report.model.weightRevision !== requestedWeightRev) {
    throw Error(
      `部署包导出受阻：指定的 ModelSlim 权重检查点 ${requestedWeightRev.slice(0, 12)} 尚未加载或未通过核验（当前仅为均匀量化估算），请等待权重清单加载完成或切换为已核验检查点后再导出。`,
    );
  }
  const carriedExportBlockers = report.effectiveConfig.exportBlockReasons ?? [];
  if (carriedExportBlockers.length > 0) {
    throw Error(`部署包导出受阻：${carriedExportBlockers.join("；")}`);
  }
  const c = report.effectiveConfig as ExtendedEffectiveConfig;
  assertSupportedEffectiveConfig(c);
  if (c.kvCacheDtype === "mxfp4") {
    throw Error(
      "部署包导出受阻：MXFP4 KV 缓存当前仅作 A5 analytical 容量试算，尚未核验对应可执行 KV 算子与启动参数，已阻止生成可执行部署包。",
    );
  }
  if (c.kvCacheDtype === "hif8") {
    for (const role of report.roles) {
      const arch = role.plan.wave4Arch;
      const summary = role.plan.inputSummary;
      const pcp = summary.pcpSize ?? 1;
      const dcp = summary.dcpSize ?? 1;
      const isQuantizedModelSlim =
        summary.weightPrecision.startsWith("w") || isNativeFloat(summary.weightPrecision);
      if (!(arch.hasMla && arch.hasCsa2) || pcp > 1 || dcp > 1 || !isQuantizedModelSlim) {
        throw Error(
          "部署包导出受阻：--kv-cache-dtype hif8 (HiF8 C8) 仅支持稀疏 MLA 模型配合 ModelSlim 逐张量尺度（--quantization ascend）且要求 PCP=1、DCP=1；当前配置仅作 analytical 容量试算，已阻止生成可执行部署包。",
        );
      }
    }
  }
  const pd = c.topology === "pd";
  const files = new Map<string, string>(),
    env: Record<string, unknown> = {},
    engines: Record<string, unknown> = {};
  const deploy: Record<string, unknown> = {
    job_id: "infra-lab",
    weight_mount_path: "/mnt/weight/",
    ...(c.cardId === "a3-die64g" ? { hardware_type: "800I_A3" } : {}),
  };
  const inventory: Array<{
    instance: string;
    role: string;
    port: number;
    kvPort: number | null;
    nodes: number;
    blocks: number;
    tp: number;
    dp: number;
    pp: number;
    podNpuNum: number;
    multiNodeMode: MultiNodeLayout["kind"];
  }> = [];
  const parallel = (r: RoleDeployment) => ({
    tp_size: int(r.tpSize, 128),
    dp_size: int(r.dpSize, 128),
    pp_size: int(r.ppSize, 128),
  });
  const groups = Object.fromEntries(report.roles.map((r) => [r.role, parallel(r)]));
  let hasRayCluster = false;

  for (const role of report.roles) {
    const { role: pool, instanceIds } = role;
    const key = pool === "mixed" ? "union" : pool;
    const prefix = pool === "mixed" ? "hybrid" : pool === "prefill" ? "p" : "d";
    const { config, env: roleEnv, flags, layout, nodes, defaultModelPath } = serializeRole(report, role);
    if (layout.kind === "ray" || layout.kind === "dp-ray") hasRayCluster = true;

    deploy[`${prefix}_instances_num`] = int(role.instanceCount, 128);
    deploy[`single_${prefix}_instance_pod_num`] = nodes;
    deploy[`${prefix}_pod_npu_num`] = layout.podNpuNum;

    const transfer = pd
      ? {
          kv_connector: c.kvConnector ?? "MooncakeConnectorV1",
          kv_role: pool === "prefill" ? "kv_producer" : "kv_consumer",
          kv_connector_extra_config: groups,
        }
      : undefined;

    engines[`motor_engine_${key}_config`] = {
      engine_type: "vllm",
      engine_config: { ...config, ...(transfer ? { kv_transfer_config: transfer } : {}) },
    };
    env[`motor_engine_${key}_env`] = roleEnv;

    const exportLines = Object.entries(roleEnv).map(([k, v]) => `export ${k}=${v}`);

    for (const id of instanceIds) {
      if (!/^[A-Z][A-Z0-9_-]{0,30}$/.test(id) || inventory.some((x) => x.instance === id))
        throw Error("实例编号不合法或重复");
      const n = inventory.length,
        port = 8100 + n,
        kvPort = 16100 + n,
        rpc = 24100 + n;
      inventory.push({
        instance: id,
        role: pool,
        port,
        kvPort: pd ? kvPort : null,
        nodes,
        blocks: role.usableBlocksPerLane,
        tp: role.tpSize,
        dp: role.dpSize,
        pp: role.ppSize,
        podNpuNum: layout.podNpuNum,
        multiNodeMode: layout.kind,
      });

      for (let i = 0; i < nodes; i++) {
        const path = `launch/${id}${nodes > 1 ? `-node${i}` : ""}.sh`;
        if (layout.kind === "ray" && i > 0) {
          files.set(
            path,
            [
              "#!/bin/sh",
              "set -eu",
              ...exportLines,
              `exec ray start --block --address="\${RAY_HEAD_ADDR:?set RAY_HEAD_ADDR}:${rpc}" --resources='{"NPU":${layout.podNpuNum}}'`,
              "",
            ].join("\n"),
          );
          continue;
        }
        if (layout.kind === "dp-ray" && i % layout.nodesPerDpReplica !== 0) {
          const dpIdx = Math.floor(i / layout.nodesPerDpReplica);
          files.set(
            path,
            [
              "#!/bin/sh",
              "set -eu",
              ...exportLines,
              `exec ray start --block --address="\${RAY_HEAD_ADDR:?set RAY_HEAD_ADDR}:${rpc + dpIdx}" --resources='{"NPU":${layout.podNpuNum}}'`,
              "",
            ].join("\n"),
          );
          continue;
        }

        const args = [...flags, `--port ${port + i * 256}`];
        if (transfer) {
          args.push(
            `--kv-transfer-config '${formatShellJson({ ...transfer, kv_port: kvPort }, "kv_transfer_config")}'`,
          );
        }
        if (layout.kind === "dp") {
          args.push(
            `--data-parallel-size-local ${layout.localDp}`,
            `--data-parallel-start-rank ${i * layout.localDp}`,
            `--data-parallel-address "\${DP_MASTER_ADDR:?set DP_MASTER_ADDR}"`,
            `--data-parallel-rpc-port ${rpc}`,
            ...(i ? ["--headless"] : []),
          );
        } else if (layout.kind === "dp-ray") {
          const dpIdx = Math.floor(i / layout.nodesPerDpReplica);
          args.push(
            "--data-parallel-size-local 1",
            `--data-parallel-start-rank ${dpIdx}`,
            `--data-parallel-address "\${DP_MASTER_ADDR:?set DP_MASTER_ADDR}"`,
            `--data-parallel-rpc-port ${rpc}`,
            ...(dpIdx ? ["--headless"] : []),
          );
        }

        files.set(
          path,
          [
            "#!/bin/sh",
            "set -eu",
            ...exportLines,
            `MODEL_PATH="\${MODEL_PATH:-${defaultModelPath}}"`,
            'case "$MODEL_PATH" in /*) ;; *) echo "Use an absolute model path" >&2; exit 2;; esac',
            `exec vllm serve "$MODEL_PATH" ${args.join(" ")}`,
            "",
          ].join("\n"),
        );
      }
    }
  }

  const rr = c.pdGatewayPolicy === "round-robin-proxy";
  const legacyGreedy = pd && c.pdGatewayPolicy === undefined;
  const scheduler_config = {
    prefill_scheduler_type: rr ? "round_robin" : "load_balance",
    decode_scheduler_type: rr ? "round_robin" : "load_balance",
    ...(legacyGreedy ? { workbench_policy_note: "legacy-greedy-mapped-to-load-balance" } : {}),
  };
  const motor_coordinator_config: Record<string, unknown> = {
    scheduler_config,
    ...(pd && c.pdGatewayApiReplicas !== undefined ? { api_replicas: int(c.pdGatewayApiReplicas, 128) } : {}),
  };
  files.set(
    "motor/user_config.json",
    json({ motor_deploy_config: deploy, motor_coordinator_config, ...engines }),
  );
  files.set("motor/env.json", json(env));
  const prefillRole = report.roles.find((r) => r.role === "prefill") ?? report.roles[0];
  const decodeRole = report.roles.find((r) => r.role === "decode");
  const distinctRoleWeights = hasDistinctRolePrecisions(report);
  files.set(
    "verification/expected-capacity.json",
    json({
      topology: c.topology,
      precision: c.weightPrecision,
      prefillPrecision: prefillRole?.plan.inputSummary.weightPrecision ?? c.weightPrecision,
      ...(decodeRole ? { decodePrecision: decodeRole.plan.inputSummary.weightPrecision } : {}),
      kvCacheDtype: c.kvCacheDtype,
      ...(decodeRole ? { decodeKvQuant: decodeRole.plan.inputSummary.kvCacheDtype } : {}),
      ...(c.totalDeviceGiB !== undefined ? { totalDeviceGiB: c.totalDeviceGiB } : {}),
      ...(c.decodeTotalDeviceGiB !== undefined ? { decodeTotalDeviceGiB: c.decodeTotalDeviceGiB } : {}),
      ...(distinctRoleWeights
        ? {
            roleWeightPaths: {
              prefill: "/mnt/weight/prefill-model",
              decode: "/mnt/weight/decode-model",
            },
          }
        : {}),
      ...(c.weightRevision !== undefined ? { weightRevision: c.weightRevision } : {}),
      instances: inventory,
      ranks: report.rankBindings.map(({ instanceId, rank, cardIndex, dieIndex, memory: m }) => ({
        instanceId,
        rank,
        cardIndex,
        dieIndex,
        hbmGiB: m.hbmGiB,
        budgetGiB: m.budgetGiB,
        weightGiB: m.weightGiB,
        runtimeGiB: m.runtimeGiB,
        kvGiB: m.kvGiB,
      })),
    }),
  );
  files.set(
    "verification/acceptance.md",
    [
      "# 昇腾上卡验证",
      "",
      distinctRoleWeights
        ? "1. 核对 NPU、驱动、CANN、vLLM Ascend、权重精度与 KV 连接器版本。当前 P/D 池采用不同量化精度，默认分别读取 Prefill 权重目录 /mnt/weight/prefill-model 与 Decode 权重目录 /mnt/weight/decode-model，可设置绝对路径 MODEL_PATH 覆盖。"
        : "1. 核对 NPU、驱动、CANN、vLLM Ascend、权重精度与 KV 连接器版本。默认权重目录 /mnt/weight/model，可设置绝对路径 MODEL_PATH。",
      hasRayCluster
        ? "2. 手动拉起时每实例使用独占节点或隔离容器，按清单检查 HTTP、KV、DP 及 Ray 端口。跨机 TP/PP 需先在 node0 启动 Ray Head 并由 worker 节点通过 RAY_HEAD_ADDR 加入集群；跨机 DP 需设置共同的 DP_MASTER_ADDR，先启动 node0。按各节点实际网络配置 HCCL 与 RDMA。"
        : "2. 手动拉起时每实例使用独占节点或隔离容器，按清单检查 HTTP、KV 和 DP 端口。多节点设置共同的 DP_MASTER_ADDR，先启动 node0。按各节点实际网络配置 HCCL 与 RDMA。",
      ...inventory.map(
        (x) =>
          `   - ${x.instance} · ${x.role} · ${x.nodes} 节点（单节点 ${x.podNpuNum} NPU）· HTTP ${x.port} · KV ${x.kvPort ?? "无"}`,
      ),
      "3. 或将 motor/ 下的路由与引擎配置并入对应版本官方模板，补全本地镜像、地址、证书、存储及服务发现，先执行 deploy.py --dry-run。不要和手动脚本重复启动。load_balance 是负载均衡映射，未启用外部 KV 事件服务。",
      "4. 核对 /health、模型列表、跨池首词与 KV 回收。按 expected-capacity.json 比对每个 Rank 的 HBM 和实际 KV 块，再用相同工作负载验收 TTFT、TPOT 及 Goodput。",
      "",
    ].join("\n"),
  );
  return archive(files);
}
