import { RankEvidence, type RankTarget } from "./troubleshoot/RankEvidence";
import "../../design/tools.css";
import "./TroubleshootWorkbenchView.css";
import { type MouseEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { sourceUrl } from "../../content/wiki/index";
import { parseRepoRef } from "../../content/wiki/schema";
import type { WikiToolSpec } from "../../content/wiki/toolFence";
import type { AscendTargetVersion } from "../../sim/rules";
import {
  getTroubleshootFixture,
  TROUBLESHOOT_FIXTURES,
  type TroubleshootFixture,
} from "../../sim/troubleshoot/fixtures";
import type {
  CascadeCausalState,
  FirstFaultConfidence,
  LogAnalysisReport,
  LogDiagnosisFinding,
  RankSource,
  TroubleshootSeverity,
} from "../../sim/troubleshoot/logAnalyzer";
import { getTimelineScenario, type TimelineScenarioId } from "../../sim/troubleshoot/timelineSandbox";
import {
  isTroubleshootWorkerSupported,
  runGuardedTroubleshootAnalysisSync,
  type TroubleshootAnalysisBundle,
  type TroubleshootMalformedMetricsInfo,
  troubleshootWorkerClient,
} from "../../sim/troubleshoot/troubleshootWorkerClient";
import { WARGAME_SCENARIOS, type WarGameScenario } from "../../sim/wargame/scenarios";
import { useOptionalWikiAssistant } from "../wiki/assistant-context";
import { ToolDeepLinkById } from "./ToolDeepLinkChip";
import { RealFaultOscilloscopeSvg } from "./troubleshoot/CausalOscilloscope";
import { HighlightedCliCommand } from "./troubleshoot/HighlightedCliCommand";
import { NativeLogStreamViewer } from "./troubleshoot/LogStreamPanel";
import type { OscilloscopeZoom } from "./troubleshoot/oscilloscopeLayout";
import { SchematicTimelinePanel } from "./troubleshoot/SchematicTimelinePanel";
import { sharedWorkbenchEnvStore, useSharedWorkbenchEnv } from "./workbenchContext";
import {
  buildTroubleshootChatAnalysis,
  buildTroubleshootQueryParams,
  buildTroubleshootShareLink,
  copyTextToClipboard,
  hasExplicitTroubleshootQueryParams,
  matchExactTroubleshootFixtureId,
  parseTroubleshootQueryParams,
  sanitizeDiagnosticText,
  workbenchHandoffStore,
} from "./workbenchHandoff";

export type TroubleshootMode = "logs" | "timeline" | "full";
type ActiveWorkbenchPanel = "logs" | "timeline";
type TroubleshootStatusTone = "is-blocked" | "is-warn" | "is-neutral";

const SEVERITY_META: Readonly<Record<TroubleshootSeverity, { label: string; cls: string }>> = {
  error: { label: "故障定位 error", cls: "is-error" },
  warn: { label: "性能/风险 warn", cls: "is-warn" },
  info: { label: "诊断提示 info", cls: "is-unknown" },
};

const CONFIDENCE_META: Readonly<Record<FirstFaultConfidence, { label: string; cls: string }>> = {
  high: { label: "置信度: 高", cls: "is-high" },
  medium: { label: "置信度: 中", cls: "is-medium" },
  low: { label: "置信度: 低（需补证据）", cls: "is-low" },
};

const CASCADE_STATE_LABELS: Readonly<Record<CascadeCausalState, string>> = {
  "confirmed-after": "已证实晚于首错",
  "earlier-than-primary": "早于主错（前序独立）",
  "unverified-order": "缺时间戳/顺序待核",
  "no-primary": "无前序主错",
};

const RANK_SOURCE_LABELS: Readonly<Record<RankSource, string>> = {
  "explicit-rank": "显式 Rank 标签",
  "worker-ep": "Worker EP 进程",
  "worker-tp": "Worker TP 进程",
  "worker-dp-pp": "协调进程 DP/PP",
  "local-rank": "Local Rank",
  "device-id": "底层 Device ID",
};

const CATEGORY_LABELS: Readonly<Record<LogDiagnosisFinding["category"], string>> = {
  memory: "显存与容量",
  distributed: "HCCL 集合通信",
  "os-process": "主机 / 容器进程",
  compatibility: "芯片与量化兼容",
  graph: "ACLGraph / 编译",
  metrics: "/metrics 性能指标",
  "kv-transfer": "P/D KV 传输",
};

const PRIMARY_STARTER_FIXTURES: readonly { readonly id: string; readonly chipLabel: string }[] = [
  { id: "multi-rank-hccl-rank3-fault", chipLabel: "多卡 EI0002 首错" },
  { id: "real-910b3-u090-aclgraph-oom", chipLabel: "910B3 ACLGraph OOM" },
  { id: "exit-137-host-sigkill", chipLabel: "Exit 137 SIGKILL" },
  { id: "metrics-kv-preemption", chipLabel: "/metrics 抢占" },
  { id: "hccl-rasocket-ifname-cascade", chipLabel: "HCCL RaSocket" },
];

const PRIMARY_STARTER_ID_SET: ReadonlySet<string> = new Set(PRIMARY_STARTER_FIXTURES.map((item) => item.id));

interface FixtureGroup {
  readonly title: string;
  readonly fixtures: readonly TroubleshootFixture[];
}

function groupTroubleshootFixtures(fixtures: readonly TroubleshootFixture[]): readonly FixtureGroup[] {
  const groupOrder = [
    "HCCL 通信与建链",
    "显存与 ACLGraph",
    "进程退出与驱动环境",
    "量化、编译与 P/D 传输",
    "/metrics 与运行性能",
  ] as const;
  const buckets = new Map<string, TroubleshootFixture[]>(groupOrder.map((title) => [title, []]));
  for (const fixture of fixtures) {
    const id = fixture.id;
    const key =
      fixture.kind === "metrics" || id.includes("debug-logging")
        ? "/metrics 与运行性能"
        : id.includes("hccl") || id.includes("zmq")
          ? "HCCL 通信与建链"
          : id.includes("oom") || id.includes("memory") || id.includes("sleep")
            ? "显存与 ACLGraph"
            : id.includes("exit-") || id.includes("driver") || id.includes("plog")
              ? "进程退出与驱动环境"
              : "量化、编译与 P/D 传输";
    buckets.get(key)?.push(fixture);
  }
  return [...buckets.entries()]
    .filter(([, list]) => list.length > 0)
    .map(([title, list]) => ({ title, fixtures: list }));
}

const GROUPED_FIXTURES: readonly FixtureGroup[] = groupTroubleshootFixtures(TROUBLESHOOT_FIXTURES);

export interface ContextualKnobLink {
  readonly label: string;
  readonly focusKnobIds: readonly string[];
  readonly searchQuery: string;
}

const RULE_KNOB_LINKS: Readonly<Record<string, readonly ContextualKnobLink[]>> = {
  "hccl-timeout-cascade": [
    { label: "HCCL_BUFFSIZE", focusKnobIds: ["env_hccl_buffsize"], searchQuery: "HCCL_BUFFSIZE" },
  ],
  "hccl-link-or-ifname-fault": [
    {
      label: "HCCL_BUFFSIZE / RDMA",
      focusKnobIds: ["env_hccl_buffsize", "env_hccl_rdma_timeout", "env_hccl_rdma_retry_cnt"],
      searchQuery: "HCCL_",
    },
  ],
  "sleep-mode-fractal-nz-wakeup": [
    {
      label: "weight_nz_mode",
      focusKnobIds: ["cfg_weight_nz_mode", "cfg_rl_enabled"],
      searchQuery: "weight_nz_mode",
    },
  ],
  "debug-logging-hotpath-overhead": [
    {
      label: "VLLM_LOGGING_LEVEL",
      focusKnobIds: ["env_vllm_logging_level"],
      searchQuery: "VLLM_LOGGING_LEVEL",
    },
  ],
  "moe-mc2-or-modelslim-quant-fault": [
    {
      label: "enable_fused_mc2",
      focusKnobIds: ["cfg_enable_fused_mc2", "env_hccl_buffsize"],
      searchQuery: "enable_fused_mc2",
    },
    { label: "HCCL_BUFFSIZE", focusKnobIds: ["env_hccl_buffsize"], searchQuery: "HCCL_BUFFSIZE" },
  ],
  "graph-capture-failure": [
    {
      label: "cudagraph_mode / npugraph_ex",
      focusKnobIds: ["cfg_enable_npugraph_ex"],
      searchQuery: "cudagraph_mode",
    },
  ],
  "torchair-ge-graph-compile-fault": [
    {
      label: "npugraph_ex / static_kernel",
      focusKnobIds: ["cfg_enable_npugraph_ex", "cfg_enable_static_kernel"],
      searchQuery: "npugraph_ex",
    },
  ],
  "oom-stage-split": [
    {
      label: "gpu-memory-utilization",
      focusKnobIds: ["cli_gpu_memory_utilization", "env_pytorch_npu_alloc_conf"],
      searchQuery: "gpu-memory-utilization",
    },
    {
      label: "cudagraph_mode",
      focusKnobIds: ["cfg_enable_npugraph_ex"],
      searchQuery: "cudagraph_mode",
    },
  ],
  "pre-profile-free-memory": [
    {
      label: "gpu-memory-utilization",
      focusKnobIds: ["cli_gpu_memory_utilization"],
      searchQuery: "gpu-memory-utilization",
    },
  ],
  "metrics-kv-preemption-storm": [
    {
      label: "max-num-seqs / batched-tokens",
      focusKnobIds: ["cli_max_num_seqs", "cli_max_num_batched_tokens", "cli_gpu_memory_utilization"],
      searchQuery: "max-num-seqs",
    },
  ],
  "metrics-low-kv-high-latency": [
    {
      label: "cudagraph_mode / CPU 绑核",
      focusKnobIds: ["cfg_enable_cpu_binding", "env_task_queue_enable", "cfg_enable_npugraph_ex"],
      searchQuery: "cudagraph_mode",
    },
  ],
  "soc-310p-or-c8-compat": [
    {
      label: "kv-cache-dtype / quantization",
      focusKnobIds: ["cli_kv_cache_dtype", "cli_quantization"],
      searchQuery: "kv-cache-dtype",
    },
  ],
  "mooncake-pd-transfer-error": [
    {
      label: "kv_transfer / Mooncake",
      focusKnobIds: ["cli_kv_transfer_connector", "env_mooncake_config_path"],
      searchQuery: "mooncake",
    },
  ],
  "mooncake-adxl-endpoint-fallback": [
    {
      label: "Mooncake / layerwise",
      focusKnobIds: ["cli_kv_transfer_connector", "cli_kv_transfer_use_layerwise"],
      searchQuery: "mooncake",
    },
  ],
  "cann-driver-or-device-env-fault": [
    {
      label: "ASCEND_RT_VISIBLE_DEVICES",
      focusKnobIds: ["env_ascend_rt_visible_devices", "env_hccl_so_path"],
      searchQuery: "ASCEND_RT_VISIBLE_DEVICES",
    },
  ],
};

function resolvePrimaryKnobLinkForReport(report: LogAnalysisReport): ContextualKnobLink {
  for (const finding of report.findings) {
    const links = RULE_KNOB_LINKS[finding.ruleId];
    if (links && links.length > 0) return links[0]!;
  }
  return {
    label: "HCCL_BUFFSIZE / cudagraph_mode",
    focusKnobIds: ["env_hccl_buffsize", "cfg_weight_nz_mode", "env_vllm_logging_level"],
    searchQuery: "HCCL_BUFFSIZE",
  };
}

function SourceRefLink({ rawRef }: { rawRef: string }) {
  const parsed = parseRepoRef(rawRef);
  const href = parsed ? sourceUrl(parsed) : null;
  if (href) {
    return (
      <a className="wt-source-link" href={href} target="_blank" rel="noreferrer">
        {rawRef}
      </a>
    );
  }
  return <code className="wt-source-link wt-source-link-plain">{rawRef}</code>;
}

function buildTroubleshootAssistantPrompt(
  report: LogAnalysisReport,
  targetVersion: AscendTargetVersion,
): string {
  const { firstFaultVerdict, findings, unmatchedErrorLines } = report;
  const verdictLine =
    firstFaultVerdict.rank !== null
      ? `首错 Rank 判定：Rank ${firstFaultVerdict.rank}（${CONFIDENCE_META[firstFaultVerdict.confidence].label}）— ${firstFaultVerdict.rationale}`
      : `首错 Rank 判定：暂未锁定单一 Rank（${CONFIDENCE_META[firstFaultVerdict.confidence].label}）— ${firstFaultVerdict.rationale}`;

  const evidenceBlock =
    firstFaultVerdict.primaryEvidenceLines.length > 0
      ? firstFaultVerdict.primaryEvidenceLines
          .slice(0, 5)
          .map(
            (ev) =>
              `- [L${ev.lineNumber}${ev.rank !== null ? ` / Rank ${ev.rank}` : ""}${ev.timestamp ? ` / ${ev.timestamp}` : ""} / ${ev.kind === "root-cause" ? "主故障" : "次生超时"}] ${ev.rawLine}`,
          )
      : unmatchedErrorLines.length > 0
        ? unmatchedErrorLines
            .slice(0, 6)
            .map(
              (ev) =>
                `- [L${ev.lineNumber}${ev.rank !== null ? ` / Rank ${ev.rank}` : ""}${ev.timestamp ? ` / ${ev.timestamp}` : ""} / 未匹配规则异常行] ${ev.rawLine}`,
            )
        : ["- （当前输入以 /metrics 指标或无显式异常行为主）"];

  const topFindings =
    findings.length > 0
      ? findings
          .slice(0, 4)
          .map((f, idx) => `${idx + 1}. [${f.ruleId} · 证据 ${f.evidenceLevel}] ${f.title}：${f.summary}`)
      : ["未匹配到已知故障，请结合原始异常行与源码协助定位最后成功阶段与下一项取证命令。"];

  return [
    `请结合 vllm-ascend（排障规则库 v0.30.0 · 当前交接目标 ${targetVersion}）源码与排障流程，帮我深究以下在线排障工作台的分析结果：`,
    "",
    verdictLine,
    "",
    "关键证据行：",
    ...evidenceBlock,
    "",
    "命中的规则诊断：",
    ...topFindings,
    "",
    "请确认当前最优先的根因方向，并给出最小单项对照实验与验收标准。",
  ].join("\n");
}

function FirstFaultVerdictCard({
  report,
  isSampleDemo = false,
  highlightedLineNumber = null,
}: {
  report: LogAnalysisReport;
  isSampleDemo?: boolean;
  highlightedLineNumber?: number | null;
}) {
  const { firstFaultVerdict } = report;
  const detailsRef = useRef<HTMLDetailsElement | null>(null);
  const hostRef = useRef<HTMLElement | null>(null);
  const conf = CONFIDENCE_META[firstFaultVerdict.confidence];
  const cardTone =
    firstFaultVerdict.rank !== null
      ? "is-error"
      : firstFaultVerdict.primaryEvidenceLines.length > 0
        ? "is-warn"
        : "is-unknown";
  const allEv = firstFaultVerdict.primaryEvidenceLines;
  const explicitRoots = allEv.filter((ev) => ev.kind === "root-cause");
  const primaryVisibleLines = explicitRoots.length > 0 ? explicitRoots : allEv.slice(0, 1);
  const collateralLines =
    explicitRoots.length > 0 ? allEv.filter((ev) => ev.kind !== "root-cause") : allEv.slice(1);

  useEffect(() => {
    if (highlightedLineNumber === null || !hostRef.current) return;
    if (collateralLines.some((ev) => ev.lineNumber === highlightedLineNumber) && detailsRef.current) {
      detailsRef.current.open = true;
    }
    if (typeof hostRef.current.querySelector !== "function") return;
    const target = hostRef.current.querySelector<HTMLElement>(
      `[data-evidence-line="${highlightedLineNumber}"]`,
    );
    target?.scrollIntoView({ behavior: "auto", block: "nearest" });
  }, [highlightedLineNumber, collateralLines]);

  const hasProvenance =
    firstFaultVerdict.cascadeCausalState !== undefined ||
    Boolean(firstFaultVerdict.rankSource) ||
    firstFaultVerdict.slotMappable !== undefined ||
    Boolean(firstFaultVerdict.hostTag) ||
    Boolean(firstFaultVerdict.instanceTag) ||
    (report.visibleDevices !== null &&
      report.visibleDevices !== undefined &&
      report.visibleDevices.length > 0);

  return (
    <section
      ref={hostRef}
      className={`wt-ts-verdict-col ${cardTone}`}
      data-testid="first-fault-verdict"
      data-first-fault-rank={firstFaultVerdict.rank === null ? "none" : String(firstFaultVerdict.rank)}
      data-confidence={firstFaultVerdict.confidence}
    >
      <div className="wt-ts-pane-header">
        <span className="wt-ts-pane-title">因果根因证明链</span>
        <span className="wt-ts-verdict-meta">
          {isSampleDemo && <span>示例 · </span>}
          <span data-testid="first-fault-confidence">{conf.label}</span>
          {firstFaultVerdict.rank !== null ? (
            <span> · 首错 Rank {firstFaultVerdict.rank}</span>
          ) : (
            <span> · 未锁定单一首错 Rank</span>
          )}
        </span>
      </div>

      <div className="wt-ts-verdict-body">
        <div className="wt-ts-causal-node">
          <h3 className="wt-finding-title">
            {firstFaultVerdict.rank !== null
              ? `主根因：Rank ${firstFaultVerdict.rank} 最早触发硬件/运行期故障`
              : "最早出错的卡（首错 Rank）判定"}
            {firstFaultVerdict.cascadeRanks.length > 0 && (
              <span className="wt-ts-cascade-inline">
                （次生连带 Rank {firstFaultVerdict.cascadeRanks.join(" / ")}）
              </span>
            )}
          </h3>
          <p className="wt-finding-msg">{firstFaultVerdict.rationale}</p>
        </div>

        {hasProvenance && (
          <div className="wt-ts-provenance-line" data-testid="first-fault-provenance">
            {firstFaultVerdict.cascadeCausalState !== undefined && (
              <span data-testid="prov-cascade-state">
                因果: {CASCADE_STATE_LABELS[firstFaultVerdict.cascadeCausalState]}
              </span>
            )}
            {firstFaultVerdict.rankSource && (
              <span data-testid="prov-rank-source">
                来源: {RANK_SOURCE_LABELS[firstFaultVerdict.rankSource]}
              </span>
            )}
            {firstFaultVerdict.slotMappable !== undefined && (
              <span data-testid="prov-slot-mappable">
                槽位: {firstFaultVerdict.slotMappable ? "可定位物理槽" : "logical-only 仅逻辑归因"}
              </span>
            )}
            {report.visibleDevices && report.visibleDevices.length > 0 && (
              <span data-testid="prov-visible-devices">VISIBLE={report.visibleDevices.join(",")}</span>
            )}
            {firstFaultVerdict.hostTag && (
              <span data-testid="prov-host-tag">Host: {firstFaultVerdict.hostTag}</span>
            )}
            {firstFaultVerdict.instanceTag && (
              <span data-testid="prov-instance-tag">Inst: {firstFaultVerdict.instanceTag}</span>
            )}
          </div>
        )}

        {primaryVisibleLines.length > 0 && (
          <div className="wt-ts-evidence-list">
            {primaryVisibleLines.map((ev) => {
              const isHighlighted = highlightedLineNumber === ev.lineNumber;
              return (
                <div
                  key={`ff-${ev.lineNumber}-${ev.kind}`}
                  data-evidence-line={ev.lineNumber}
                  data-highlighted={isHighlighted ? "true" : "false"}
                  className={`wt-ts-evidence-row ${isHighlighted ? "is-highlighted-root" : ""}`}
                >
                  <span className={`wt-badge-judgment ${ev.kind === "root-cause" ? "is-error" : "is-warn"}`}>
                    {ev.kind === "root-cause" ? "主故障" : "关键日志"}
                  </span>
                  <span className="wt-baseline-pill">
                    L{ev.lineNumber}
                    {ev.rank !== null ? ` · Rank ${ev.rank}` : ""}
                    {ev.timestamp ? ` · ${ev.timestamp}` : ""}
                  </span>
                  <code className="wt-ts-evidence-code">{ev.rawLine}</code>
                </div>
              );
            })}
          </div>
        )}

        {collateralLines.length > 0 && (
          <details
            ref={detailsRef}
            className="wt-collateral-details"
            data-testid="troubleshoot-collateral-details"
          >
            <summary className="wt-collateral-summary" data-testid="troubleshoot-collateral-summary">
              <span>展开查看 {collateralLines.length} 条次生连带超时 / 伴随报错行</span>
              <span className="wt-advanced-summary-cta">点击展开</span>
            </summary>
            <div className="wt-collateral-body">
              {collateralLines.map((ev) => {
                const isHighlighted = highlightedLineNumber === ev.lineNumber;
                return (
                  <div
                    key={`ff-col-${ev.lineNumber}-${ev.kind}`}
                    data-evidence-line={ev.lineNumber}
                    data-highlighted={isHighlighted ? "true" : "false"}
                    className={`wt-ts-evidence-row ${isHighlighted ? "is-highlighted-cascade" : ""}`}
                  >
                    <span className="wt-badge-judgment is-warn">次生超时</span>
                    <span className="wt-baseline-pill">
                      L{ev.lineNumber}
                      {ev.rank !== null ? ` · Rank ${ev.rank}` : ""}
                      {ev.timestamp ? ` · ${ev.timestamp}` : ""}
                    </span>
                    <code className="wt-ts-evidence-code">{ev.rawLine}</code>
                  </div>
                );
              })}
            </div>
          </details>
        )}
      </div>
    </section>
  );
}

function MetricsSnapshotBar({ report }: { report: LogAnalysisReport }) {
  const m = report.metrics;
  if (!m.hasMetrics) return null;

  const kvPct = m.kvCacheUsageRatio !== undefined ? `${(m.kvCacheUsageRatio * 100).toFixed(1)}%` : "—";
  const ttftMs = m.ttftAvgSec !== undefined ? `${(m.ttftAvgSec * 1000).toFixed(0)} ms` : "—";
  const itlMs = m.itlAvgSec !== undefined ? `${(m.itlAvgSec * 1000).toFixed(1)} ms/tok` : "—";
  const prefixHitPct =
    m.prefixCacheHitRate !== undefined ? `${(m.prefixCacheHitRate * 100).toFixed(1)}%` : null;

  return (
    <section className="wt-section" data-testid="troubleshoot-metrics-snapshot">
      <div className="wt-section-head">
        <h3 className="wt-section-title">Prometheus /metrics 快照解析</h3>
        <span className="wt-section-meta">已识别 {m.rawMetricCount} 条 vllm:* 指标</span>
      </div>
      <div className="wt-kpi-grid">
        <div className="wt-kpi-card">
          <div className="wt-insight-title">
            <span>KV Cache 使用率</span>
            <span className="wt-baseline-pill">kv_cache_usage_perc</span>
          </div>
          <div className="wt-insight-value">{kvPct}</div>
        </div>
        <div className="wt-kpi-card">
          <div className="wt-insight-title">
            <span>运行 / 排队请求</span>
            <span className="wt-baseline-pill">running / waiting</span>
          </div>
          <div className="wt-insight-value">
            {m.numRequestsRunning ?? "—"} / {m.numRequestsWaiting ?? "—"}
          </div>
        </div>
        <div className="wt-kpi-card">
          <div className="wt-insight-title">
            <span>累计抢占次数</span>
            <span className="wt-baseline-pill">num_preemptions</span>
          </div>
          <div className="wt-insight-value">{m.numPreemptionsTotal ?? "—"}</div>
        </div>
        <div className="wt-kpi-card">
          <div className="wt-insight-title">
            <span>平均 TTFT / ITL</span>
            <span className="wt-baseline-pill">均值推导 [D]</span>
          </div>
          <div className="wt-insight-value">
            {ttftMs} · {itlMs}
          </div>
        </div>
        {prefixHitPct !== null && (
          <div className="wt-kpi-card" data-testid="troubleshoot-metric-prefix-cache-hit">
            <div className="wt-insight-title">
              <span>Prefix Cache 命中率</span>
              <span className="wt-baseline-pill">prefix_cache_hits/queries</span>
            </div>
            <div className="wt-insight-value">{prefixHitPct}</div>
          </div>
        )}
      </div>
    </section>
  );
}

function UnmatchedErrorFallbackCard({
  report,
  rawInput,
  hasAssistant,
  onAskAssistant,
}: {
  report: LogAnalysisReport;
  rawInput: string;
  hasAssistant: boolean;
  onAskAssistant: (report: LogAnalysisReport, rawInput: string, trigger: HTMLButtonElement) => void;
}) {
  return (
    <article className="wt-finding-card wt-ts-unknown-card" data-testid="troubleshoot-unmatched-fallback">
      <div className="wt-finding-head">
        <span className="wt-badge-judgment is-unknown">中性态 · 待核查</span>
        <span className="wt-badge-evidence">证据 [I]</span>
        <h4 className="wt-finding-title">未匹配到已知故障，以下异常行需要进一步核对</h4>
      </div>
      <p className="wt-finding-msg">
        以下原始异常行已被解析器捕获，但不属于内置 20
        条已核实故障签名。排障台不会标绿放行，也不会猜测未知根因，请结合完整上下文或直接送入问答助手联动源码深查：
      </p>
      <div className="wt-ts-evidence-list">
        {report.unmatchedErrorLines.map((line) => (
          <div key={`unmatched-L${line.lineNumber}`} className="wt-ts-evidence-row">
            <span className="wt-baseline-pill">
              原始异常 L{line.lineNumber}
              {line.rank !== null ? ` · Rank ${line.rank}` : ""}
              {line.timestamp ? ` · ${line.timestamp}` : ""}
            </span>
            <code className="wt-ts-evidence-code">{line.rawLine}</code>
          </div>
        ))}
      </div>
      {hasAssistant && (
        <div className="wt-ts-unknown-actions">
          <button
            type="button"
            className="wt-assistant-btn"
            data-testid="troubleshoot-unmatched-ask-assistant"
            onClick={(e: MouseEvent<HTMLButtonElement>) => onAskAssistant(report, rawInput, e.currentTarget)}
          >
            打包 {report.unmatchedErrorLines.length} 条原始异常行送入问答助手 →
          </button>
        </div>
      )}
    </article>
  );
}

function DiagnosisFindingCard({
  finding,
  onOpenKnobLink,
}: {
  finding: LogDiagnosisFinding;
  onOpenKnobLink: (link: ContextualKnobLink, sourceRuleTitle: string) => void;
}) {
  const sev = SEVERITY_META[finding.severity];
  const [cmdCopied, setCmdCopied] = useState(false);
  const knobLinks = RULE_KNOB_LINKS[finding.ruleId] ?? [];

  const handleCopyNextCmd = () => {
    void copyTextToClipboard(finding.nextEvidenceCmd).then((ok) => {
      if (ok) {
        setCmdCopied(true);
        setTimeout(() => setCmdCopied(false), 1600);
      }
    });
  };

  return (
    <article
      className={`wt-finding-card ${sev.cls}`}
      data-testid={`troubleshoot-finding-${finding.ruleId}`}
      data-severity={finding.severity}
    >
      <div className="wt-finding-head">
        <span className={`wt-badge-judgment ${sev.cls}`}>{sev.label}</span>
        <span className="wt-badge-scope">{CATEGORY_LABELS[finding.category]}</span>
        <span className="wt-badge-evidence">证据 [{finding.evidenceLevel}]</span>
        <h4 className="wt-finding-title">{finding.title}</h4>
      </div>

      <p className="wt-finding-msg">{finding.summary}</p>

      <div className="wt-finding-remediation">
        <div className="wt-ts-cmd-head">
          <strong>下一步现场取证命令：</strong>
          <button type="button" className="wt-preset-btn wt-ts-cmd-copy-btn" onClick={handleCopyNextCmd}>
            {cmdCopied ? "已复制命令" : "复制命令"}
          </button>
        </div>
        <HighlightedCliCommand command={finding.nextEvidenceCmd} />
        <div className="wt-ts-experiment-row">
          <strong>最小区分实验：</strong>
          {finding.experimentStep}
        </div>
        {knobLinks.length > 0 && (
          <div className="wt-ts-knob-links">
            <span className="wt-ts-eyebrow">关联调优开关：</span>
            {knobLinks.map((link) => (
              <button
                key={`${finding.ruleId}-knob-${link.label}`}
                type="button"
                className="wt-ts-knob-btn"
                data-testid={`troubleshoot-knob-link-${finding.ruleId}-${link.searchQuery}`}
                onClick={() => onOpenKnobLink(link, finding.title)}
              >
                查看 {link.label} →
              </button>
            ))}
          </div>
        )}
      </div>

      <details
        className="wt-collateral-details"
        data-testid={`troubleshoot-finding-details-${finding.ruleId}`}
      >
        <summary className="wt-collateral-summary">
          <span>
            展开源码机制依据
            {finding.matchedLines.length > 0 ? `与原始命中日志（${finding.matchedLines.length} 行）` : ""}
          </span>
          <span className="wt-advanced-summary-cta">点击展开</span>
        </summary>
        <div className="wt-collateral-body">
          <p className="wt-insight-meta">
            <strong>源码与机制依据：</strong>
            {finding.mechanism}
          </p>
          {finding.matchedLines.length > 0 && (
            <div className="wt-ts-evidence-list">
              {finding.matchedLines.map((line) => (
                <div key={`${finding.ruleId}-L${line.lineNumber}`} className="wt-ts-evidence-row">
                  <span className="wt-baseline-pill">
                    命中 L{line.lineNumber}
                    {line.rank !== null ? ` · Rank ${line.rank}` : ""}
                  </span>
                  <code className="wt-ts-evidence-code">{line.rawLine}</code>
                </div>
              ))}
            </div>
          )}
          {finding.sources.length > 0 && (
            <div className="wt-source-links">
              {finding.sources.map((src) => (
                <SourceRefLink key={`${finding.ruleId}-src-${src}`} rawRef={src} />
              ))}
            </div>
          )}
        </div>
      </details>

      {finding.wikiPageIds.length > 0 && (
        <div className="wt-finding-footer">
          <div className="wt-deeplinks">
            {finding.wikiPageIds.map((pageId) => (
              <ToolDeepLinkById key={`${finding.ruleId}-wiki-${pageId}`} pageId={pageId} />
            ))}
          </div>
        </div>
      )}
    </article>
  );
}

function RealLogAnalyzerPanel({
  report,
  canReconcile,
  hasStartupLines,
  metricsTruncated,
  malformedMetrics,
  analysisEngine,
  analysisElapsedMs,
  isAnalyzing,
  initialHighlightedLine = null,
  onFocusedLocationChange,
  onLocateRank,
  rankCount,
  rankDevices,
  activeFixtureId,
  rawInput,
  attachedCommand,
  onAttachedCommandChange,
  hasDoctorCommand,
  onSendCommandToDoctor,
  onOpenKnobLink,
  suggestedWarGame,
  onOpenSuggestedWarGame,
  embedded,
  sharedVersion,
  onSelectFixture,
  onClear,
  onRawInputChange,
  onAskAssistant,
  onHandoffToReconcile,
  hasAssistant,
}: {
  report: LogAnalysisReport;
  canReconcile: boolean;
  hasStartupLines: boolean;
  metricsTruncated: boolean;
  malformedMetrics: TroubleshootMalformedMetricsInfo;
  analysisEngine: "worker" | "sync";
  analysisElapsedMs: number;
  isAnalyzing: boolean;
  initialHighlightedLine?: number | null;
  onFocusedLocationChange?: ((rank: number | null, lineNumber: number | null) => void) | undefined;
  onLocateRank?: ((n: number) => void) | undefined;
  rankCount?: number | undefined;
  rankDevices?: readonly number[] | undefined;
  activeFixtureId: string;
  rawInput: string;
  attachedCommand: string;
  onAttachedCommandChange: (next: string) => void;
  hasDoctorCommand: boolean;
  onSendCommandToDoctor: () => void;
  onOpenKnobLink: (link: ContextualKnobLink, sourceContext: string) => void;
  suggestedWarGame: WarGameScenario | null;
  onOpenSuggestedWarGame: (caseId: string) => void;
  embedded: boolean;
  sharedVersion: AscendTargetVersion;
  onSelectFixture: (fixtureId: string) => void;
  onClear: () => void;
  onRawInputChange: (next: string) => void;
  onAskAssistant: (report: LogAnalysisReport, rawInput: string, trigger: HTMLButtonElement) => void;
  onHandoffToReconcile: (rawInput: string, report: LogAnalysisReport) => void;
  hasAssistant: boolean;
}) {
  const idPrefix = useId();
  const activeFixture = TROUBLESHOOT_FIXTURES.find((f) => f.id === activeFixtureId);
  const [selectedLogRank, setSelectedLogRank] = useState<number | null>(null);
  const [highlightedLineNumber, setHighlightedLineNumber] = useState<number | null>(initialHighlightedLine);
  const [stageFallbackNotice, setStageFallbackNotice] = useState<{
    rank: number;
    lineNumber: number | null;
    lineText: string | null;
  } | null>(null);

  useEffect(() => {
    if (initialHighlightedLine !== null) {
      setHighlightedLineNumber(initialHighlightedLine);
    }
  }, [initialHighlightedLine]);

  const resetSelection = () => {
    setSelectedLogRank(null);
    setHighlightedLineNumber(null);
    setStageFallbackNotice(null);
    onFocusedLocationChange?.(null, null);
  };
  const handleFixtureClick = (fixtureId: string) => {
    resetSelection();
    onSelectFixture(fixtureId);
  };
  const handleClearClick = () => {
    resetSelection();
    onClear();
  };
  const handleInputEdit = (next: string) => {
    resetSelection();
    onRawInputChange(next);
  };

  const hasErrorFinding = report.findings.some((f) => f.severity === "error");
  const hasWarnOrDegradation =
    report.findings.some((f) => f.severity === "warn") ||
    (report.metrics.numPreemptionsTotal ?? 0) > 0 ||
    malformedMetrics.malformedCount > 0 ||
    metricsTruncated;
  const statusTone: TroubleshootStatusTone = hasErrorFinding
    ? "is-blocked"
    : hasWarnOrDegradation
      ? "is-warn"
      : "is-neutral";

  const statusHeadline = hasErrorFinding
    ? report.firstFaultVerdict.rank !== null
      ? `定位到故障规则 · 首错指向 Rank ${report.firstFaultVerdict.rank}`
      : `命中 ${report.findings.length} 条故障规则`
    : hasWarnOrDegradation
      ? report.findings.length > 0
        ? `检测到 ${report.findings.length} 条性能 / 风险告警`
        : "检测到 /metrics 截断或畸形指标行（已安全降级保护）"
      : report.unmatchedErrorLines.length > 0
        ? `暂未定位根因（捕获 ${report.unmatchedErrorLines.length} 条异常原文）`
        : report.totalLines === 0
          ? "粘贴报错日志或 /metrics 指标后开始分析"
          : "现有日志不足以确认故障原因，请补充报错前后的输出";

  const formatLabel =
    report.inputKind === "metrics"
      ? "纯 /metrics"
      : report.inputKind === "mixed"
        ? "日志 + /metrics"
        : report.inputKind === "logs"
          ? "运行日志"
          : "空输入";

  const primaryKnobLink = useMemo(() => resolvePrimaryKnobLinkForReport(report), [report]);

  const selectLogEvidence = (rank: number, lineNumber: number | null) => {
    setSelectedLogRank(rank);
    setHighlightedLineNumber(lineNumber);
    onFocusedLocationChange?.(rank, lineNumber);
    if (lineNumber === null) {
      setStageFallbackNotice({
        rank,
        lineNumber: null,
        lineText: null,
      });
      return;
    }
    const inPrimaryVerdict = report.firstFaultVerdict.primaryEvidenceLines.some(
      (ev) => ev.lineNumber === lineNumber,
    );
    if (inPrimaryVerdict) {
      setStageFallbackNotice(null);
      return;
    }
    const rawLines = rawInput.split(/\r?\n/);
    const matchedRaw = rawLines[lineNumber - 1]?.trim() ?? null;
    setStageFallbackNotice({
      rank,
      lineNumber,
      lineText: matchedRaw,
    });
  };

  const handleOscilloscopeJump = (rank: number | null, lineNumber: number) => {
    if (rank !== null) setSelectedLogRank(rank);
    setHighlightedLineNumber(lineNumber);
    onFocusedLocationChange?.(rank, lineNumber);
    setStageFallbackNotice(null);
  };

  return (
    <div className="wt-section" data-testid="troubleshoot-panel-a">
      <div className="wt-ts-triage-split">
        {/* Left Sticky Rail (34% on desktop full — Single Clean Log Stream + Collapsible Intake) */}
        <aside className="wt-ts-left-rail" aria-label="多卡日志流与现场贴入">
          <div className="wt-ts-starter-strip">
            <div className="wt-ts-starter-top">
              <span
                className="wt-ts-eyebrow"
                data-testid={activeFixture ? "troubleshoot-demo-banner" : undefined}
              >
                {activeFixture ? `样例: ${activeFixture.label}` : `${formatLabel} · ${report.totalLines}L`}
              </span>
              <span className="wt-ts-engine-readout" data-testid="troubleshoot-engine-pill">
                {isAnalyzing
                  ? "解析中…"
                  : `${analysisEngine === "worker" ? "Worker" : "Sync"} ${analysisElapsedMs.toFixed(1)}ms`}
              </span>
              <button
                type="button"
                className="wt-ts-micro-btn"
                data-testid="troubleshoot-clear-input"
                aria-label="清空并粘贴你的真实日志"
                title="清空并粘贴你的真实日志"
                onClick={handleClearClick}
              >
                清空
              </button>
            </div>
            <div className="wt-ts-chip-row">
              {PRIMARY_STARTER_FIXTURES.map((starter) => {
                const isActive = starter.id === activeFixtureId;
                return (
                  <button
                    key={starter.id}
                    type="button"
                    className={`wt-ts-chip is-compact ${isActive ? "is-active" : ""}`}
                    data-testid={`troubleshoot-fixture-${starter.id}`}
                    onClick={() => handleFixtureClick(starter.id)}
                  >
                    {starter.chipLabel}
                  </button>
                );
              })}
            </div>
            <details
              className="wt-ts-intake-drawer"
              open={rawInput.trim().length === 0 || undefined}
              data-testid="troubleshoot-intake-drawer"
            >
              <summary className="wt-ts-drawer-summary">
                <span>粘贴原始日志 / 全部 {TROUBLESHOOT_FIXTURES.length} 份样例 ▾</span>
                <span className="wt-ts-engine-readout">
                  {report.detectedRanks.length > 0 ? `Rank ${report.detectedRanks.join(",")}` : formatLabel}
                </span>
              </summary>
              <div className="wt-ts-drawer-body">
                <label className="sr-only" htmlFor={`${idPrefix}-log-input`}>
                  粘贴报错日志、CANN/HCCL 错误码或 /metrics
                </label>
                <textarea
                  id={`${idPrefix}-log-input`}
                  className="wt-textarea wt-ts-textarea"
                  data-testid="troubleshoot-log-input"
                  spellCheck={false}
                  placeholder="粘贴多卡交错启动日志、CANN/HCCL 报错（EZ9999 / EI0006 / exitcode -9）或 curl /metrics 快照…"
                  value={rawInput}
                  onChange={(e) => handleInputEdit(e.target.value)}
                />
                <div className="wt-ts-parse-strip" data-testid="troubleshoot-parse-strip">
                  <span className="wt-ts-parse-pill">{report.totalLines} 行</span>
                  <span className="wt-ts-parse-pill is-accent">{formatLabel}</span>
                  {report.visibleDevices && report.visibleDevices.length > 0 && (
                    <span className="wt-ts-parse-pill is-accent">
                      VISIBLE={report.visibleDevices.join(",")}
                    </span>
                  )}
                </div>
                <details className="wt-ts-drawer" data-testid="troubleshoot-all-fixtures-drawer">
                  <summary className="wt-ts-drawer-summary">
                    <span>全部 {TROUBLESHOOT_FIXTURES.length} 份演练样例（按故障域分组）</span>
                    <span className="wt-advanced-summary-cta">展开</span>
                  </summary>
                  <div className="wt-ts-drawer-body">
                    {GROUPED_FIXTURES.map((group) => (
                      <div key={group.title}>
                        <div className="wt-ts-drawer-group-title">
                          {group.title}（{group.fixtures.length}）
                        </div>
                        <div className="wt-ts-chip-row">
                          {group.fixtures.map((fixture) => {
                            const isActive = fixture.id === activeFixtureId;
                            const testId = PRIMARY_STARTER_ID_SET.has(fixture.id)
                              ? `troubleshoot-drawer-fixture-${fixture.id}`
                              : `troubleshoot-fixture-${fixture.id}`;
                            return (
                              <button
                                key={fixture.id}
                                type="button"
                                className={`wt-ts-chip is-compact ${isActive ? "is-active" : ""}`}
                                data-testid={testId}
                                onClick={() => handleFixtureClick(fixture.id)}
                              >
                                {fixture.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </details>
              </div>
            </details>

            {(malformedMetrics.malformedCount > 0 || metricsTruncated) && (
              <div
                className="wt-ts-degradation-notice"
                data-testid="troubleshoot-metrics-degradation-notice"
                role="status"
              >
                <strong>/metrics 解析已启用安全降级保护</strong>
                <span>
                  {malformedMetrics.malformedCount > 0
                    ? `检测到 ${malformedMetrics.malformedCount} 行格式异常指标，已跳过${malformedMetrics.sampleLine ? `（${malformedMetrics.sampleLine}）` : ""}。`
                    : ""}
                  {metricsTruncated ? "检测到日志截断标记（[infra-view] metrics truncated）。" : ""}
                </span>
              </div>
            )}
          </div>

          {report.inputKind !== "metrics" && rawInput.trim().length > 0 && (
            <NativeLogStreamViewer
              rawInput={rawInput}
              report={report}
              highlightedLineNumber={highlightedLineNumber}
              onSelectLine={(lineNo, rank) => {
                if (rank !== null) setSelectedLogRank(rank);
                setHighlightedLineNumber(lineNo);
                onFocusedLocationChange?.(rank ?? selectedLogRank, lineNo);
              }}
            />
          )}

          {!embedded && (
            <section className="wt-ts-handoff-card" data-testid="troubleshoot-followup-bridge">
              <div className="wt-ts-starter-head">
                <span className="wt-ts-eyebrow">关联检查 · {sharedVersion}</span>
              </div>
              <div className="wt-ts-handoff-actions">
                {canReconcile && (
                  <button
                    type="button"
                    className="wt-preset-btn wt-ts-handoff-btn"
                    data-testid="troubleshoot-rail-reconcile"
                    onClick={() => onHandoffToReconcile(rawInput, report)}
                  >
                    {hasStartupLines ? "启动日志对账 →" : "核对显存 →"}
                  </button>
                )}
                <button
                  type="button"
                  className="wt-assistant-btn wt-ts-handoff-btn"
                  data-testid="troubleshoot-send-to-doctor"
                  disabled={!hasDoctorCommand}
                  onClick={onSendCommandToDoctor}
                >
                  检查命令 →
                </button>
                <button
                  type="button"
                  className="wt-preset-btn wt-ts-handoff-btn"
                  data-testid="troubleshoot-send-to-knobs"
                  onClick={() => onOpenKnobLink(primaryKnobLink, "在线排障工作台")}
                >
                  查看 {primaryKnobLink.label} →
                </button>
                {suggestedWarGame && (
                  <button
                    type="button"
                    className="wt-preset-btn wt-ts-handoff-btn"
                    data-testid="troubleshoot-open-wargame"
                    onClick={() => onOpenSuggestedWarGame(suggestedWarGame.id)}
                  >
                    实战闯关：{suggestedWarGame.code} →
                  </button>
                )}
              </div>

              <details className="wt-ts-attached-cmd-details">
                <summary className="wt-ts-attached-cmd-summary">
                  {attachedCommand.trim() ? "已附带启动命令（点开查看/编辑）" : "附加启动命令"}
                </summary>
                <div className="wt-ts-attached-cmd-body">
                  <textarea
                    className="wt-textarea wt-textarea-compact"
                    data-testid="troubleshoot-attached-cmd-input"
                    placeholder="粘贴本次启动使用的 vllm serve 命令，再点击「检查命令」。"
                    value={attachedCommand}
                    onChange={(e) => onAttachedCommandChange(e.target.value)}
                  />
                </div>
              </details>
            </section>
          )}
        </aside>

        {/* Right Primary Canvas (66% on desktop full — Timeline and evidence) */}
        <div className="wt-ts-right-canvas">
          <div
            className={`wt-ts-status-bar ${statusTone}`}
            data-testid="troubleshoot-summary-bar"
            data-status-tone={statusTone}
          >
            <div className="wt-summary-left">
              <span
                className={`wt-dot ${statusTone === "is-blocked" ? "is-signal" : statusTone === "is-warn" ? "is-weight" : "is-neutral"}`}
                aria-hidden="true"
              />
              <span className="wt-ts-status-headline">{statusHeadline}</span>
              <span className="wt-ts-verdict-meta">
                · 命中 {report.findings.length} 规则
                {report.firstFaultVerdict.cascadeRanks.length > 0
                  ? ` · 次生 Rank ${report.firstFaultVerdict.cascadeRanks.join("/")}`
                  : ""}
              </span>
            </div>
            <div className="wt-ts-status-actions">
              {canReconcile && (
                <button
                  type="button"
                  className="wt-preset-btn wt-ts-micro-btn"
                  data-testid="handoff-to-reconcile"
                  onClick={() => onHandoffToReconcile(rawInput, report)}
                >
                  {hasStartupLines ? "送去启动对账 →" : "带显存证据对账 →"}
                </button>
              )}
              {hasAssistant && (
                <button
                  type="button"
                  className="wt-assistant-btn wt-ts-micro-btn"
                  data-testid="troubleshoot-ask-assistant"
                  onClick={(e: MouseEvent<HTMLButtonElement>) =>
                    onAskAssistant(report, rawInput, e.currentTarget)
                  }
                >
                  打包首错与证据送入问答助手
                </button>
              )}
            </div>
          </div>

          {report.inputKind !== "metrics" &&
            (report.detectedRanks.length > 0 ||
              (report.firstFaultVerdict.timelineEvents?.length ?? 0) > 0) && (
              <div className="wt-ts-coupled-stage" data-testid="troubleshoot-coupled-stage">
                <div className="wt-ts-coupled-osc-cell">
                  <RealFaultOscilloscopeSvg
                    report={report}
                    highlightedLineNumber={highlightedLineNumber}
                    onSelectSpan={handleOscilloscopeJump}
                  />
                </div>
                {report.detectedRanks.length > 0 && (
                  <RankEvidence
                    report={report}
                    selected={selectedLogRank}
                    onEvidence={selectLogEvidence}
                    onLocateRank={onLocateRank}
                    rankCount={rankCount}
                    rankDevices={rankDevices}
                  />
                )}
              </div>
            )}

          {stageFallbackNotice && (
            <div className="wt-ts-stage-toast" data-testid="troubleshoot-3d-line-toast" role="status">
              <div>
                <strong>
                  已定位 Rank {stageFallbackNotice.rank}
                  {stageFallbackNotice.lineNumber !== null
                    ? `（L${stageFallbackNotice.lineNumber}，未列入首错摘要）`
                    : "（未找到对应报错原行）"}
                </strong>
                {stageFallbackNotice.lineText && (
                  <div>
                    <code className="wt-ts-evidence-code">{stageFallbackNotice.lineText}</code>
                  </div>
                )}
              </div>
              <button
                type="button"
                className="wt-preset-btn wt-ts-cmd-copy-btn"
                onClick={() => setStageFallbackNotice(null)}
              >
                收起
              </button>
            </div>
          )}

          <div className="wt-ts-verdict-deck">
            <MetricsSnapshotBar report={report} />

            <div className={report.inputKind !== "metrics" ? "wt-ts-verdict-split" : "wt-ts-verdict-single"}>
              {report.inputKind !== "metrics" && (
                <FirstFaultVerdictCard
                  report={report}
                  isSampleDemo={Boolean(activeFixture)}
                  highlightedLineNumber={highlightedLineNumber}
                />
              )}

              <section className="wt-ts-verdict-col" data-testid="troubleshoot-findings-section">
                <div className="wt-ts-pane-header">
                  <span className="wt-ts-pane-title">
                    手术刀 CLI 修复与下一步取证（{report.findings.length}）
                  </span>
                  <span className="wt-ts-verdict-meta">基于真实日志确定性匹配</span>
                </div>

                <div className="wt-ts-verdict-body">
                  {report.findings.length > 0 ? (
                    <div className="wt-findings-list">
                      {report.findings.map((finding) => (
                        <DiagnosisFindingCard
                          key={finding.ruleId}
                          finding={finding}
                          onOpenKnobLink={onOpenKnobLink}
                        />
                      ))}
                    </div>
                  ) : report.unmatchedErrorLines.length > 0 ? (
                    <UnmatchedErrorFallbackCard
                      report={report}
                      rawInput={rawInput}
                      hasAssistant={hasAssistant}
                      onAskAssistant={onAskAssistant}
                    />
                  ) : (
                    <div className="wt-empty-state">
                      当前输入未命中内置故障规则。请确认是否已粘贴包含完整 traceback、错误码（如 EI0006 /
                      EZ9999 / exitcode）或 Prometheus <code className="wt-code-inline">vllm:*</code>{" "}
                      指标的原始片段。
                    </div>
                  )}
                </div>
              </section>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function matchSuggestedWarGameCase(report: LogAnalysisReport, rawInput: string): WarGameScenario | null {
  const combined = `${rawInput}\n${report.findings.map((f) => `${f.ruleId} ${f.title}`).join("\n")}`;
  const hasEi0006 = /\bEI0006\b|HCCL_E_WAIT_TIMEOUT/i.test(combined);
  const hasOom = /\b(out of memory|ACL_ERROR_RT_MEMORY_ALLOCATION|EZ9999|capture_model)\b/i.test(combined);
  let targetId: WarGameScenario["id"] | null = null;
  if (hasEi0006 && hasOom) targetId = "rank3-oom-ei0006";
  else if (/\b(exitcode:\s*-9|SIGKILL|137|CUDA_VISIBLE_DEVICES)\b/i.test(combined))
    targetId = "exit-137-cgroup-sigkill";
  else if (/Mooncake|kv_transfer|TP_P|kv_producer/i.test(combined)) targetId = "pd-mooncake-kv-mismatch";
  else if (/static_kernel|910C|A3|dual.?die/i.test(combined)) targetId = "a3-dual-die-static-kernel-trap";
  else if (/preemption|kv_cache_usage_perc|num_preemptions/i.test(combined))
    targetId = "metrics-preemption-avalanche";
  else if (/capture_model|aclgraph|out of memory/i.test(combined)) targetId = "910b3-u090-aclgraph-oom";
  if (!targetId) return null;
  return WARGAME_SCENARIOS.find((s) => s.id === targetId) ?? null;
}

export function inferReconcileTpSize(report: LogAnalysisReport): number | undefined {
  if (report.firstFaultVerdict.rankSource === "worker-dp-pp") return undefined;
  if (report.visibleDevices && report.visibleDevices.length > 0) {
    return report.visibleDevices.length;
  }
  const ranks = [...new Set(report.detectedRanks)].sort((a, b) => a - b);
  if (ranks.length > 0 && ranks[0] === 0 && ranks[ranks.length - 1] === ranks.length - 1) {
    return ranks.length;
  }
  return undefined;
}

export interface TroubleshootWorkbenchViewProps extends RankTarget {
  mode?: TroubleshootMode | undefined;
  title?: string | undefined;
  summary?: string | undefined;
  embedded?: boolean | undefined;
  initialPresetId?: string | undefined;
  initialTab?: ActiveWorkbenchPanel | undefined;
  onNavigateToReconcile?: (() => void) | undefined;
  onNavigateToDoctor?: (() => void) | undefined;
  onNavigateToKnobs?: (() => void) | undefined;
  onNavigateToWarGame?: ((caseId: string) => void) | undefined;
  isActive?: boolean | undefined;
  searchParams?: URLSearchParams | undefined;
  locationKey?: string | undefined;
  onUpdateSearchParams?: ((nextParams: URLSearchParams, opts?: { replace?: boolean }) => void) | undefined;
}

export function TroubleshootWorkbenchView({
  onLocateRank,
  rankCount,
  rankDevices,
  mode,
  title,
  summary,
  embedded = false,
  initialPresetId,
  initialTab,
  onNavigateToReconcile,
  onNavigateToDoctor,
  onNavigateToKnobs,
  onNavigateToWarGame,
  isActive,
  searchParams,
  locationKey,
  onUpdateSearchParams,
}: TroubleshootWorkbenchViewProps) {
  const effectiveMode: TroubleshootMode = mode === "logs" || mode === "timeline" ? mode : "full";
  const assistant = useOptionalWikiAssistant();
  const sharedEnv = useSharedWorkbenchEnv();

  const isTroubleshootRouteActive =
    effectiveMode === "full" &&
    !embedded &&
    (isActive !== undefined ? isActive : searchParams?.get("tab") === "troubleshoot");

  const defaultPanel: ActiveWorkbenchPanel =
    effectiveMode === "timeline"
      ? "timeline"
      : effectiveMode === "logs"
        ? "logs"
        : initialTab === "timeline"
          ? "timeline"
          : "logs";

  const initialQuery = useMemo(
    () =>
      isTroubleshootRouteActive && searchParams ? parseTroubleshootQueryParams(searchParams) : undefined,
    [isTroubleshootRouteActive, searchParams],
  );
  const defaultFixture = useMemo(() => getTroubleshootFixture(initialPresetId), [initialPresetId]);
  const defaultScenario = useMemo(() => getTimelineScenario(initialPresetId), [initialPresetId]);
  const initialFixture = useMemo(
    () => getTroubleshootFixture(initialQuery?.fixtureId ?? initialPresetId),
    [initialQuery?.fixtureId, initialPresetId],
  );
  const initialScenario = useMemo(
    () => getTimelineScenario(initialQuery?.scenarioId ?? initialPresetId),
    [initialQuery?.scenarioId, initialPresetId],
  );

  const [rawInput, setRawInput] = useState<string>(
    !embedded && !initialQuery?.fixtureId && !initialPresetId ? "" : initialFixture.content,
  );
  const [attachedCommand, setAttachedCommand] = useState<string>("");
  const [handoffSourceLabel, setHandoffSourceLabel] = useState<string | null>(null);
  const lastTroubleshootHandoffSeqRef = useRef<number>(0);
  const strictModePendingHandoffRef =
    useRef<ReturnType<typeof workbenchHandoffStore.consumeTroubleshoot>>(null);
  const skipNextUrlRestoreRef = useRef<boolean>(false);
  const [activePanel, setActivePanel] = useState<ActiveWorkbenchPanel>(initialQuery?.panel ?? defaultPanel);
  const [scenarioId, setScenarioId] = useState<TimelineScenarioId>(initialScenario.id);
  const [timelineStep, setTimelineStep] = useState<number>(initialQuery?.step ?? 0);
  const [ghostOverlay, setGhostOverlay] = useState<boolean>(initialQuery?.ghost ?? false);
  const [timelineZoom, setTimelineZoom] = useState<OscilloscopeZoom>(initialQuery?.zoom ?? 1);
  const [focusedRank, setFocusedRank] = useState<number | null>(initialQuery?.rank ?? null);
  const [focusedLine, setFocusedLine] = useState<number | null>(initialQuery?.line ?? null);
  const [linkCopied, setLinkCopied] = useState<boolean>(false);
  const [shareNotice, setShareNotice] = useState<string | null>(null);

  useEffect(() => {
    if (embedded) return;
    const applyPending = (fromStrictRemount = false) => {
      const fresh = workbenchHandoffStore.consumeTroubleshoot(lastTroubleshootHandoffSeqRef.current);
      const payload = fresh ?? (fromStrictRemount ? strictModePendingHandoffRef.current : null);
      if (!payload) return;
      if (fresh) {
        lastTroubleshootHandoffSeqRef.current = fresh.seq;
        strictModePendingHandoffRef.current = fresh;
      }
      skipNextUrlRestoreRef.current = true;
      setActivePanel("logs");
      setRawInput(payload.logText);
      setAttachedCommand(payload.attachedCommand ?? "");
      setHandoffSourceLabel(payload.sourceLabel);
      setShareNotice(null);
    };
    applyPending(true);
    return workbenchHandoffStore.subscribe(() => applyPending(false));
  }, [embedded]);

  const exactFixtureId = useMemo(() => matchExactTroubleshootFixtureId(rawInput), [rawInput]);
  const currentPanel: ActiveWorkbenchPanel = effectiveMode === "full" ? activePanel : effectiveMode;

  const wasActiveRef = useRef<boolean>(isTroubleshootRouteActive);
  const prevLocationKeyRef = useRef<string | undefined>(locationKey);
  const prevSerializedQueryRef = useRef<string>(searchParams?.toString() ?? "");
  const lastSelfSyncedQueryRef = useRef<string | null>(null);
  const restoringFromUrlInCommitRef = useRef<boolean>(false);
  restoringFromUrlInCommitRef.current = false;

  useEffect(() => {
    const wasActive = wasActiveRef.current;
    const prevKey = prevLocationKeyRef.current;
    const prevSerialized = prevSerializedQueryRef.current;
    wasActiveRef.current = isTroubleshootRouteActive;
    prevLocationKeyRef.current = locationKey;
    const serialized = searchParams?.toString() ?? "";
    prevSerializedQueryRef.current = serialized;
    if (!isTroubleshootRouteActive || !searchParams) return;
    if (skipNextUrlRestoreRef.current) {
      skipNextUrlRestoreRef.current = false;
      return;
    }
    if (serialized === lastSelfSyncedQueryRef.current) {
      lastSelfSyncedQueryRef.current = null;
      return;
    }
    const hasExplicit = hasExplicitTroubleshootQueryParams(searchParams);
    if (!wasActive && !hasExplicit) return;
    if (wasActive && prevKey === locationKey && (serialized === prevSerialized || !hasExplicit)) return;
    restoringFromUrlInCommitRef.current = true;
    const parsed = parseTroubleshootQueryParams(searchParams);
    setActivePanel(parsed.panel ?? defaultPanel);
    const nextFixture = getTroubleshootFixture(parsed.fixtureId ?? initialPresetId);
    setRawInput(!embedded && !parsed.fixtureId && !initialPresetId ? "" : nextFixture.content);
    setScenarioId(getTimelineScenario(parsed.scenarioId ?? initialPresetId).id);
    setTimelineStep(parsed.step ?? 0);
    setGhostOverlay(parsed.ghost ?? false);
    setTimelineZoom(parsed.zoom ?? 1);
    setFocusedRank(parsed.rank ?? null);
    setFocusedLine(parsed.line ?? null);
    setShareNotice(null);
  }, [isTroubleshootRouteActive, searchParams, locationKey, defaultPanel, initialPresetId, embedded]);

  useEffect(() => {
    if (!isTroubleshootRouteActive || !searchParams || !onUpdateSearchParams) return;
    if (restoringFromUrlInCommitRef.current) return;

    const isAtDefault =
      activePanel === defaultPanel &&
      exactFixtureId === defaultFixture.id &&
      scenarioId === defaultScenario.id &&
      timelineStep === 0 &&
      !ghostOverlay &&
      timelineZoom === 1;

    if (isAtDefault && !hasExplicitTroubleshootQueryParams(searchParams)) return;

    const nextParams = isAtDefault
      ? buildTroubleshootQueryParams({}, searchParams)
      : activePanel === "timeline"
        ? buildTroubleshootQueryParams(
            {
              panel: "timeline",
              scenarioId,
              step: timelineStep,
              ...(ghostOverlay ? { ghost: true } : {}),
              ...(timelineZoom !== 1 ? { zoom: timelineZoom } : {}),
              ...(exactFixtureId && exactFixtureId !== defaultFixture.id
                ? { fixtureId: exactFixtureId }
                : {}),
            },
            searchParams,
          )
        : buildTroubleshootQueryParams(
            {
              panel: "logs",
              fixtureId: exactFixtureId,
              ...(scenarioId !== defaultScenario.id ? { scenarioId } : {}),
              ...(timelineStep > 0 ? { step: timelineStep } : {}),
              ...(ghostOverlay ? { ghost: true } : {}),
              ...(timelineZoom !== 1 ? { zoom: timelineZoom } : {}),
            },
            searchParams,
          );

    const nextStr = nextParams.toString();
    if (nextStr !== searchParams.toString()) {
      lastSelfSyncedQueryRef.current = nextStr;
      onUpdateSearchParams(nextParams, { replace: true });
    }
  }, [
    isTroubleshootRouteActive,
    searchParams,
    onUpdateSearchParams,
    activePanel,
    defaultPanel,
    exactFixtureId,
    defaultFixture.id,
    scenarioId,
    defaultScenario.id,
    timelineStep,
    ghostOverlay,
    timelineZoom,
  ]);

  // Persistent zero-SAB Web Worker off-thread analyzer in browser; exact 1x synchronous fallback in SSR/Vitest
  const workerSupported = isTroubleshootWorkerSupported();
  const syncAnalysis = useMemo(
    () => (workerSupported ? null : runGuardedTroubleshootAnalysisSync(rawInput, "sync")),
    [workerSupported, rawInput],
  );
  const [workerAnalysis, setWorkerAnalysis] = useState<TroubleshootAnalysisBundle | null>(() =>
    workerSupported ? runGuardedTroubleshootAnalysisSync(rawInput, "sync") : null,
  );
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const workerHasHydratedRef = useRef<boolean>(workerSupported);
  const workerLastInputRef = useRef<string>(rawInput);

  useEffect(() => {
    if (!workerSupported) return;
    if (workerHasHydratedRef.current && workerLastInputRef.current === rawInput) return;
    let cancelled = false;
    setIsAnalyzing(true);
    void troubleshootWorkerClient
      .analyze(rawInput)
      .then((res) => {
        if (cancelled || res === null) return;
        workerHasHydratedRef.current = true;
        workerLastInputRef.current = rawInput;
        setWorkerAnalysis(res.bundle);
        setIsAnalyzing(false);
      })
      .catch(() => {
        if (cancelled) return;
        const fallback = runGuardedTroubleshootAnalysisSync(rawInput, "sync");
        workerHasHydratedRef.current = true;
        workerLastInputRef.current = rawInput;
        setWorkerAnalysis(fallback);
        setIsAnalyzing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [workerSupported, rawInput]);

  const guardedAnalysis = workerSupported
    ? (workerAnalysis ?? runGuardedTroubleshootAnalysisSync(rawInput, "sync"))
    : (syncAnalysis as TroubleshootAnalysisBundle);

  const suggestedWarGame = useMemo(
    () => (!embedded ? matchSuggestedWarGameCase(guardedAnalysis.report, rawInput) : null),
    [embedded, guardedAnalysis.report, rawInput],
  );

  const hasDoctorCommand = attachedCommand.trim().length > 0 || sharedEnv.lastCommandText.trim().length > 0;

  const handleSelectFixture = (fixtureId: string) => {
    const picked = getTroubleshootFixture(fixtureId);
    setRawInput(picked.content);
    setAttachedCommand("");
    setHandoffSourceLabel(null);
    setShareNotice(null);
  };

  const handleClearLog = () => {
    setRawInput("");
    setAttachedCommand("");
    setHandoffSourceLabel(null);
    setShareNotice(null);
  };

  const handleRawInputChange = (next: string) => {
    setRawInput(next);
    setShareNotice(null);
  };

  const handleCopyShareLink = () => {
    const firstFinding = guardedAnalysis.report.findings[0];
    const codeMatch =
      firstFinding?.title.match(/\b(E[A-Z]\d{4}|HCCL_E_[A-Z_]+|ACL_ERROR_[A-Z_]+)\b/) ??
      rawInput.match(/\b(E[A-Z]\d{4})\b/);
    const primaryErrTag =
      codeMatch?.[1] ??
      firstFinding?.ruleId ??
      (guardedAnalysis.report.firstFaultVerdict.rank !== null
        ? `RANK${guardedAnalysis.report.firstFaultVerdict.rank}`
        : undefined);
    const activeRank = focusedRank ?? guardedAnalysis.report.firstFaultVerdict.rank ?? undefined;
    const activeLine =
      focusedLine ??
      guardedAnalysis.report.firstFaultVerdict.primaryEvidenceLines[0]?.lineNumber ??
      undefined;
    const baseToolsUrl =
      typeof window !== "undefined"
        ? `${window.location.origin}${window.location.pathname}#/tools`
        : "http://localhost/#/tools";
    const { url } = buildTroubleshootShareLink(
      currentPanel === "timeline"
        ? {
            panel: "timeline",
            ver: sharedEnv.version,
            soc: sharedEnv.hardwareFamily,
            ...(primaryErrTag ? { err: primaryErrTag } : {}),
            model: sharedEnv.modelPresetId,
            scenarioId,
            step: timelineStep,
            ...(ghostOverlay ? { ghost: true } : {}),
            ...(timelineZoom !== 1 ? { zoom: timelineZoom } : {}),
            ...(exactFixtureId ? { fixtureId: exactFixtureId } : {}),
          }
        : {
            panel: "logs",
            ver: sharedEnv.version,
            soc: sharedEnv.hardwareFamily,
            ...(primaryErrTag ? { err: primaryErrTag } : {}),
            model: sharedEnv.modelPresetId,
            ...(exactFixtureId ? { fixtureId: exactFixtureId } : {}),
            ...(scenarioId !== defaultScenario.id ? { scenarioId } : {}),
            ...(timelineStep > 0 ? { step: timelineStep } : {}),
            ...(activeRank !== undefined ? { rank: activeRank } : {}),
            ...(activeLine !== undefined ? { line: activeLine } : {}),
          },
      searchParams,
      baseToolsUrl,
    );
    const isCustomLogPanel = currentPanel === "logs" && !exactFixtureId && rawInput.trim().length > 0;
    void copyTextToClipboard(url).then((copied) => {
      if (copied) {
        setShareNotice(
          isCustomLogPanel ? "已复制双轨状态胶囊链接（为保护现场隐私，自定义粘贴日志不会写入 URL）。" : null,
        );
        setLinkCopied(true);
        setTimeout(() => setLinkCopied(false), 1800);
      } else {
        setLinkCopied(false);
        setShareNotice(`剪贴板不可用，请手动复制链接：${url}`);
      }
    });
  };

  const displayTitle =
    title ??
    (effectiveMode === "logs"
      ? "报错日志与 /metrics 定位"
      : effectiveMode === "timeline"
        ? "6 类典型阻塞时序演示"
        : "分析报错日志（在线排障）");

  const handleAskAssistant = (report: LogAnalysisReport, inputText: string, trigger: HTMLButtonElement) => {
    if (!assistant) return;
    const rawPrompt = buildTroubleshootAssistantPrompt(report, sharedEnv.version);
    const { sanitized, redactionCount } = sanitizeDiagnosticText(rawPrompt);
    const analysis = buildTroubleshootChatAnalysis(inputText);
    const rankTag =
      report.firstFaultVerdict.rank !== null ? `首错 Rank ${report.firstFaultVerdict.rank}` : "排障日志/指标";
    const suggestedQuestion =
      report.firstFaultVerdict.rank !== null
        ? `请结合排障工作台锁定的首错 Rank ${report.firstFaultVerdict.rank} 与脱敏证据，确认优先根因并给出最小对照实验。`
        : report.findings.length === 0 && report.unmatchedErrorLines.length > 0
          ? "当前日志未命中内置 20 条规则，请结合脱敏原始异常行定位最后成功阶段与下一步源码核查点。"
          : "请结合排障工作台的脱敏日志与 /metrics 证据，确认优先根因并给出下一步取证命令。";
    assistant.openChat({
      pendingAttachment: {
        title: `排障工作台脱敏快照（${rankTag}）`,
        summary: `命中 ${report.findings.length} 条规则 · ${CONFIDENCE_META[report.firstFaultVerdict.confidence].label} · 目标 ${sharedEnv.version}`,
        sanitizedBlock: sanitized,
        redactionCount,
        suggestedQuestion,
        ...(analysis ? { analysis } : {}),
      },
      submit: false,
      trigger,
    });
  };

  const handleHandoffToReconcile = (inputText: string, report: LogAnalysisReport) => {
    const sourceLabel =
      report.firstFaultVerdict.rank !== null
        ? `排障工作台 · 首错 Rank ${report.firstFaultVerdict.rank}`
        : "排障工作台日志";
    workbenchHandoffStore.sendToReconcile({
      logText: inputText,
      sourceLabel,
      cardId: sharedEnv.cardId,
      tpSize: inferReconcileTpSize(report),
      hasStartupLines: guardedAnalysis.hasStartupLines,
    });
    if (onNavigateToReconcile) {
      onNavigateToReconcile();
    } else if (typeof window !== "undefined") {
      window.location.hash = "#/tools?tab=calculator&panel=reconcile";
    }
  };

  const handleSendCommandToDoctor = () => {
    const cmd = (attachedCommand.trim() || sharedEnv.lastCommandText).trim();
    if (!cmd) return;
    sharedWorkbenchEnvStore.update({ lastCommandText: cmd, lastCommandSource: "查故障附带命令" });
    workbenchHandoffStore.sendToDoctor({
      commandText: cmd,
      hardwareFamily: sharedEnv.hardwareFamily,
      cardId: sharedEnv.cardId,
      version: sharedEnv.version,
      sourceLabel: handoffSourceLabel ? `查故障（${handoffSourceLabel}）` : "查故障附带启动命令",
    });
    if (onNavigateToDoctor) {
      onNavigateToDoctor();
    } else if (typeof window !== "undefined") {
      window.location.hash = "#/tools?tab=doctor";
    }
  };

  const handleOpenKnobLink = (link: ContextualKnobLink, sourceContext: string) => {
    workbenchHandoffStore.sendToKnobs({
      focusKnobIds: link.focusKnobIds,
      searchQuery: link.searchQuery,
      version: sharedEnv.version,
      hardwareFamily: sharedEnv.hardwareFamily,
      sourceLabel: `查故障 · ${sourceContext}`,
    });
    if (onNavigateToKnobs) {
      onNavigateToKnobs();
    } else if (typeof window !== "undefined") {
      window.location.hash = "#/tools?tab=knobs";
    }
  };

  const handleOpenSuggestedWarGame = (caseId: string) => {
    if (onNavigateToWarGame) {
      onNavigateToWarGame(caseId);
    } else if (typeof window !== "undefined") {
      window.location.hash = `#/tools?tab=wargame&case=${encodeURIComponent(caseId)}`;
    }
  };

  const embeddedFullWorkbenchHref =
    currentPanel === "timeline" ? "#/tools?tab=troubleshoot&panel=timeline" : "#/tools?tab=troubleshoot";

  return (
    <div
      className={`wt-root ${embedded ? "wt-root-embedded" : "wt-root-full"}`}
      data-testid="troubleshoot-workbench-view"
      data-mode={effectiveMode}
      data-panel={currentPanel}
    >
      {embedded ? (
        <>
          <header className="wiki-tool-head">
            <div className="wt-embedded-title-group">
              <strong className="wiki-tool-title">{displayTitle}</strong>
              <span className="wiki-tool-badge">
                {mode === "logs"
                  ? "日志定位"
                  : mode === "timeline"
                    ? "时序沙箱"
                    : mode === "full"
                      ? "完整排障"
                      : "故障排障台"}
              </span>
            </div>
            <a className="wt-open-workbench" href={embeddedFullWorkbenchHref}>
              打开完整排障工作台 →
            </a>
          </header>
          {summary && <p className="wiki-tool-summary">{summary}</p>}
        </>
      ) : (
        <header className="wt-ts-header">
          <div className="wt-ts-header-left">
            <h2 className="wt-title sr-only">{displayTitle}</h2>
            {effectiveMode === "full" && (
              <div className="wt-ts-hairline-tabs" role="tablist" aria-label="排障功能切换">
                <button
                  type="button"
                  role="tab"
                  aria-selected={currentPanel === "logs"}
                  className={`wt-ts-hairline-tab${currentPanel === "logs" ? " is-active" : ""}`}
                  data-testid="troubleshoot-tab-logs"
                  onClick={() => {
                    setActivePanel("logs");
                    setShareNotice(null);
                  }}
                >
                  <span className="wt-dot is-signal" aria-hidden="true" />
                  日志与 /metrics 定位
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={currentPanel === "timeline"}
                  className={`wt-ts-hairline-tab${currentPanel === "timeline" ? " is-active" : ""}`}
                  data-testid="troubleshoot-tab-timeline"
                  onClick={() => {
                    setActivePanel("timeline");
                    setShareNotice(null);
                  }}
                >
                  <span className="wt-dot is-token" aria-hidden="true" />6 类阻塞时序沙箱
                </button>
              </div>
            )}
            <span className="wt-plane-divider" aria-hidden="true" />
            <div className="wt-ts-version-strip">
              <span className="wt-baseline-pill" data-testid="troubleshoot-ruleset-version">
                排障规则库: v0.30.0
              </span>
              <span className="wt-ts-version-pill" data-testid="troubleshoot-handoff-version">
                当前方案 · {sharedEnv.version}
              </span>
            </div>
            {shareNotice && (
              <span className="wt-ts-share-notice" data-testid="troubleshoot-share-notice" role="status">
                {shareNotice}
              </span>
            )}
          </div>

          {effectiveMode === "full" && (
            <div className="wt-ts-mode-deck">
              <button
                type="button"
                className="wt-ts-micro-btn"
                data-testid="troubleshoot-copy-share-link"
                onClick={handleCopyShareLink}
              >
                {linkCopied ? "已复制当前视图链接" : "复制当前视图链接"}
              </button>
            </div>
          )}
        </header>
      )}

      {handoffSourceLabel && !embedded && (
        <div className="wt-handoff-banner" data-testid="troubleshoot-handoff-banner" role="status">
          <span>
            已从「<strong>{handoffSourceLabel}</strong>」载入现场日志，可直接在下方查看首错判定与日志原文。
          </span>
          <button type="button" className="wt-preset-btn" onClick={() => setHandoffSourceLabel(null)}>
            知道了
          </button>
        </div>
      )}

      {embedded && effectiveMode === "full" && (
        <div className="wt-toolbar-row">
          <div className="wt-segmented" role="tablist" aria-label="排障功能切换">
            <button
              type="button"
              role="tab"
              aria-selected={currentPanel === "logs"}
              className={`wt-seg-btn ${currentPanel === "logs" ? "is-active" : ""}`}
              data-testid="troubleshoot-tab-logs"
              onClick={() => {
                setActivePanel("logs");
                setShareNotice(null);
              }}
            >
              日志与 /metrics 定位
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={currentPanel === "timeline"}
              className={`wt-seg-btn ${currentPanel === "timeline" ? "is-active" : ""}`}
              data-testid="troubleshoot-tab-timeline"
              onClick={() => {
                setActivePanel("timeline");
                setShareNotice(null);
              }}
            >
              6 类阻塞时序沙箱
            </button>
          </div>
        </div>
      )}

      {currentPanel === "logs" ? (
        <RealLogAnalyzerPanel
          report={guardedAnalysis.report}
          canReconcile={guardedAnalysis.canReconcile}
          hasStartupLines={guardedAnalysis.hasStartupLines}
          metricsTruncated={guardedAnalysis.metricsTruncated}
          malformedMetrics={guardedAnalysis.malformedMetrics}
          analysisEngine={guardedAnalysis.engine}
          analysisElapsedMs={guardedAnalysis.elapsedMs}
          isAnalyzing={isAnalyzing}
          initialHighlightedLine={focusedLine}
          onFocusedLocationChange={(rank, lineNumber) => {
            setFocusedRank(rank);
            setFocusedLine(lineNumber);
          }}
          onLocateRank={onLocateRank}
          rankCount={rankCount}
          rankDevices={rankDevices}
          activeFixtureId={exactFixtureId ?? ""}
          rawInput={rawInput}
          attachedCommand={attachedCommand}
          onAttachedCommandChange={setAttachedCommand}
          hasDoctorCommand={hasDoctorCommand}
          onSendCommandToDoctor={handleSendCommandToDoctor}
          onOpenKnobLink={handleOpenKnobLink}
          suggestedWarGame={suggestedWarGame}
          onOpenSuggestedWarGame={handleOpenSuggestedWarGame}
          embedded={embedded}
          sharedVersion={sharedEnv.version}
          onSelectFixture={handleSelectFixture}
          onClear={handleClearLog}
          onRawInputChange={handleRawInputChange}
          onAskAssistant={handleAskAssistant}
          onHandoffToReconcile={handleHandoffToReconcile}
          hasAssistant={assistant !== null}
        />
      ) : (
        <SchematicTimelinePanel
          scenarioId={scenarioId}
          step={timelineStep}
          ghostOverlay={ghostOverlay}
          zoom={timelineZoom}
          onSelectScenario={setScenarioId}
          onStepChange={setTimelineStep}
          onGhostOverlayChange={setGhostOverlay}
          onZoomChange={setTimelineZoom}
        />
      )}
    </div>
  );
}

export function WikiTroubleshootWorkbenchBlock({ spec }: { spec: WikiToolSpec }) {
  const mode: TroubleshootMode = spec.mode === "logs" || spec.mode === "timeline" ? spec.mode : "full";
  const initialTab: ActiveWorkbenchPanel | undefined =
    spec.tab === "timeline" ? "timeline" : spec.tab === "logs" ? "logs" : undefined;

  return (
    <TroubleshootWorkbenchView
      mode={mode}
      title={spec.title}
      summary={spec.summary}
      initialPresetId={spec.preset}
      initialTab={initialTab}
      embedded
    />
  );
}
