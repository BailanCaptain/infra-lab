import { saveExperiment } from "../../../../sim/pareto/a3/workbenchExperiment";
import type { WorkbenchModelInput } from "../../../../sim/pareto/a3/workbenchTrace";
import type { VersionProvenance } from "../../../../sim/rules/versionNormalization";
import { type BuildExportContextInput, buildChartExportContext, listChartExporters } from "./chartRegistry";
import { resolveExportSweepDataset } from "./exportSweepData";
import { escapeXml } from "./monographTheme";
import {
  renderConfigDiffOrPoolTable,
  renderDiagnosticsAndSnapshotSection,
  renderExecutiveSummarySection,
  renderHbmAndSweepBreakdownSection,
} from "./offlineReportSections";
import { buildOfflineReportCss } from "./offlineReportStyles";

export interface OfflineHtmlReportInput extends BuildExportContextInput {
  readonly modelInput: WorkbenchModelInput;
  readonly jobs?: BuildExportContextInput["report"]["jobs"] | undefined;
  readonly versionProvenance?: VersionProvenance | null | undefined;
}

/**
 * Strip embedded `<?xml ...?>` declaration before inlining standalone SVGs inside HTML5.
 */
function stripXmlProlog(svg: string): string {
  return svg.replace(/^\s*<\?xml[^>]*\?>\s*/i, "");
}

const SAFE_HF_CONFIG_KEYS = new Set<string>([
  "model_type",
  "architectures",
  "hidden_size",
  "num_hidden_layers",
  "num_attention_heads",
  "num_key_value_heads",
  "head_dim",
  "intermediate_size",
  "moe_intermediate_size",
  "shared_expert_intermediate_size",
  "vocab_size",
  "max_position_embeddings",
  "num_experts",
  "num_routed_experts",
  "num_local_experts",
  "num_experts_per_tok",
  "n_routed_experts",
  "n_shared_experts",
  "first_k_dense_replace",
  "kv_lora_rank",
  "q_lora_rank",
  "qk_nope_head_dim",
  "qk_rope_head_dim",
  "v_head_dim",
  "index_head_dim",
  "index_n_heads",
  "index_topk",
  "sliding_window",
  "layer_types",
  "mlp_only_layers",
  "decoder_sparse_step",
  "num_nextn_predict_layers",
  "tie_word_embeddings",
  "rope_theta",
  "rms_norm_eps",
  "torch_dtype",
  "dtype",
  "loop_layers",
  "loop_cycles",
  "loop_prelude_layers",
  "loop_coda_layers",
  "loop_region_gate",
  "routed_expert_hidden_size",
  "moe_layer_freq",
  "kv_source_layer_ids",
  "index_source_layer_ids",
  "compress_ratios",
  "engram_layers",
  "engram_layer_ids",
  "engram_vocab_size",
  "engram_hidden_size",
  "engram_config",
  "use_engram",
  "engram",
  "mlp_layer_types",
  "hybrid_layer_pattern",
  "hybrid_override_pattern",
  "full_attention_interval",
  "linear_attn_config",
  "num_v_heads",
  "num_k_heads",
  "index_num_heads",
  "index_kpool",
  "num_selected_experts",
  "num_shared_experts",
  "dense_intermediate_size",
  "shared_intermediate_size",
  "dspark_config",
  "dspark",
  "draft_config",
  "dfly_target_index_layer",
  "dfly_target_kv_layers",
  "linear_conv_kernel_dim",
  "linear_key_head_dim",
  "linear_num_key_heads",
  "linear_num_value_heads",
  "linear_value_head_dim",
  "quantization_config",
  "text_config",
  "vision_config",
  "rope_scaling",
  "quant_method",
  "bits",
  "group_size",
  "fmt",
  "activation_scheme",
  "modules_to_not_convert",
  "factor",
  "type",
  "rope_type",
  "original_max_position_embeddings",
  "patch_size",
  "spatial_merge_size",
  "depth",
  "embed_dim",
  "num_heads",
]);

const SENSITIVE_STRING_RE =
  /(?:sk-[a-z0-9_-]{8,}|gh[pousr]_[a-z0-9]{12,}|bearer\s+\S+|https?:\/\/|\b(?:\d{1,3}\.){3}\d{1,3}\b|[A-Za-z]:\\|\/(?:home|Users|root|opt|var|mnt|data|models)\/)/i;
const SAFE_QUANT_VALUE_RE = /^[A-Za-z0-9_./:-]{1,32}$/;

function sanitizeAllowedConfigObject(raw: unknown, depth = 0): Record<string, unknown> | null {
  if (depth > 3 || !raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!SAFE_HF_CONFIG_KEYS.has(key)) continue;
    if (typeof val === "number" || typeof val === "boolean" || val === null) {
      out[key] = val;
    } else if (typeof val === "string") {
      if (!SENSITIVE_STRING_RE.test(val) && val.length <= 96) out[key] = val;
    } else if (Array.isArray(val)) {
      const cleanArr = val
        .slice(0, 256)
        .filter(
          (item) =>
            typeof item === "number" ||
            typeof item === "boolean" ||
            (typeof item === "string" && !SENSITIVE_STRING_RE.test(item) && item.length <= 64),
        );
      out[key] = cleanArr;
    } else if (typeof val === "object") {
      const nested = sanitizeAllowedConfigObject(val, depth + 1);
      if (nested && Object.keys(nested).length > 0) out[key] = nested;
    }
  }
  return out;
}

function sanitizeQuantDescriptionJson(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (SENSITIVE_STRING_RE.test(k) || k.length > 128) continue;
      if (typeof v === "string" && SAFE_QUANT_VALUE_RE.test(v) && !SENSITIVE_STRING_RE.test(v)) {
        out[k] = v;
      } else if (typeof v === "number" && Number.isFinite(v)) {
        out[k] = v;
      }
    }
    return Object.keys(out).length > 0 ? JSON.stringify(out) : undefined;
  } catch {
    return undefined;
  }
}

function sanitizeModelInputForOfflineSnapshot(modelInput: WorkbenchModelInput): WorkbenchModelInput {
  let cleanConfigJson: string | undefined;
  if (modelInput.configJson !== undefined) {
    try {
      const parsed: unknown =
        typeof modelInput.configJson === "string" ? JSON.parse(modelInput.configJson) : modelInput.configJson;
      const filtered = sanitizeAllowedConfigObject(parsed);
      if (filtered && Object.keys(filtered).length > 0) {
        cleanConfigJson = JSON.stringify(filtered);
      }
    } catch {
      cleanConfigJson = undefined;
    }
  }
  const cleanQuant = sanitizeQuantDescriptionJson(modelInput.quantDescriptionJson);
  const cleanDisplayName =
    modelInput.displayName && !SENSITIVE_STRING_RE.test(modelInput.displayName)
      ? modelInput.displayName
      : undefined;
  return {
    ...(modelInput.presetId ? { presetId: modelInput.presetId } : {}),
    ...(cleanDisplayName ? { displayName: cleanDisplayName } : {}),
    ...(modelInput.weightRevision ? { weightRevision: modelInput.weightRevision } : {}),
    ...(cleanConfigJson ? { configJson: cleanConfigJson } : {}),
    ...(cleanQuant ? { quantDescriptionJson: cleanQuant } : {}),
  };
}

function safeExperimentSnapshotJson(input: OfflineHtmlReportInput): string {
  const sanitizedModel = sanitizeModelInputForOfflineSnapshot(input.modelInput);
  try {
    return saveExperiment(
      input.report,
      sanitizedModel,
      input.load,
      input.jobs,
      input.versionProvenance ?? null,
    );
  } catch {
    const c = input.report.effectiveConfig;
    return JSON.stringify(
      {
        note: "已省略包含非白名单/不可安全序列化字段的自定义配置；保留已核验的结构摘要",
        model: input.report.model.displayName,
        topology: c.topology,
        version: c.version,
        cardId: c.cardId,
        weightPrecision: c.weightPrecision,
        kvCacheDtype: c.kvCacheDtype,
        tpSize: c.tpSize,
        dpSize: c.dpSize,
        ppSize: c.ppSize,
        maxModelLen: c.maxModelLen,
      },
      null,
      2,
    );
  }
}

/**
 * Build a 100% self-contained single-file offline HTML Engineering Review Report.
 * Zero external CDN links, fonts, stylesheets, or scripts. Prints cleanly via @media print.
 */
export function buildOfflineEngineeringReportHtml(input: OfflineHtmlReportInput): string {
  const initialTheme = input.theme ?? "porcelain";
  const ctx = buildChartExportContext({ ...input, theme: initialTheme, layout: "rfc-wide" });
  const dataset = resolveExportSweepDataset(input.report, input.load, {
    baselineReport: input.baselineReport ?? null,
    sweepData: input.sweepData ?? null,
    measurement: input.measurement ?? null,
  });

  // Render every registered chart exporter (HBM, Performance, plus any P1-2 Roofline/Pareto plugins)
  // in BOTH Porcelain and Basalt so the offline theme toggle switches crisp vector figures cleanly.
  const exporters = listChartExporters(ctx);
  const ctxDay = buildChartExportContext({ ...input, theme: "porcelain", layout: "rfc-wide" });
  const ctxNight = buildChartExportContext({ ...input, theme: "basalt", layout: "rfc-wide" });

  const figuresHtml = exporters
    .map((exporter) => {
      const svgDay = stripXmlProlog(exporter.serializeSvg(ctxDay));
      const svgNight = stripXmlProlog(exporter.serializeSvg(ctxNight));
      return [
        `<figure class="figure-card" data-chart-id="${escapeXml(exporter.id)}">`,
        `  <div class="svg-day">${svgDay}</div>`,
        `  <div class="svg-night">${svgNight}</div>`,
        `</figure>`,
      ].join("\n");
    })
    .join("\n");

  const prov = ctx.provenance;
  const provBadgeClass =
    prov.provenance === "measured"
      ? "is-measured"
      : prov.provenance === "simulated"
        ? "is-simulated"
        : "is-analytical";
  const provBadgeLabel =
    prov.provenance === "measured"
      ? "MEASURED · 真机实测"
      : prov.provenance === "simulated"
        ? "SIMULATED · 算子推演"
        : "ANALYTICAL · 物理分析";
  const readinessPill = input.report.canBoot
    ? `<span class="pill is-pass">可启动 · ${input.report.canSimulateLive ? "可运行推演" : "仅静态估算"}</span>`
    : `<span class="pill is-fail">部署受阻 · ${escapeXml(input.report.blockerHeadline ?? "请查看诊断")}</span>`;

  const sanitizedJson = safeExperimentSnapshotJson(input);
  const themeSwitchCss = `
html[data-theme="porcelain"] .svg-night { display: none; }
html[data-theme="basalt"] .svg-day { display: none; }
@media print {
  html[data-theme="basalt"] .svg-day { display: block !important; }
  html[data-theme="basalt"] .svg-night { display: none !important; }
}`;

  const inlineScript = `
(function () {
  var btn = document.getElementById("theme-toggle-btn");
  if (btn) {
    btn.addEventListener("click", function () {
      var root = document.documentElement;
      var next = root.getAttribute("data-theme") === "basalt" ? "porcelain" : "basalt";
      root.setAttribute("data-theme", next);
      btn.textContent = next === "basalt" ? "切换瓷白日间 (Porcelain)" : "切换玄武岩夜间 (Basalt)";
    });
  }
  var printBtn = document.getElementById("print-report-btn");
  if (printBtn) {
    printBtn.addEventListener("click", function () { window.print(); });
  }
})();`.trim();

  const title = `infra-lab 工程评审报告 · ${prov.modelName}`;
  return [
    `<!DOCTYPE html>`,
    `<html lang="zh-CN" data-theme="${initialTheme}">`,
    `<head>`,
    `  <meta charset="UTF-8" />`,
    `  <meta name="viewport" content="width=device-width, initial-scale=1.0" />`,
    `  <title>${escapeXml(title)}</title>`,
    `  <style>`,
    buildOfflineReportCss(),
    themeSwitchCss,
    `  </style>`,
    `</head>`,
    `<body>`,
    `  <main class="dossier">`,
    `    <article class="sheet">`,
    `      <header class="masthead">`,
    `        <div>`,
    `          <div class="eyebrow mono"><span class="eyebrow-dot"></span>INFRA-LAB · SILICON MONOGRAPH · ENGINEERING REVIEW REPORT</div>`,
    `          <h1>${escapeXml(prov.modelName)} · 昇腾推理部署工程评审报告</h1>`,
    `          <p class="masthead-sub">${escapeXml(`${prov.hardwareLabel} · ${prov.topologyLabel} · ${prov.versionLabel}`)}</p>`,
    `        </div>`,
    `        <div class="toolbar">`,
    `          <span class="pill ${provBadgeClass} mono">${provBadgeLabel}</span>`,
    `          ${readinessPill}`,
    `          <button type="button" id="theme-toggle-btn" class="action-btn no-print">${initialTheme === "basalt" ? "切换瓷白日间 (Porcelain)" : "切换玄武岩夜间 (Basalt)"}</button>`,
    `          <button type="button" id="print-report-btn" class="action-btn no-print">打印 / 导出 PDF</button>`,
    `        </div>`,
    `      </header>`,
    renderExecutiveSummarySection(input.report, input.load, dataset, prov),
    renderConfigDiffOrPoolTable(input.report, input.baselineReport),
    `      <section class="block">`,
    `        <div class="block-head"><h2>出版级矢量分析图表（共 ${exporters.length} 幅）</h2><span>100% 内联独立 SVG · 放大无损 · 支持打印</span></div>`,
    `        <div class="figure-stack">${figuresHtml}</div>`,
    `      </section>`,
    renderHbmAndSweepBreakdownSection(input.report, input.load, dataset, input.measurement),
    renderDiagnosticsAndSnapshotSection(input.report, sanitizedJson),
    `      <footer class="colophon mono">`,
    `        <span>${escapeXml(prov.provenanceDetail)} · ${escapeXml(prov.sourceRef)}</span>`,
    `        <span>生成时间 ${escapeXml(prov.timestampIso)} · 100% 单文件离线自包含</span>`,
    `      </footer>`,
    `    </article>`,
    `  </main>`,
    `  <script>${inlineScript}</script>`,
    `</body>`,
    `</html>`,
  ].join("\n");
}
