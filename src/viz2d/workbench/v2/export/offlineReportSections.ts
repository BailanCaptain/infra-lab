import { GIB } from "../../../../sim/modelspec/workbenchCapacity";
import type { Measurement } from "../../../../sim/pareto/a3/aisBenchReconcile";
import {
  defaultDie,
  deploymentSnapshot,
  type RuntimeLoad,
} from "../../../../sim/pareto/a3/workbenchSnapshots";
import type { WorkbenchDeploymentReport } from "../../../../sim/pareto/a3/workbenchTrace";
import { type ExportSweepDataset, revalidateMeasurementForExport } from "./exportSweepData";
import type { MonographProvenanceMeta } from "./monographPlateFrame";
import { escapeXml, formatNumber } from "./monographTheme";

const esc = escapeXml;
const gib = (bytes: number) => `${(bytes / GIB).toFixed(2)} GiB`;

export function renderExecutiveSummarySection(
  report: WorkbenchDeploymentReport,
  load: RuntimeLoad,
  dataset: ExportSweepDataset,
  provenance: MonographProvenanceMeta,
): string {
  const snap = deploymentSnapshot(report, load);
  const focusHost = snap.hosts.find((h) => h.role.role === "decode") ?? snap.hosts[0];
  const focusDie = focusHost ? defaultDie(focusHost) : null;
  const focusHbmGiB = focusDie ? focusDie.capacity.hbm / GIB : report.hardware.hbmGiB;
  const focusU = focusDie
    ? focusDie.capacity.budget / Math.max(1, focusDie.capacity.hbm)
    : report.effectiveConfig.gpuMemoryUtilization;
  const focusRoleLabel =
    focusHost?.role.role === "decode"
      ? "Decode Die"
      : focusHost?.role.role === "prefill"
        ? "Prefill Die"
        : "Die";
  const focusQ2 = focusHost?.role.plan.fourQuestions.q2Capacity ?? null;
  const focusBlocksPerLane = focusDie
    ? focusDie.capacity.availableBlocks
    : report.kvCapacity.usableBlocksPerDpLane;
  const focusFullCtxConcurrentSeqs = focusQ2
    ? Math.max(0, Math.floor(focusQ2.maxConcurrencyPoint))
    : report.kvCapacity.fullContextConcurrentSeqs;
  const activeSeries = dataset.comparison ?? dataset.primary;
  const availablePts = activeSeries.points.filter((pt) => pt.outputTokPerSec != null);
  const selectedPt = activeSeries.points.find((pt) => pt.x === dataset.selectedX);
  const curPt =
    selectedPt?.outputTokPerSec != null ? selectedPt : (availablePts[availablePts.length - 1] ?? selectedPt);
  const fallbackNote =
    selectedPt && selectedPt.outputTokPerSec == null && curPt && curPt.x !== selectedPt.x
      ? `（C=${selectedPt.x} 超容，显示最大可行 C=${curPt.x}）`
      : "";
  const openFallbackTag = dataset.isOpenLoopFallback ? ` · 开环 ${load.qps} QPS 示意` : "";
  const sloParts = [
    `TTFT ≤ ${load.slo.ttftMs ?? "—"}ms`,
    `TPOT ≤ ${load.slo.tpotMs ?? "—"}ms`,
    ...(load.slo.e2elMs != null ? [`E2EL ≤ ${load.slo.e2elMs}ms`] : []),
    ...(load.slo.maxItlMs != null ? [`MaxITL ≤ ${load.slo.maxItlMs}ms`] : []),
  ];
  const sloText = sloParts.join(" / ");

  const cards = [
    {
      k: "HARDWARE FLEET",
      v: `${report.hardware.totalNodes}N · ${report.hardware.totalPhysicalCards}C`,
      sub: `${provenance.hardwareLabel.split(" · ")[0]} · ${report.hardware.totalRanks} Ranks`,
    },
    {
      k: "TOPOLOGY & ENGINE",
      v:
        report.effectiveConfig.topology === "pd"
          ? `${report.effectiveConfig.prefillInstances}P + ${report.effectiveConfig.decodeInstances}D`
          : `${report.effectiveConfig.instanceCount}× Colocated`,
      sub: `${provenance.versionLabel} · ${provenance.precisionLabel}`,
    },
    {
      k: `WEIGHT / RUNTIME (${focusRoleLabel.toUpperCase()})`,
      v: focusDie
        ? `${(focusDie.capacity.weight / GIB).toFixed(1)} / ${(focusDie.capacity.runtime / GIB).toFixed(1)}G`
        : "—",
      sub: `HBM ${focusHbmGiB.toFixed(1)} GiB · u=${focusU.toFixed(2)}`,
    },
    {
      k: "KV CACHE HEADROOM",
      v: focusDie ? gib(focusDie.capacity.kv) : "—",
      sub: `${focusBlocksPerLane.toLocaleString("en-US")} 块/Lane · 满长 ${focusFullCtxConcurrentSeqs} 并发`,
    },
    {
      k: dataset.isOpenLoopFallback ? "THROUGHPUT (CLOSED REF)" : "THROUGHPUT @ LOAD",
      v: curPt?.outputTokPerSec != null ? `${formatNumber(curPt.outputTokPerSec, 1)} tok/s` : "受限 / 无解",
      sub: `${dataset.axisKind === "closed" ? "C" : "QPS"}=${curPt?.x ?? dataset.selectedX} · 单卡 ${formatNumber(curPt?.throughputPerCardTokPerSec, 1)} tok/s${fallbackNote}${openFallbackTag}`,
    },
    {
      k: "TTFT / TPOT READOUT",
      v:
        curPt?.ttftMs != null && curPt?.tpotMs != null
          ? `${formatNumber(curPt.ttftMs, 0)}ms / ${formatNumber(curPt.tpotMs, 1)}ms`
          : "—",
      sub: sloText,
    },
  ];

  return `<div class="kpi-grid">${cards
    .map(
      (c) =>
        `<div class="kpi-card"><div class="kpi-label mono">${esc(c.k)}</div><div class="kpi-value mono">${esc(c.v)}</div><div class="kpi-sub">${esc(c.sub)}</div></div>`,
    )
    .join("")}</div>`;
}

export function renderConfigDiffOrPoolTable(
  report: WorkbenchDeploymentReport,
  baselineReport?: WorkbenchDeploymentReport | null,
): string {
  const c = report.effectiveConfig;
  const fmtPlanPar = (plan: WorkbenchDeploymentReport["primaryPlan"]) => {
    const s = plan.inputSummary;
    const parts = [`TP${s.tpSize}`, `DP${s.dpSize}`, `PP${s.ppSize}`];
    if (s.pcpSize > 1) parts.push(`PCP${s.pcpSize}`);
    if (s.dcpSize > 1) parts.push(`DCP${s.dcpSize}`);
    if (s.enableEp && plan.isMoe) parts.push(`EP${s.epWorldSize}`);
    return parts.join(" · ");
  };
  if (baselineReport) {
    const a = baselineReport.effectiveConfig;
    const fmtRoleField = (
      r: WorkbenchDeploymentReport,
      pick: (plan: WorkbenchDeploymentReport["primaryPlan"], isDecode: boolean) => string,
    ) => {
      const pVal = pick(r.primaryPlan, false);
      if (r.effectiveConfig.topology !== "pd" || !r.decodePlan) return pVal;
      const dVal = pick(r.decodePlan, true);
      return pVal === dVal ? pVal : `P:${pVal} / D:${dVal}`;
    };
    const rows: [string, string, string][] = [
      [
        "部署拓扑",
        a.topology === "pd" ? `${a.prefillInstances}P + ${a.decodeInstances}D` : `${a.instanceCount}× 混部`,
        c.topology === "pd" ? `${c.prefillInstances}P + ${c.decodeInstances}D` : `${c.instanceCount}× 混部`,
      ],
      ["目标版本 (vllm-ascend)", a.version, c.version],
      [
        "硬件卡型",
        fmtRoleField(baselineReport, (pl) => pl.card.id),
        fmtRoleField(report, (pl) => pl.card.id),
      ],
      [
        "权重 / KV 精度",
        fmtRoleField(
          baselineReport,
          (pl) => `${pl.inputSummary.weightPrecision} / ${pl.inputSummary.kvCacheDtype}`,
        ),
        fmtRoleField(report, (pl) => `${pl.inputSummary.weightPrecision} / ${pl.inputSummary.kvCacheDtype}`),
      ],
      ["主/P 池并行 (TP·DP·PP·EP)", fmtPlanPar(baselineReport.primaryPlan), fmtPlanPar(report.primaryPlan)],
      [
        "D 池并行 (TP·DP·PP·EP)",
        a.topology === "pd" && baselineReport.decodePlan ? fmtPlanPar(baselineReport.decodePlan) : "—",
        c.topology === "pd" && report.decodePlan ? fmtPlanPar(report.decodePlan) : "—",
      ],
      [
        "最大上下文 max_model_len",
        fmtRoleField(baselineReport, (pl) => String(pl.inputSummary.maxModelLen)),
        fmtRoleField(report, (pl) => String(pl.inputSummary.maxModelLen)),
      ],
      [
        "单批预算 max_num_batched_tokens",
        fmtRoleField(baselineReport, (pl) => String(pl.inputSummary.maxNumBatchedTokens)),
        fmtRoleField(report, (pl) => String(pl.inputSummary.maxNumBatchedTokens)),
      ],
      [
        "最大并发槽 max_num_seqs (D 池)",
        `${a.maxNumSeqs} (${a.decodeMaxNumSeqs ?? a.maxNumSeqs})`,
        `${c.maxNumSeqs} (${c.decodeMaxNumSeqs ?? c.maxNumSeqs})`,
      ],
      [
        "显存利用率 gpu_memory_utilization",
        fmtRoleField(baselineReport, (pl) => pl.inputSummary.gpuMemoryUtilization.toFixed(2)),
        fmtRoleField(report, (pl) => pl.inputSummary.gpuMemoryUtilization.toFixed(2)),
      ],
      [
        "ACLGraph / 图捕获模式",
        fmtRoleField(baselineReport, (pl, isD) =>
          (isD ? a.decodeEnforceEager : a.enforceEager) ? "EAGER (NONE)" : pl.inputSummary.cudagraphMode,
        ),
        fmtRoleField(report, (pl, isD) =>
          (isD ? c.decodeEnforceEager : c.enforceEager) ? "EAGER (NONE)" : pl.inputSummary.cudagraphMode,
        ),
      ],
      [
        "PD 网关 / KV 连接器",
        a.topology === "pd"
          ? `${a.pdGatewayPolicy ?? "legacy"} · ${a.kvConnector ?? "MooncakeConnectorV1"}`
          : "—",
        c.topology === "pd"
          ? `${c.pdGatewayPolicy ?? "legacy"} · ${c.kvConnector ?? "MooncakeConnectorV1"}`
          : "—",
      ],
    ];
    return `<section class="block"><div class="block-head"><h2>方案 A vs B 配置对照表</h2><span>高亮行表示 A → B 变更项</span></div><table><thead><tr><th>配置维度</th><th>基准方案 A</th><th>候选方案 B</th><th>变更标记</th></tr></thead><tbody>${rows
      .map(([k, va, vb]) => {
        const diff = va !== vb;
        return `<tr class="${diff ? "is-diff" : ""}"><td>${esc(k)}</td><td class="mono">${esc(va)}</td><td class="mono diff-val">${esc(vb)}</td><td class="mono">${diff ? "CHANGED" : "—"}</td></tr>`;
      })
      .join("")}</tbody></table></section>`;
  }

  if (c.topology === "pd") {
    const pRole = report.roles.find((r) => r.role === "prefill");
    const dRole = report.roles.find((r) => r.role === "decode");
    const rows: [string, string, string][] = [
      [
        "实例数 × 每实例节点数",
        `${pRole?.instanceCount ?? c.prefillInstances} × ${pRole?.nodesPerInstance ?? 1} 节点`,
        `${dRole?.instanceCount ?? c.decodeInstances} × ${dRole?.nodesPerInstance ?? 1} 节点`,
      ],
      ["硬件卡型", pRole?.plan.card.name ?? c.cardId, dRole?.plan.card.name ?? c.decodeCardId ?? c.cardId],
      [
        "并行切分 (TP · DP · PP · EP)",
        pRole ? fmtPlanPar(pRole.plan) : fmtPlanPar(report.primaryPlan),
        dRole
          ? fmtPlanPar(dRole.plan)
          : report.decodePlan
            ? fmtPlanPar(report.decodePlan)
            : fmtPlanPar(report.primaryPlan),
      ],
      [
        "权重 / KV 精度",
        `${c.weightPrecision} / ${c.kvCacheDtype}`,
        `${c.decodeWeightPrecision ?? c.weightPrecision} / ${c.kvCacheDtype}`,
      ],
      ["最大序列长度 max_model_len", String(c.maxModelLen), String(c.decodeMaxModelLen ?? c.maxModelLen)],
      [
        "单批预算 / 最大序列槽",
        `${c.maxNumBatchedTokens} tok / ${c.maxNumSeqs} 槽`,
        `${c.decodeMaxNumBatchedTokens ?? c.maxNumBatchedTokens} tok / ${c.decodeMaxNumSeqs ?? c.maxNumSeqs} 槽`,
      ],
      [
        "显存利用率 u",
        c.gpuMemoryUtilization.toFixed(2),
        (c.decodeGpuMemoryUtilization ?? c.gpuMemoryUtilization).toFixed(2),
      ],
      [
        "ACLGraph 模式",
        c.enforceEager ? "NONE (Eager)" : c.cudagraphMode,
        c.decodeEnforceEager ? "NONE (Eager)" : (c.decodeCudagraphMode ?? c.cudagraphMode),
      ],
      [
        "跨池 KV 连接器 / 网关策略",
        `${c.kvConnector ?? "MooncakeConnectorV1"} (${c.payloadGiBps} GiB/s)`,
        `${c.pdGatewayPolicy ?? "motor-kv-aware"} (${c.pdGatewayApiReplicas ?? 1} API 副本)`,
      ],
    ];
    return `<section class="block"><div class="block-head"><h2>PD 非对称双池配置账本（${c.prefillInstances}P + ${c.decodeInstances}D）</h2><span>高亮行表示 P 池与 D 池存在非对称参数</span></div><table><thead><tr><th>配置维度</th><th>Prefill 池 (P)</th><th>Decode 池 (D)</th></tr></thead><tbody>${rows
      .map(
        ([k, vp, vd]) =>
          `<tr class="${vp !== vd ? "is-diff" : ""}"><td>${esc(k)}</td><td class="mono">${esc(vp)}</td><td class="mono diff-val">${esc(vd)}</td></tr>`,
      )
      .join("")}</tbody></table></section>`;
  }

  const rows: [string, string][] = [
    [
      "拓扑与规模",
      `${c.instanceCount}× 单机混部 · 共 ${report.hardware.totalNodes} 节点 / ${report.hardware.totalPhysicalCards} 物理卡`,
    ],
    ["目标版本 / 卡型", `${c.version} · ${report.hardware.cardName}`],
    ["并行切分", fmtPlanPar(report.primaryPlan)],
    ["权重与 KV 精度", `${c.weightPrecision} · KV=${c.kvCacheDtype} · NZ=${c.weightNzMode}`],
    [
      "上下文与批预算",
      `max_model_len=${c.maxModelLen} · max_num_batched_tokens=${c.maxNumBatchedTokens} · max_num_seqs=${c.maxNumSeqs}`,
    ],
    [
      "显存与图捕获",
      `gpu_memory_utilization=${c.gpuMemoryUtilization.toFixed(2)} · cudagraph=${c.enforceEager ? "NONE (Eager)" : c.cudagraphMode}`,
    ],
  ];
  return `<section class="block"><div class="block-head"><h2>单池混部配置规格表</h2><span>全部字段已与工作台有效配置对齐</span></div><table><thead><tr><th>参数项</th><th>生效配置值</th></tr></thead><tbody>${rows
    .map(([k, v]) => `<tr><td>${esc(k)}</td><td class="mono">${esc(v)}</td></tr>`)
    .join("")}</tbody></table></section>`;
}

export function renderHbmAndSweepBreakdownSection(
  report: WorkbenchDeploymentReport,
  load: RuntimeLoad,
  dataset: ExportSweepDataset,
  measurement?: Measurement | null,
): string {
  const snap = deploymentSnapshot(report, load);
  const poolHosts =
    report.effectiveConfig.topology === "pd"
      ? [
          snap.hosts.find((h) => h.role.role === "prefill"),
          snap.hosts.find((h) => h.role.role === "decode"),
        ].filter((h): h is NonNullable<typeof h> => Boolean(h))
      : snap.hosts.slice(0, 1);

  const hbmRows = poolHosts
    .map((h) => {
      const d = defaultDie(h);
      const cap = d.capacity;
      const roleLabel =
        h.role.role === "prefill" ? "Prefill 池" : h.role.role === "decode" ? "Decode 池" : "混部池";
      const status =
        cap.budgetGap > 0
          ? `<span class="pill is-fail">OOM +${gib(cap.budgetGap)}</span>`
          : `<span class="pill is-pass">健康</span>`;
      return `<tr><td>${esc(roleLabel)} (${esc(h.label)})</td><td class="num">${gib(cap.weight)}</td><td class="num">${gib(d.weights.routedExpertBytes)}</td><td class="num">${gib(cap.runtime)}</td><td class="num">${gib(cap.kv)}</td><td class="num">${cap.availableBlocks.toLocaleString("en-US")}</td><td class="num">${gib(cap.reserve)}</td><td>${status}</td></tr>`;
    })
    .join("");

  const activeSeries = dataset.comparison ?? dataset.primary;
  const sweepRows = activeSeries.points
    .map((pt) => {
      const badge =
        pt.outputTokPerSec === null
          ? `<span class="pill is-fail">容量超限</span>`
          : pt.sloMet === false
            ? `<span class="pill is-warn">超 SLO</span>`
            : pt.sloMet === true
              ? `<span class="pill is-pass">达标</span>`
              : `<span class="pill is-analytical">未全项校验</span>`;
      return `<tr><td class="num">${esc(String(pt.x))}</td><td class="num">${formatNumber(pt.outputTokPerSec, 1)}</td><td class="num">${formatNumber(pt.throughputPerCardTokPerSec, 1)}</td><td class="num">${formatNumber(pt.ttftMs, 1)}</td><td class="num">${formatNumber(pt.tpotMs, 2)}</td><td>${badge}</td></tr>`;
    })
    .join("");

  const measCheck = revalidateMeasurementForExport(measurement, report, load);
  const measuredHtml = measurement
    ? `<div class="advice-box" style="margin-top:14px"><strong>实测对账记录 (${esc(measurement.name)})：</strong>TTFT P95 = <span class="mono">${formatNumber(measurement.report.sampleRows.TTFT.cells.P95.value, 1)} ms</span> · TPOT P95 = <span class="mono">${formatNumber(measurement.report.sampleRows.TPOT.cells.P95.value, 2)} ms</span> · 输出吞吐 = <span class="mono">${formatNumber(measurement.report.totals.OutputTokenThroughput.scalar.value, 1)} tok/s</span>${measCheck.issues.length > 0 ? ` · 口径提示：${esc(measCheck.issues.join("；"))}` : " · 口径核验通过"}</div>`
    : "";

  return `<section class="block"><div class="block-head"><h2>HBM 显存与性能负载明细</h2><span>单位：GiB / tok/s / ms</span></div><table><thead><tr><th>角色池</th><th class="num">权重总计</th><th class="num">路由专家</th><th class="num">运行时</th><th class="num">可用 KV</th><th class="num">KV 块数</th><th class="num">预留空间</th><th>状态</th></tr></thead><tbody>${hbmRows}</tbody></table><div style="height:14px"></div><table><thead><tr><th class="num">${esc(dataset.axisKind === "closed" ? "并发 C" : "QPS")}</th><th class="num">集群输出 (tok/s)</th><th class="num">单卡吞吐 (tok/s/Card)</th><th class="num">TTFT (ms)</th><th class="num">TPOT (ms/tok)</th><th>SLO 判定</th></tr></thead><tbody>${sweepRows}</tbody></table>${measuredHtml}</section>`;
}

export function renderDiagnosticsAndSnapshotSection(
  report: WorkbenchDeploymentReport,
  sanitizedExperimentJson: string,
): string {
  const findingsHtml =
    report.findings.length === 0
      ? `<div class="finding is-info"><div class="finding-head"><span class="pill is-pass">CLEAN</span>未检出阻塞或高危配置诊断项</div><p>当前部署拓扑、显存预算与规则检查均未触发告警。</p></div>`
      : report.findings
          .map((f) => {
            const cls =
              f.severity === "error" ? "is-error" : f.severity === "warning" ? "is-warning" : "is-info";
            const badgeCls =
              f.severity === "error" ? "is-fail" : f.severity === "warning" ? "is-warn" : "is-analytical";
            return `<div class="finding ${cls}"><div class="finding-head"><span class="pill ${badgeCls}">${esc(f.severity.toUpperCase())}</span><span>${esc(f.title)}</span></div><p>${esc(f.message)}</p></div>`;
          })
          .join("");

  const supportRows: string[] = [];
  const pushSupport = (
    label: string,
    sup: NonNullable<WorkbenchDeploymentReport["ascendSupport"]>["primary"],
  ) => {
    if (!sup) return;
    const featureStr = sup.features.map((f) => `${f.key}:${f.state}`).join(" · ");
    supportRows.push(
      `<p style="margin:10px 0 0;font-size:12.5px;color:var(--ink-muted)"><strong>上游软硬件支持矩阵结论（${esc(label)} · Fact #4）：</strong><span class="mono">${esc(sup.hardware)} · ${esc(sup.version)} · state=${esc(sup.state)} · ${esc(sup.mode)}=${esc(sup.weightMark)}</span>${featureStr ? ` · <span class="mono">${esc(featureStr)}</span>` : ""} · <span class="mono">vllm-ascend@${esc(sup.env.commit.slice(0, 8))} / CANN ${esc(sup.env.cann)}</span></p>`,
    );
  };
  if (report.effectiveConfig.topology === "pd") {
    pushSupport("Prefill 池", report.ascendSupport?.primary ?? null);
    pushSupport("Decode 池", report.ascendSupport?.decode ?? null);
  } else {
    pushSupport("当前部署", report.ascendSupport?.primary ?? null);
  }
  const supportHtml = supportRows.join("");

  return `<section class="block"><div class="block-head"><h2>Doctor 诊断结论与可逆实验快照</h2><span>含脱敏实验配置 JSON，可在工作台直接导入还原</span></div><div class="findings-list">${findingsHtml}</div><div class="advice-box"><strong>推荐工程动作 · ${esc(report.recommendedAction.label)}：</strong>${esc(report.recommendedAction.rationale)}</div>${supportHtml}<details class="snapshot-box"><summary>展开脱敏实验快照 JSON（支持工作台一键导入复现 · 无路径/密钥/IP）</summary><pre class="mono">${esc(sanitizedExperimentJson)}</pre></details></section>`;
}
