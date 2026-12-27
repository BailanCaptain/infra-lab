/**
 * Shared Ascend / CANN / HCCL / vLLM fault signature catalog consumed by:
 * - Browser `Ctrl+K` Omnibox (`QuickSearch.tsx`)
 * - Shared lexical/BM25 retrieval (`search-core.ts`) powering `pnpm wiki:find`, `pnpm wiki:mcp`, and `@infra-lab/mcp`
 *
 * Pure zero-dependency metadata module safe for browser Web Workers, SSR, and standalone MCP bundles.
 */

export interface FaultSignatureSpec {
  readonly code: string;
  readonly role: string;
  readonly title: string;
  readonly summary: string;
  readonly keywords: readonly string[];
  readonly route: string;
  /** Canonical wiki troubleshooting page IDs for `wiki:find` / MCP `wiki_search` parity. */
  readonly wikiPageIds: readonly string[];
  /**
   * Optional anchored domain terms that must exist on a candidate page in `Index` before
   * bridging browser-only fault signatures (`EZ9999` / `EH9999` / `507018` / `KV-PREEMPT`),
   * ensuring clean synthetic negative-control indexes never receive hardcoded phantom hits.
   */
  readonly bridgeAnchorTerms?: readonly string[] | undefined;
}

export const FAULT_SIGNATURE_CATALOG: readonly FaultSignatureSpec[] = [
  {
    code: "EI0002",
    role: "CASCADE",
    title: "HCCL 执行期 Notify 等待超时（Notify wait execute timeout）",
    summary:
      "常为次生等待症状：同组某张卡在前序算子或录图期提前异常退出时，其余卡在集合屏障等到超时；先合并多卡日志按时间戳定位首错 Rank，勿盲调超时阈值",
    keywords: [
      "ei0002",
      "hccl",
      "notify wait",
      "notify wait execute timeout",
      "hccl_e_wait_timeout",
      "timeout",
      "allreduce",
      "cascade",
      "连坐",
    ],
    route: "/wiki/inference-troubleshooting",
    wikiPageIds: ["inference-troubleshooting", "cann-hccl"],
  },
  {
    code: "EZ9999",
    role: "ROOT CAUSE",
    title: "Inner Error / NPU OOM during capture_model() ACLGraph",
    summary: "首错真凶：录图池击穿 1−u 余量或底层算子失败，优先回溯最早时间戳 Rank",
    keywords: ["ez9999", "oom", "aclgraph", "capture_model", "root cause", "首错", "录图"],
    route: "/wiki/inference-troubleshooting",
    wikiPageIds: ["inference-troubleshooting", "acl-graph", "npugraph-ex"],
    bridgeAnchorTerms: ["首错", "显存", "aclgraph", "npugraphex"],
  },
  {
    code: "507015",
    role: "ROOT CAUSE",
    title: "AI Core 执行异常（AICore Exception / CheckSmmuFault）",
    summary:
      "昇腾 AI Core 执行异常首错码（区别于算术溢出 207003），剥离次生 EI0002 后查同 PID plog 的 CheckSmmuFault 与 fault kernel_name",
    keywords: ["507015", "aicore", "checksmmufault", "runtime", "stream sync", "root cause"],
    route: "/wiki/inference-troubleshooting",
    wikiPageIds: ["inference-troubleshooting", "ai-core"],
  },
  {
    code: "507018",
    role: "AICPU",
    title: "ACL_ERROR_RT_AICPU_EXCEPTION（AICPU 算子或 HCCL 线程同步异常）",
    summary:
      "CANN Runtime 返回码 507018：AI CPU 任务执行异常（常伴随 PreSyncInterThreads / HCCL 同步或非合法算子参数报错），剥离次生等待后核对同 PID plog 首错栈",
    keywords: ["507018", "acl_error_rt_aicpu_exception", "aicpu", "presyncinterthreads", "hccl", "runtime"],
    route: "/wiki/cann-hccl",
    wikiPageIds: ["cann-hccl", "ascend-runtime-and-tuning", "engine-processes"],
    bridgeAnchorTerms: ["hccl", "runtime", "aicpu"],
  },
  {
    code: "EL0004",
    role: "RUNTIME",
    title: "ACL Runtime Device Memory Allocation Failed",
    summary: "单卡 HBM 分配失败，核查权重加载期、profile_run 激活峰值与 KV 块池水位",
    keywords: ["el0004", "acl", "runtime", "malloc", "hbm", "oom"],
    route: "/wiki/inference-troubleshooting",
    wikiPageIds: ["device-memory", "inference-troubleshooting"],
  },
  {
    code: "EI0006",
    role: "HCCL",
    title: "HCCL 建链期 Socket 等待超时（Getting socket times out）",
    summary:
      "建链握手阶段等待对端 Socket 超时（区别于执行期 EI0002）；对端早退也会连带触发，先合并全组日志排除首错 Rank，再排查网卡、路由与端口",
    keywords: [
      "ei0006",
      "hccl",
      "roce",
      "socket",
      "getting socket times out",
      "linkestablish",
      "timeout",
      "建链",
    ],
    route: "/wiki/cann-hccl",
    wikiPageIds: ["cann-hccl", "inference-troubleshooting"],
  },
  {
    code: "107030",
    role: "ACLGRAPH",
    title: "CAPTURE_MODE_NOT_SUPPORT（当前图捕获模式不支持该操作）",
    summary:
      "录图流内混入受限同步或内存拷贝（非 HBM OOM）；先核实服务是否真中断，录图失败时用 --enforce-eager 对照排查",
    keywords: ["107030", "capture_mode_not_support", "aclgraph", "capture", "图捕获"],
    route: "/wiki/acl-graph",
    wikiPageIds: ["acl-graph", "npugraph-ex"],
  },
  {
    code: "161002",
    role: "ACLNN",
    title: "ACLNN Operator Shape / Dtype Compatibility Fault",
    summary: "底层算子输入精度或形状不合法（如 310P BF16 / 非法 NZ 组合），先带入推理工作台核验",
    keywords: ["161002", "aclnn", "dtype", "bf16", "310p", "shape"],
    route: "/tools?stage=deploy",
    wikiPageIds: ["inference-troubleshooting", "hardware-devices", "ops-and-kernels"],
  },
  {
    code: "EH9999",
    role: "HCCL",
    title: "HCCL Transport / RaSocketConnect Route Unreachable",
    summary: "跨机通信域网卡路由或 HCCL_IF_IP 配置错误导致建链中断",
    keywords: ["eh9999", "hccl", "rasocketconnect", "network", "roce"],
    route: "/wiki/cann-hccl",
    wikiPageIds: ["cann-hccl", "inference-troubleshooting"],
    bridgeAnchorTerms: ["hccl", "首错"],
  },
  {
    code: "KV-PREEMPT",
    role: "METRICS",
    title: "KV Cache Preemption Storm（/metrics 抢占雪崩）",
    summary: "num_preemptions_total 持续攀升触发重算风暴，收紧并发或调大 KV 块余量",
    keywords: ["kv-preempt", "preemption", "metrics", "抢占", "kv cache"],
    route: "/wiki/inference-performance-troubleshooting",
    wikiPageIds: ["inference-performance-troubleshooting", "kv-cache-memory-profiling"],
    bridgeAnchorTerms: ["抢占", "性能", "kvcache", "显存"],
  },
];
