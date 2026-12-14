import "../../design/tools.css";
import "./ConfigDoctorView.css";
import { type MouseEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { sourceUrl } from "../../content/wiki/index";
import { parseRepoRef } from "../../content/wiki/schema";
import { runPdConfigDoctorWithLinks, runSingleConfigDoctorWithLinks } from "../../content/wiki/toolDeeplinks";
import { parseVllmServeCommand } from "../../sim/doctor/cliParser";
import type {
  DoctorFinding,
  DoctorMode,
  DoctorScope,
  EffectiveRewriteRow,
  PdConfigDoctorReport,
  SingleConfigDoctorReport,
} from "../../sim/doctor/configDoctor";
import {
  FULL_SINGLE_DOCTOR_PRESETS,
  MINIMAL_DOCTOR_PRESETS,
  PD_DOCTOR_PRESETS,
  type PdDoctorPreset,
  type SingleDoctorPreset,
} from "../../sim/doctor/presets";
import {
  type CommandDiffLine,
  computeCommandDiff,
  planSafePdDoctorFix,
  planSafeSingleDoctorFix,
  type SafePdFixPlan,
  type SafeSingleFixPlan,
} from "../../sim/doctor/safeDoctorFix";
import {
  analyzePdUpgradeRadar,
  analyzeSingleUpgradeRadar,
  LEGACY_V023_MIGRATION_SAMPLE_CMD,
  type UpgradeImpactSeverity,
  type UpgradeRadarReport,
  type UpgradeTargetVersion,
  V030_TO_V034_MIGRATION_SAMPLE_CMD,
} from "../../sim/doctor/upgradeRadar";
import {
  type AscendCalcCardId,
  DEFAULT_GPU_MEMORY_UTILIZATION,
  DEFAULT_MAX_NUM_BATCHED_TOKENS,
  DEFAULT_MAX_NUM_SEQS,
  type WeightPrecision,
} from "../../sim/modelspec/deployCalculator";
import {
  EXTENDED_MODEL_PRESETS,
  resolveModelFromPreset,
  tryResolveModelFromHint,
} from "../../sim/modelspec/modelResolution";
import { evaluatePdDeployPlan, type PoolDeployInput } from "../../sim/modelspec/pdDeployCalculator";
import { type ImportedSingleScript, importDeployScripts } from "../../sim/modelspec/scriptImporter";
import {
  type AscendFamily,
  type AscendTargetVersion,
  type CouplingCheckInput,
  type EnvVarClassification,
  isAscendTargetVersion,
  type RuleJudgment,
  type RuleVersion,
} from "../../sim/rules";
import {
  buildHardwareDeployHrefFromCommand,
  buildHardwareDeployHrefV2,
  buildOverlayV2FromPdReport,
  type DeployOverlayModelKey,
  MAX_DEPLOY_OVERLAY_RANKS,
} from "../model/hardwareDeployOverlay";
import { useOptionalWikiAssistant } from "../wiki/assistant-context";
import { ToolDeepLinkById, ToolDeepLinkChip } from "./ToolDeepLinkChip";
import {
  familyToDefaultCardId,
  normalizeUniversalServeCommand,
  sharedWorkbenchEnvStore,
} from "./workbenchContext";
import {
  buildDoctorChatAnalysis,
  buildDoctorQueryParams,
  buildDoctorShareLink,
  cardIdToHardwareFamily,
  copyTextToClipboard,
  type DoctorModelHintKey,
  type DoctorModelTraitOverride,
  type DoctorQueryOverrides,
  hasExplicitDoctorQueryParams,
  type LegacyUpgradeFromVersion,
  matchExactDoctorPresetId,
  parseDoctorQueryParams,
  resolveDoctorModelTraits,
  sanitizeDiagnosticText,
  workbenchHandoffStore,
} from "./workbenchHandoff";

type DoctorTopology = "single" | "pd";
type ModelHintKey = DoctorModelHintKey;
type FindingFilter = "all" | RuleJudgment;

interface DoctorUndoSnapshot {
  readonly topology: DoctorTopology;
  readonly commandText: string;
  readonly prefillCommandText: string;
  readonly decodeCommandText: string;
  readonly label: string;
}

const MAX_DOCTOR_UNDO_STACK = 15;

interface PendingDoctor3dReturn {
  readonly seq: number;
  readonly topology: DoctorTopology;
  readonly commandText: string;
  readonly prefillCommandText: string;
  readonly decodeCommandText: string;
  readonly hardwareFamily: AscendFamily;
  readonly decodeHardwareFamily: AscendFamily;
  readonly version: AscendTargetVersion;
  readonly fromVersion?: LegacyUpgradeFromVersion | undefined;
  readonly crossNodeRoce: boolean;
  readonly modelHint: ModelHintKey;
  readonly modelHintFromHandoff: boolean;
  readonly handoffSourceLabel: string | null;
  readonly handoffCliModel: string | null;
  readonly handoffModelCtx: {
    modelId?: string | undefined;
    cardId?: import("../../sim/modelspec/deployCalculator").AscendCalcCardId | undefined;
    weightPrecision?: import("../../sim/modelspec/deployCalculator").WeightPrecision | undefined;
    traitOverride?: DoctorModelTraitOverride | undefined;
    cliModel: string | null;
  } | null;
}

const DOCTOR_3D_RETURN_STORAGE_KEY = "infra-lab:doctor-3d-return";
const LEGACY_DOCTOR_3D_RETURN_STORAGE_KEY = "infer-lab:doctor-3d-return";

let pendingDoctor3dReturnSeq = 0;
let pendingDoctor3dReturn: PendingDoctor3dReturn | null = null;

function savePendingDoctor3dReturn(record: PendingDoctor3dReturn): void {
  pendingDoctor3dReturn = record;
  try {
    if (typeof window !== "undefined" && window.sessionStorage) {
      // Keep private drafts in this tab's memory only. Reload recovery is
      // available for command snapshots that pass the same checks as sharing.
      const raw = JSON.stringify(record);
      if (
        [record.commandText, record.prefillCommandText, record.decodeCommandText, raw].some(
          (text) => sanitizeDiagnosticText(text).redactionCount > 0,
        )
      ) {
        window.sessionStorage.removeItem(DOCTOR_3D_RETURN_STORAGE_KEY);
        window.sessionStorage.removeItem(LEGACY_DOCTOR_3D_RETURN_STORAGE_KEY);
      } else window.sessionStorage.setItem(DOCTOR_3D_RETURN_STORAGE_KEY, raw);
    }
  } catch {
    // Ignore sessionStorage quota / privacy errors; in-memory fallback remains active
  }
}

function consumePendingDoctor3dReturn(): PendingDoctor3dReturn | null {
  if (pendingDoctor3dReturn) {
    const cur = pendingDoctor3dReturn;
    pendingDoctor3dReturn = null;
    try {
      if (typeof window !== "undefined" && window.sessionStorage) {
        window.sessionStorage.removeItem(DOCTOR_3D_RETURN_STORAGE_KEY);
        window.sessionStorage.removeItem(LEGACY_DOCTOR_3D_RETURN_STORAGE_KEY);
      }
    } catch {
      // ignore
    }
    return cur;
  }
  try {
    if (typeof window !== "undefined" && window.sessionStorage) {
      const raw =
        window.sessionStorage.getItem(DOCTOR_3D_RETURN_STORAGE_KEY) ??
        window.sessionStorage.getItem(LEGACY_DOCTOR_3D_RETURN_STORAGE_KEY);
      window.sessionStorage.removeItem(DOCTOR_3D_RETURN_STORAGE_KEY);
      window.sessionStorage.removeItem(LEGACY_DOCTOR_3D_RETURN_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as PendingDoctor3dReturn;
        if (parsed && typeof parsed === "object" && typeof parsed.commandText === "string") {
          return parsed;
        }
      }
    }
  } catch {
    // ignore
  }
  return null;
}

function clearPendingDoctor3dReturn(): void {
  pendingDoctor3dReturn = null;
  try {
    if (typeof window !== "undefined" && window.sessionStorage) {
      window.sessionStorage.removeItem(DOCTOR_3D_RETURN_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

export function extractNormalizedCliModel(commandText: string): string | null {
  const raw = parseVllmServeCommand(commandText).model?.trim();
  return raw ? raw.toLowerCase() : null;
}

export function toCouplingTraitOverride(
  traits: DoctorModelTraitOverride | undefined,
): Partial<CouplingCheckInput> | undefined {
  if (!traits) return undefined;
  const out: Partial<CouplingCheckInput> = {};
  if (traits.isMoe !== undefined) out.isMoe = traits.isMoe;
  if (traits.useMla !== undefined) out.useMla = traits.useMla;
  if (traits.sfaDcpReplicatedIndexer !== undefined) {
    out.sfaDcpReplicatedIndexer = traits.sfaDcpReplicatedIndexer;
  }
  if (traits.numExperts !== undefined) out.numExperts = traits.numExperts;
  if (traits.numExpertsPerTok !== undefined) out.numExpertsPerTok = traits.numExpertsPerTok;
  if (traits.numAttentionHeads !== undefined) out.numAttentionHeads = traits.numAttentionHeads;
  if (traits.numKvHeads !== undefined) out.numKvHeads = traits.numKvHeads;
  if (traits.headDim !== undefined) out.headDim = traits.headDim;
  if (traits.modelType !== undefined) out.modelType = traits.modelType;
  if (traits.hasKda !== undefined) out.hasKda = traits.hasKda;
  if (traits.linearNumHeads !== undefined) out.linearNumHeads = traits.linearNumHeads;
  return Object.keys(out).length > 0 ? out : undefined;
}

const HARDWARE_OPTIONS: ReadonlyArray<{ value: AscendFamily; label: string }> = [
  { value: "A2", label: "Atlas A2" },
  { value: "A3", label: "Atlas A3" },
  { value: "310P", label: "Atlas 300I DUO (310P)" },
  { value: "A5", label: "Ascend 950 (A5)" },
];

const VERSION_OPTIONS: ReadonlyArray<{ value: AscendTargetVersion; label: string }> = [
  { value: "v0.30.0", label: "v0.30.0 (c09d3e20)" },
  { value: "v0.32.0rc", label: "v0.32.0rc (8b228fa5)" },
  { value: "v0.34.0", label: "v0.34.0 (7f89bbb5)" },
  { value: "main", label: "main (9228f19e)" },
];

const UPGRADE_FROM_OPTIONS: ReadonlyArray<{ value: "" | LegacyUpgradeFromVersion; label: string }> = [
  { value: "", label: "升级核查: 关闭" },
  { value: "v0.30.0", label: "从 v0.30.0 升级" },
  { value: "v0.32.0rc", label: "从 v0.32.0rc 升级" },
  { value: "v0.26.0rc", label: "从 v0.26.0rc 升级" },
  { value: "v0.23.0", label: "从 v0.23.0 升级" },
];

const UPGRADE_SEVERITY_META: Readonly<
  Record<
    UpgradeImpactSeverity,
    { label: string; short: string; cardCls: string; borderColor: string; targetBg: string }
  >
> = {
  "breaking-error": {
    label: "启动即报错 breaking-error",
    short: "硬阻断",
    cardCls: "is-error",
    borderColor: "var(--color-danger)",
    targetBg: "color-mix(in srgb, var(--color-danger-soft) 72%, var(--color-surface-elevated))",
  },
  "silent-noop": {
    label: "静默零读取 silent-noop",
    short: "退役无效",
    cardCls: "is-silent-rewrite",
    borderColor: "var(--color-weight)",
    targetBg: "color-mix(in srgb, var(--color-weight-soft) 65%, var(--color-surface-elevated))",
  },
  "behavior-changed": {
    label: "语义/层级变更 behavior-changed",
    short: "优先级/层级变更",
    cardCls: "is-warn",
    borderColor: "var(--color-comm)",
    targetBg: "color-mix(in srgb, var(--color-comm-soft) 65%, var(--color-surface-elevated))",
  },
  "legacy-counterproductive": {
    label: "历史绕过反噬 legacy-counterproductive",
    short: "吞吐反噬",
    cardCls: "is-warn",
    borderColor: "var(--color-accent)",
    targetBg: "color-mix(in srgb, var(--color-accent-soft) 68%, var(--color-surface-elevated))",
  },
};

const MODEL_HINT_OPTIONS: ReadonlyArray<{ value: ModelHintKey; label: string }> = [
  { value: "auto", label: "自动识别" },
  { value: "qwen3-0.6b", label: "Qwen3-0.6B (Dense GQA)" },
  { value: "qwen3-8b", label: "Qwen3-8B (Dense GQA)" },
  { value: "qwen3-32b", label: "Qwen3-32B (Dense GQA)" },
  { value: "qwen3-30b-a3b", label: "Qwen3-30B-A3B (MoE)" },
  { value: "qwen3-235b-a22b", label: "Qwen3-235B-A22B (MoE)" },
  { value: "deepseek-v4-1-flash", label: "DeepSeek-V4.1-Flash (MLA+MoE+Engram)" },
  { value: "glm-5-3-flash", label: "GLM-5.3-Flash (KDA+MoE)" },
];

const JUDGMENT_SORT_ORDER: Readonly<Record<RuleJudgment, number>> = {
  error: 0,
  "silent-rewrite": 1,
  warn: 2,
  unknown: 3,
};

function sortFindingsBySeverity(findings: readonly DoctorFinding[]): DoctorFinding[] {
  return [...findings].sort((a, b) => JUDGMENT_SORT_ORDER[a.judgment] - JUDGMENT_SORT_ORDER[b.judgment]);
}

function isConcreteModelHintKey(val: string | undefined): val is Exclude<ModelHintKey, "auto"> {
  return (
    val === "qwen3-0.6b" ||
    val === "qwen3-8b" ||
    val === "qwen3-32b" ||
    val === "qwen3-30b-a3b" ||
    val === "qwen3-235b-a22b" ||
    val === "deepseek-v4-1-flash" ||
    val === "glm-5-3-flash"
  );
}

interface InlineDiffToken {
  readonly text: string;
  readonly changed: boolean;
}

function diffInlineCliTokens(
  delLine: string,
  addLine: string,
): { delTokens: InlineDiffToken[]; addTokens: InlineDiffToken[] } {
  const a = delLine.split(/(\s+)/);
  const b = addLine.split(/(\s+)/);
  if (a.length * b.length > 2400) {
    return {
      delTokens: [{ text: delLine, changed: true }],
      addTokens: [{ text: addLine, changed: true }],
    };
  }
  const m = a.length;
  const n = b.length;
  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i -= 1) {
    const row = dp[i]!;
    const nextRow = dp[i + 1]!;
    for (let j = n - 1; j >= 0; j -= 1) {
      row[j] = a[i] === b[j] ? (nextRow[j + 1] ?? 0) + 1 : Math.max(nextRow[j] ?? 0, row[j + 1] ?? 0);
    }
  }
  const delTokens: InlineDiffToken[] = [];
  const addTokens: InlineDiffToken[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      delTokens.push({ text: a[i]!, changed: false });
      addTokens.push({ text: b[j]!, changed: false });
      i += 1;
      j += 1;
    } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
      delTokens.push({ text: a[i]!, changed: a[i]!.trim().length > 0 });
      i += 1;
    } else {
      addTokens.push({ text: b[j]!, changed: b[j]!.trim().length > 0 });
      j += 1;
    }
  }
  while (i < m) {
    delTokens.push({ text: a[i]!, changed: a[i]!.trim().length > 0 });
    i += 1;
  }
  while (j < n) {
    addTokens.push({ text: b[j]!, changed: b[j]!.trim().length > 0 });
    j += 1;
  }
  return { delTokens, addTokens };
}

function CommandDiffPreview({
  lines,
  testId,
  copyText,
  copyTestId,
  copyLabel = "一键复制推荐处方",
}: {
  lines: readonly CommandDiffLine[];
  testId?: string | undefined;
  copyText?: string | undefined;
  copyTestId?: string | undefined;
  copyLabel?: string | undefined;
}) {
  const [copied, setCopied] = useState(false);
  if (lines.length === 0) return null;

  const pairedTokens = new Map<number, InlineDiffToken[]>();
  for (let idx = 0; idx < lines.length - 1; idx += 1) {
    const cur = lines[idx]!;
    const nxt = lines[idx + 1]!;
    if (cur.kind === "del" && nxt.kind === "add" && !pairedTokens.has(idx)) {
      const { delTokens, addTokens } = diffInlineCliTokens(cur.text, nxt.text);
      pairedTokens.set(idx, delTokens);
      pairedTokens.set(idx + 1, addTokens);
    }
  }

  const seenCounts = new Map<string, number>();
  const handleCopy = async () => {
    if (!copyText) return;
    const ok = await copyTextToClipboard(copyText);
    if (ok) {
      setCopied(true);
      if (typeof window !== "undefined") {
        window.setTimeout(() => setCopied(false), 1600);
      }
    }
  };

  return (
    <div className="wt-doc-rx-wrap">
      <div className="wt-doc-rx-bar">
        <div className="wt-doc-rx-legend">
          <span className="wt-doc-rx-pill is-del">− 原始冲突 / 静默失效</span>
          <span className="wt-doc-rx-arrow" aria-hidden="true">
            →
          </span>
          <span className="wt-doc-rx-pill is-add">+ 安全推荐处方</span>
        </div>
        {copyText && (
          <button
            type="button"
            className="wt-doc-compact-btn"
            data-testid={copyTestId ?? "doctor-copy-prescription"}
            onClick={() => void handleCopy()}
          >
            {copied ? "已复制推荐处方 ✓" : copyLabel}
          </button>
        )}
      </div>
      <pre className="wt-doc-rx-box" data-testid={testId}>
        {lines.map((line, idx) => {
          const prefix = line.kind === "del" ? "- " : line.kind === "add" ? "+ " : "  ";
          const tokens = pairedTokens.get(idx);
          const cls =
            line.kind === "del"
              ? `is-del${tokens ? "" : " is-whole"}`
              : line.kind === "add"
                ? "is-add"
                : "is-ctx";
          const baseKey = `${line.kind}:${line.text}`;
          const occ = seenCounts.get(baseKey) ?? 0;
          seenCounts.set(baseKey, occ + 1);
          const lineKey = `${baseKey}#${occ}`;
          const tokCounts = new Map<string, number>();
          return (
            <span key={lineKey} className={`wt-doc-rx-line ${cls}`}>
              {prefix}
              {tokens
                ? tokens.map((tok) => {
                    const tokBase = `${lineKey}:${tok.changed ? "1" : "0"}:${tok.text}`;
                    const tokOcc = tokCounts.get(tokBase) ?? 0;
                    tokCounts.set(tokBase, tokOcc + 1);
                    const tokKey = `${tokBase}#${tokOcc}`;
                    if (!tok.changed) {
                      return <span key={tokKey}>{tok.text}</span>;
                    }
                    return line.kind === "del" ? (
                      <del key={tokKey} className="wt-doc-rx-tok-del">
                        {tok.text}
                      </del>
                    ) : (
                      <ins key={tokKey} className="wt-doc-rx-tok-add">
                        {tok.text}
                      </ins>
                    );
                  })
                : line.text}
            </span>
          );
        })}
      </pre>
    </div>
  );
}

function SafeAutofixDiffCard({
  singlePlan,
  pdPlan,
  onApplySingle,
  onApplyPd,
}: {
  singlePlan: SafeSingleFixPlan | null;
  pdPlan: SafePdFixPlan | null;
  onApplySingle?: ((fixedCmd: string, count: number) => void) | undefined;
  onApplyPd?: ((fixedPrefill: string, fixedDecode: string, count: number) => void) | undefined;
}) {
  if (singlePlan?.hasChanges && onApplySingle) {
    return (
      <section className="wt-doc-diff-card" data-testid="doctor-safe-autofix-card">
        <div className="wt-doc-diff-head">
          <h3 className="wt-doc-diff-title">确定性安全修复预览 [C]（{singlePlan.changes.length} 项）</h3>
          <button
            type="button"
            className="wt-doc-compact-btn is-primary"
            data-testid="doctor-apply-safe-fix"
            onClick={() => onApplySingle(singlePlan.fixedCommand, singlePlan.changes.length)}
          >
            应用安全修复并重检
          </button>
        </div>
        <ul className="wt-doc-diff-changes">
          {singlePlan.changes.map((c) => (
            <li key={`${c.scope}-${c.id}`}>
              <strong>{c.title}</strong>：{c.detail}
            </li>
          ))}
        </ul>
        <CommandDiffPreview
          lines={singlePlan.diffLines}
          testId="doctor-safe-autofix-diff"
          copyText={singlePlan.fixedCommand}
          copyTestId="doctor-copy-safe-fix"
          copyLabel="一键复制安全处方"
        />
        <p className="wt-doc-diff-note">
          仅修改上述确定性 [C] 冲突项，保留健康参数、Docker 包装、&amp;&amp;
          链、注释及未知参数；套用后支持一键撤销。
        </p>
      </section>
    );
  }

  if (pdPlan?.hasChanges && onApplyPd) {
    return (
      <section className="wt-doc-diff-card" data-testid="doctor-safe-autofix-card">
        <div className="wt-doc-diff-head">
          <h3 className="wt-doc-diff-title">P/D 确定性安全修复预览 [C]（{pdPlan.changes.length} 项）</h3>
          <button
            type="button"
            className="wt-doc-compact-btn is-primary"
            data-testid="doctor-apply-safe-fix"
            onClick={() =>
              onApplyPd(pdPlan.prefill.fixedCommand, pdPlan.decode.fixedCommand, pdPlan.changes.length)
            }
          >
            应用 P/D 安全修复并重检
          </button>
        </div>
        <ul className="wt-doc-diff-changes">
          {pdPlan.changes.map((c) => (
            <li key={`${c.scope}-${c.id}`}>
              <span className="wt-badge-scope">{SCOPE_LABELS[c.scope]}</span> <strong>{c.title}</strong>：
              {c.detail}
            </li>
          ))}
        </ul>
        {pdPlan.prefill.hasChanges && (
          <>
            <div className="wt-doc-diff-scope-label">Prefill Diff</div>
            <CommandDiffPreview
              lines={pdPlan.prefill.diffLines}
              testId="doctor-safe-autofix-diff-prefill"
              copyText={pdPlan.prefill.fixedCommand}
              copyTestId="doctor-copy-safe-fix-prefill"
              copyLabel="复制 Prefill 处方"
            />
          </>
        )}
        {pdPlan.decode.hasChanges && (
          <>
            <div className="wt-doc-diff-scope-label">Decode Diff</div>
            <CommandDiffPreview
              lines={pdPlan.decode.diffLines}
              testId="doctor-safe-autofix-diff-decode"
              copyText={pdPlan.decode.fixedCommand}
              copyTestId="doctor-copy-safe-fix-decode"
              copyLabel="复制 Decode 处方"
            />
          </>
        )}
        <p className="wt-doc-diff-note">
          仅清理确定性 [C] 规则冲突（架构并行配比冲突需人工确认）；套用后支持一键撤销。
        </p>
      </section>
    );
  }

  return null;
}

const JUDGMENT_META: Readonly<Record<RuleJudgment, { label: string; short: string; cls: string }>> = {
  error: { label: "硬报错 error", short: "硬报错", cls: "is-error" },
  "silent-rewrite": { label: "静默改写 silent-rewrite", short: "静默改写", cls: "is-silent-rewrite" },
  warn: { label: "告警 warn", short: "告警", cls: "is-warn" },
  unknown: { label: "待核 unknown [I]", short: "待核 [I]", cls: "is-unknown" },
};

const SCOPE_LABELS: Readonly<Record<DoctorScope, string>> = {
  single: "单实例",
  prefill: "Prefill",
  decode: "Decode",
  "cross-instance": "跨实例 P↔D",
};

const ENV_META: Readonly<Record<EnvVarClassification["judgment"], { label: string; cls: string }>> = {
  "known-read": { label: "已知读取", cls: "is-known" },
  retired: { label: "已退役", cls: "is-retired" },
  "deprecated-fallback": { label: "弃用回退", cls: "is-deprecated" },
  unknown: { label: "待核 [I]", cls: "is-unknown" },
};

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

function FindingCard({ finding, showScope }: { finding: DoctorFinding; showScope: boolean }) {
  const jMeta = JUDGMENT_META[finding.judgment];
  return (
    <article
      className={`wt-finding-card ${jMeta.cls}`}
      data-testid={`doctor-finding-${finding.id}`}
      data-judgment={finding.judgment}
    >
      <div className="wt-finding-head">
        <span className={`wt-badge-judgment ${jMeta.cls}`}>{jMeta.label}</span>
        {showScope && <span className="wt-badge-scope">{SCOPE_LABELS[finding.scope]}</span>}
        <span className="wt-badge-evidence">证据 [{finding.evidenceLevel}]</span>
        <h4 className="wt-finding-title">{finding.title}</h4>
      </div>
      <p className="wt-finding-msg">{finding.message}</p>
      {finding.remediation && (
        <p className="wt-finding-remediation">
          <strong>建议修复：</strong>
          {finding.remediation}
        </p>
      )}
      {(finding.sources.length > 0 || finding.deepLinks.length > 0) && (
        <div className="wt-finding-footer">
          {finding.sources.length > 0 && (
            <div className="wt-source-links">
              {finding.sources.map((src) => (
                <SourceRefLink key={`${finding.id}-src-${src}`} rawRef={src} />
              ))}
            </div>
          )}
          {finding.deepLinks.length > 0 && (
            <div className="wt-deeplinks">
              {finding.deepLinks.map((link) => (
                <ToolDeepLinkChip key={`${finding.id}-link-${link.href}`} link={link} />
              ))}
            </div>
          )}
        </div>
      )}
    </article>
  );
}

function UpgradeRadarItemCard({
  item,
  fromVersion,
  fromCommit,
  toVersion,
  toCommit,
  showScope,
}: {
  item: UpgradeRadarReport["items"][number];
  fromVersion: LegacyUpgradeFromVersion;
  fromCommit: string;
  toVersion: UpgradeTargetVersion;
  toCommit: string;
  showScope: boolean;
}) {
  const meta = UPGRADE_SEVERITY_META[item.severity];
  return (
    <article
      className={`wt-finding-card ${meta.cardCls}`}
      data-testid={`doctor-upgrade-item-${item.id}`}
      data-severity={item.severity}
      style={{ borderLeftColor: meta.borderColor }}
    >
      <div className="wt-finding-head">
        <span className={`wt-badge-judgment ${meta.cardCls}`}>{meta.label}</span>
        {showScope && <span className="wt-badge-scope">{SCOPE_LABELS[item.scope]}</span>}
        <span className="wt-badge-evidence">证据 [{item.evidenceLevel}]</span>
        <code className="wt-code-inline">{item.subject}</code>
        <h4 className="wt-finding-title">{item.title}</h4>
      </div>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
          gap: 10,
        }}
      >
        <div
          style={{
            padding: "9px 11px",
            borderRadius: "var(--radius-field)",
            border: "1px solid var(--color-line)",
            background: "var(--color-canvas)",
            fontSize: 13.5,
            lineHeight: 1.58,
          }}
        >
          <div style={{ fontWeight: 700, color: "var(--color-ink-muted)", marginBottom: 3 }}>
            旧基线行为 · {fromVersion} ({fromCommit})
          </div>
          <div>{item.legacyBehavior}</div>
        </div>
        <div
          style={{
            padding: "9px 11px",
            borderRadius: "var(--radius-field)",
            border: `1px solid color-mix(in srgb, ${meta.borderColor} 38%, var(--color-line))`,
            background: meta.targetBg,
            fontSize: 13.5,
            lineHeight: 1.58,
          }}
        >
          <div style={{ fontWeight: 700, color: "var(--color-ink)", marginBottom: 3 }}>
            目标基线冲击 · {toVersion} ({toCommit})
          </div>
          <div>{item.targetBehavior}</div>
        </div>
      </div>
      <p className="wt-finding-remediation">
        <strong>迁移修复建议：</strong>
        {item.remediation}
      </p>
      <div className="wt-finding-footer">
        {item.sources.length > 0 && (
          <div className="wt-source-links">
            {item.sources.map((src) => (
              <SourceRefLink key={`${item.id}-src-${src}`} rawRef={src} />
            ))}
          </div>
        )}
        {item.wikiPageIds.length > 0 && (
          <div className="wt-deeplinks">
            {item.wikiPageIds.map((pid) => (
              <ToolDeepLinkById key={`${item.id}-wiki-${pid}`} pageId={pid} />
            ))}
          </div>
        )}
      </div>
    </article>
  );
}

type UpgradeSampleKind = "v030-to-v034" | "v023-to-v030";

function UpgradeRadarPanel({
  report,
  showScope,
  currentSingleCommand,
  currentPrefillCommand,
  currentDecodeCommand,
  onLoadSample,
  onApplyRecommendedSingle,
  onApplyRecommendedPd,
}: {
  report: UpgradeRadarReport;
  showScope: boolean;
  currentSingleCommand: string;
  currentPrefillCommand: string;
  currentDecodeCommand: string;
  onLoadSample: (kind: UpgradeSampleKind) => void;
  onApplyRecommendedSingle?: ((cmd: string) => void) | undefined;
  onApplyRecommendedPd?: ((prefillCmd: string, decodeCmd: string) => void) | undefined;
}) {
  const { counts, fromVersion, fromCommit, toVersion, toCommit } = report;
  const hasRecommended = Boolean(report.recommendedSingleCommand || report.recommendedPdCommands);
  const singleDiff = useMemo(
    () =>
      report.recommendedSingleCommand
        ? computeCommandDiff(currentSingleCommand, report.recommendedSingleCommand)
        : [],
    [currentSingleCommand, report.recommendedSingleCommand],
  );
  const prefillDiff = useMemo(
    () =>
      report.recommendedPdCommands
        ? computeCommandDiff(currentPrefillCommand, report.recommendedPdCommands.prefillCommand)
        : [],
    [currentPrefillCommand, report.recommendedPdCommands],
  );
  const decodeDiff = useMemo(
    () =>
      report.recommendedPdCommands
        ? computeCommandDiff(currentDecodeCommand, report.recommendedPdCommands.decodeCommand)
        : [],
    [currentDecodeCommand, report.recommendedPdCommands],
  );

  return (
    <section
      className="wt-section"
      data-testid="doctor-upgrade-radar"
      style={{
        padding: "12px 14px",
        borderRadius: "var(--radius-card)",
        border: "1px solid color-mix(in srgb, var(--color-weight) 45%, var(--color-line))",
        background: "color-mix(in srgb, var(--color-weight-soft) 38%, var(--color-surface))",
      }}
    >
      <div className="wt-section-head">
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <span className="wt-demo-badge">版本升级核查</span>
          <h3 className="wt-section-title">
            版本升级兼容核查：{fromVersion} ({fromCommit}) → {toVersion} ({toCommit})
          </h3>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          <button
            type="button"
            className="wt-doc-compact-btn"
            data-testid="doctor-upgrade-load-sample-v030"
            onClick={() => onLoadSample("v030-to-v034")}
          >
            v0.30→v0.34 示例
          </button>
          <button
            type="button"
            className="wt-doc-compact-btn"
            data-testid="doctor-upgrade-load-sample"
            onClick={() => onLoadSample("v023-to-v030")}
          >
            v0.23→v0.30 示例
          </button>
        </div>
      </div>

      <div className="wt-summary-left">
        <span className="wt-stat-pill is-error">启动即报错 {counts.breakingError}</span>
        <span className="wt-stat-pill is-rewrite">静默零读取 {counts.silentNoop}</span>
        <span className="wt-stat-pill is-warn">优先级/层级变更 {counts.behaviorChanged}</span>
        <span className="wt-stat-pill is-unknown">历史绕过反噬 {counts.legacyCounterproductive}</span>
      </div>

      {report.items.length === 0 ? (
        <div className="wt-empty-state" data-testid="doctor-upgrade-clean-state">
          <strong>当前命令未命中四类已知静态迁移冲突</strong>（未检出已删 JSON 键、已退役环境变量、FlashComm1
          优先级反转或 Eager 绕过开关）。
          <div style={{ marginTop: 6, fontSize: 13 }}>{report.honestBoundaryNote}</div>
        </div>
      ) : (
        <>
          <div className="wt-findings-list">
            {report.items.map((item) => (
              <UpgradeRadarItemCard
                key={`${item.scope}-${item.id}-${item.subject}`}
                item={item}
                fromVersion={fromVersion}
                fromCommit={fromCommit}
                toVersion={toVersion}
                toCommit={toCommit}
                showScope={showScope}
              />
            ))}
          </div>
          {hasRecommended && (
            <div
              className="wt-card"
              data-testid="doctor-upgrade-recommended-box"
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 8,
                borderColor: "color-mix(in srgb, var(--color-token) 45%, var(--color-line))",
              }}
            >
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                }}
              >
                <strong style={{ fontSize: 13.5, color: "var(--color-ink)" }}>
                  升级至 {toVersion} 改写 Diff 预览（已清理退役项与风险绕过）
                </strong>
                {report.recommendedSingleCommand && onApplyRecommendedSingle && (
                  <button
                    type="button"
                    className="wt-assistant-btn"
                    data-testid="doctor-upgrade-apply-recommended"
                    onClick={() => onApplyRecommendedSingle(report.recommendedSingleCommand!)}
                  >
                    套用改写并重检（可撤销）
                  </button>
                )}
                {report.recommendedPdCommands && onApplyRecommendedPd && (
                  <button
                    type="button"
                    className="wt-assistant-btn"
                    data-testid="doctor-upgrade-apply-recommended"
                    onClick={() =>
                      onApplyRecommendedPd(
                        report.recommendedPdCommands!.prefillCommand,
                        report.recommendedPdCommands!.decodeCommand,
                      )
                    }
                  >
                    套用 P/D 改写并重检（可撤销）
                  </button>
                )}
              </div>
              {report.recommendedSingleCommand && (
                <>
                  <CommandDiffPreview
                    lines={singleDiff}
                    testId="doctor-upgrade-diff-single"
                    copyText={report.recommendedSingleCommand}
                    copyTestId="doctor-upgrade-copy-single"
                    copyLabel="一键复制升级处方"
                  />
                  <details className="wt-doc-collapsible">
                    <summary className="wt-doc-collapsible-summary">
                      <span className="wt-doc-collapsible-summary-meta">展开查看完整目标命令草稿</span>
                    </summary>
                    <pre
                      data-testid="doctor-upgrade-recommended-cmd"
                      style={{
                        margin: "8px 0 0",
                        padding: "8px 10px",
                        borderRadius: "var(--radius-field)",
                        background: "var(--color-surface-sunken)",
                        fontFamily: "var(--font-mono)",
                        fontSize: 12.5,
                        whiteSpace: "pre-wrap",
                        overflowWrap: "anywhere",
                      }}
                    >
                      {report.recommendedSingleCommand}
                    </pre>
                  </details>
                </>
              )}
              {report.recommendedPdCommands && (
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {prefillDiff.length > 0 && (
                    <>
                      <div className="wt-doc-diff-scope-label">Prefill 升级 Diff</div>
                      <CommandDiffPreview
                        lines={prefillDiff}
                        testId="doctor-upgrade-diff-prefill"
                        copyText={report.recommendedPdCommands.prefillCommand}
                        copyTestId="doctor-upgrade-copy-prefill"
                        copyLabel="复制 Prefill 处方"
                      />
                    </>
                  )}
                  {decodeDiff.length > 0 && (
                    <>
                      <div className="wt-doc-diff-scope-label">Decode 升级 Diff</div>
                      <CommandDiffPreview
                        lines={decodeDiff}
                        testId="doctor-upgrade-diff-decode"
                        copyText={report.recommendedPdCommands.decodeCommand}
                        copyTestId="doctor-upgrade-copy-decode"
                        copyLabel="复制 Decode 处方"
                      />
                    </>
                  )}
                  <details className="wt-doc-collapsible">
                    <summary className="wt-doc-collapsible-summary">
                      <span className="wt-doc-collapsible-summary-meta">展开查看完整 P/D 目标命令草稿</span>
                    </summary>
                    <pre
                      data-testid="doctor-upgrade-recommended-prefill-cmd"
                      style={{
                        margin: "8px 0 0",
                        padding: "8px 10px",
                        borderRadius: "var(--radius-field)",
                        background: "var(--color-surface-sunken)",
                        fontFamily: "var(--font-mono)",
                        fontSize: 12.5,
                        whiteSpace: "pre-wrap",
                        overflowWrap: "anywhere",
                      }}
                    >
                      {`# Prefill\n${report.recommendedPdCommands.prefillCommand}\n\n# Decode\n${report.recommendedPdCommands.decodeCommand}`}
                    </pre>
                  </details>
                </div>
              )}
            </div>
          )}
          <p className="wt-insight-meta" data-testid="doctor-upgrade-boundary-note">
            <strong>核验边界：</strong>
            {report.honestBoundaryNote}
          </p>
        </>
      )}
    </section>
  );
}

interface ScopedRewriteRow {
  scopeLabel?: string | undefined;
  row: EffectiveRewriteRow;
}

function SilentRewritePrescriptionCard({ rows }: { rows: readonly ScopedRewriteRow[] }) {
  const [copied, setCopied] = useState(false);
  const silentRows = rows.filter((item) => item.row.kind === "silent-rewrite");
  if (silentRows.length === 0) return null;

  const summarySnippet = silentRows
    .map(
      ({ scopeLabel, row }) => `${scopeLabel ? `[${scopeLabel}] ` : ""}${row.param}: ${row.effectiveValue}`,
    )
    .join("\n");

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(summarySnippet);
    if (ok) {
      setCopied(true);
      if (typeof window !== "undefined") {
        window.setTimeout(() => setCopied(false), 1600);
      }
    }
  };

  return (
    <section className="wt-doc-rx-card" data-testid="doctor-prescription-diff">
      <div className="wt-doc-diff-head">
        <h3 className="wt-doc-diff-title">静默改写 / 失效参数行内处方对照（{silentRows.length} 项）</h3>
        <button
          type="button"
          className="wt-doc-compact-btn"
          data-testid="doctor-copy-rewrite-prescription"
          onClick={() => void handleCopy()}
        >
          {copied ? "已复制生效处方 ✓" : "一键复制生效处方"}
        </button>
      </div>
      <div className="wt-doc-rx-pairs">
        {silentRows.map(({ scopeLabel, row }) => (
          <div
            key={`${scopeLabel ?? "single"}-${row.param}-${row.ruleId ?? "sr"}-${row.effectiveValue}`}
            className="wt-doc-rx-pair"
          >
            {scopeLabel && <span className="wt-badge-scope">{scopeLabel}</span>}
            <code className="wt-code-inline">{row.param}</code>
            <del className="wt-doc-rx-tok-del">{row.userInput}</del>
            <span className="wt-doc-rx-arrow" aria-hidden="true">
              →
            </span>
            <ins className="wt-doc-rx-tok-add">{row.effectiveValue}</ins>
          </div>
        ))}
      </div>
    </section>
  );
}

function EffectiveRewritesTable({ rows }: { rows: readonly ScopedRewriteRow[] }) {
  const silentCount = rows.filter((item) => item.row.kind === "silent-rewrite").length;
  const [isOpen, setIsOpen] = useState<boolean>(silentCount > 0);
  const prevSilentCountRef = useRef<number>(silentCount);

  useEffect(() => {
    if (silentCount > 0 && prevSilentCountRef.current === 0) {
      setIsOpen(true);
    } else if (silentCount === 0 && prevSilentCountRef.current > 0) {
      setIsOpen(false);
    }
    prevSilentCountRef.current = silentCount;
  }, [silentCount]);

  if (rows.length === 0) return null;
  return (
    <details
      className="wt-section wt-doc-collapsible"
      data-testid="doctor-rewrites-section"
      open={isOpen}
      onToggle={(e) => {
        const next = e.currentTarget.open;
        setIsOpen((prev) => (prev === next ? prev : next));
      }}
    >
      <summary className="wt-doc-collapsible-summary">
        <span className="wt-doc-collapsible-title">会被自动补齐或悄悄改写的参数</span>
        <span className="wt-doc-collapsible-summary-meta">
          共 {rows.length} 项{silentCount > 0 ? ` · 含 ${silentCount} 项静默改写` : " · 仅源码默认补齐"}
        </span>
      </summary>
      <div className="wt-table-wrap wt-doc-collapsible-body">
        <table className="wt-table">
          <thead>
            <tr>
              <th>参数项</th>
              <th>命令输入 / 未传</th>
              <th>运行时实际生效值</th>
              <th>改写原因与源码锚点</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ scopeLabel, row }) => (
              <tr
                key={`${scopeLabel ?? "single"}-${row.param}-${row.ruleId ?? row.kind}-${row.effectiveValue}`}
              >
                <td>
                  {scopeLabel && <span className="wt-badge-scope">{scopeLabel}</span>}{" "}
                  <code className="wt-code-inline">{row.param}</code>
                  <span
                    className={`wt-rewrite-kind ${row.kind === "silent-rewrite" ? "is-silent" : "is-default"}`}
                  >
                    {row.kind === "silent-rewrite" ? "静默改写" : "源码默认"}
                  </span>
                </td>
                <td>{row.userInput}</td>
                <td>
                  <strong>{row.effectiveValue}</strong>
                </td>
                <td>
                  <div>{row.reason}</div>
                  {row.source && (
                    <div className="wt-source-links" style={{ marginTop: 6 }}>
                      <SourceRefLink rawRef={row.source} />
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function summarizeInstanceInsights(report: SingleConfigDoctorReport): string {
  const parts: string[] = [
    `batched_tokens=${report.batchTokensResolution.finalMaxNumBatchedTokens}`,
    `seqs=${report.batchTokensResolution.finalMaxNumSeqs}`,
  ];
  if (report.moeCommSelection) {
    parts.push(`MoE=${report.moeCommSelection.method ?? "未启用EP"}`);
  }
  if (report.hcclEstimate) {
    parts.push(`HCCL≈${report.hcclEstimate.totalMaterializedMiB}MiB`);
  }
  parts.push(`ENV ${report.envClassifications.length}项`);
  return parts.join(" · ");
}

function InstanceInsightsCards({
  report,
  scopeTitle,
}: {
  report: SingleConfigDoctorReport;
  scopeTitle?: string | undefined;
}) {
  const b = report.batchTokensResolution;
  const moe = report.moeCommSelection;
  const hccl = report.hcclEstimate;
  const envs = report.envClassifications;
  const prefix = scopeTitle ? `[${scopeTitle}] ` : "";

  return (
    <div
      className="wt-insights-grid"
      data-testid={scopeTitle ? `doctor-insights-${scopeTitle}` : "doctor-insights"}
    >
      <div className="wt-insight-card">
        <div className="wt-insight-title">
          <span>{prefix}批处理预算推导</span>
          <span className="wt-baseline-pill">max_num_seqs={b.finalMaxNumSeqs}</span>
        </div>
        <div className="wt-insight-value">max_num_batched_tokens = {b.finalMaxNumBatchedTokens}</div>
        <div className="wt-insight-steps">
          <span className="wt-insight-step">初值 {b.initialBatchedTokens}</span>
          <span className="wt-insight-step">DP-MoE {b.afterBatchedDpMoe}</span>
          <span className="wt-insight-step">吞吐 {b.afterThroughputMode}</span>
          <span className="wt-insight-step">Chunked {b.afterChunkedPrefillFloor}</span>
          <span className="wt-insight-step">限长 {b.afterModelLimitCap}</span>
          {b.spPcpRounded && b.spPcpDivisor !== null && (
            <span className="wt-insight-step">SP/PCP×{b.spPcpDivisor} 向上取整</span>
          )}
        </div>
        <p className="wt-insight-meta">
          {b.deviceMemoryFallbackTriggered
            ? "torch_npu 尚未初始化导致显存探测回落，走 2048 起始基线。"
            : "按显式配置或已初始化显存容量完成 6 分支推导。"}
        </p>
      </div>

      {moe && (
        <div className="wt-insight-card">
          <div className="wt-insight-title">
            <span>{prefix}MoE 通信策略</span>
            {moe.mc2TokensCapacity !== null && (
              <span className="wt-baseline-pill">MC2 上限 {moe.mc2TokensCapacity} tok</span>
            )}
          </div>
          <div className="wt-insight-value">{moe.method ?? "未启用 EP 通信"}</div>
          <p className="wt-insight-meta">{moe.reason}</p>
        </div>
      )}

      {hccl && (
        <div className="wt-insight-card">
          <div className="wt-insight-title">
            <span>{prefix}HCCL 通信域常驻显存</span>
            <span className="wt-baseline-pill">
              实体化 {hccl.uniqueMaterializedGroups.length} 组
              {hccl.deduplicatedGroupCount > 0 ? `（复用去重 ${hccl.deduplicatedGroupCount}）` : ""}
            </span>
          </div>
          <div className="wt-insight-value">≈ {hccl.totalMaterializedMiB} MiB</div>
          <p className="wt-insight-meta">
            DP 域单组 {hccl.dpBufferSizeMiB} MiB；
            {hccl.mc2GovernedByCannBuffsize
              ? "MC2 域由环境变量 HCCL_BUFFSIZE 接管。"
              : "常规通信域由内置 buffsize 管理，profile_run 已含预估缓冲。"}
          </p>
        </div>
      )}

      {envs.length > 0 && (
        <div className="wt-insight-card">
          <div className="wt-insight-title">
            <span>{prefix}环境变量源码核验</span>
            <span className="wt-baseline-pill">{envs.length} 项</span>
          </div>
          <div className="wt-env-pills">
            {envs.map((env) => {
              const meta = ENV_META[env.judgment];
              return (
                <span
                  key={`${scopeTitle ?? "single"}-env-${env.name}`}
                  className={`wt-env-pill ${meta.cls}`}
                  title={env.reason}
                >
                  <span>{env.name}</span>
                  <span>· {meta.label}</span>
                </span>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function buildAssistantPrompt(opts: {
  mode: DoctorMode;
  topology: DoctorTopology;
  hardwareFamily: AscendFamily;
  decodeHardwareFamily: AscendFamily;
  version: RuleVersion;
  commandText: string;
  prefillCommandText: string;
  decodeCommandText: string;
  findings: readonly DoctorFinding[];
}): string {
  const topFindings = opts.findings.slice(0, 6);
  const summaryLines =
    topFindings.length > 0
      ? topFindings.map(
          (f, idx) =>
            `${idx + 1}. [${JUDGMENT_META[f.judgment].short}${opts.topology === "pd" ? ` / ${SCOPE_LABELS[f.scope]}` : ""}] ${f.title}：${f.message}`,
        )
      : ["当前未检测到硬阻断或告警，请帮我复核是否有潜在性能调优空间。"];

  const cmdBlock =
    opts.topology === "pd"
      ? `Prefill (${opts.hardwareFamily}):\n\`\`\`bash\n${opts.prefillCommandText.trim()}\n\`\`\`\n\nDecode (${opts.decodeHardwareFamily}):\n\`\`\`bash\n${opts.decodeCommandText.trim()}\n\`\`\``
      : `单实例 (${opts.hardwareFamily}):\n\`\`\`bash\n${opts.commandText.trim()}\n\`\`\``;

  return [
    `请结合 vllm-ascend ${opts.version} 源码帮我深究以下 vllm serve 配置体检结果（模式: ${opts.mode}，拓扑: ${opts.topology === "pd" ? "P/D 分离双实例" : "单实例"}）：`,
    "",
    cmdBlock,
    "",
    "主要体检发现：",
    ...summaryLines,
    "",
    "请解释触发原因并给出最小可行的修改命令。",
  ].join("\n");
}

interface InitialDoctorState {
  topology: DoctorTopology;
  activePresetId: string;
  hardwareFamily: AscendFamily;
  decodeHardwareFamily: AscendFamily;
  version: AscendTargetVersion;
  commandText: string;
  prefillCommandText: string;
  decodeCommandText: string;
}

function resolveInitialState(effectiveMode: DoctorMode, initialPresetId?: string): InitialDoctorState {
  const fallbackMinimal = MINIMAL_DOCTOR_PRESETS[0]!;
  const fallbackFullSingle = FULL_SINGLE_DOCTOR_PRESETS[0]!;
  const fallbackPd = PD_DOCTOR_PRESETS[0]!;

  if (effectiveMode === "minimal") {
    const matched =
      (initialPresetId ? MINIMAL_DOCTOR_PRESETS.find((p) => p.id === initialPresetId) : undefined) ??
      fallbackMinimal;
    return {
      topology: "single",
      activePresetId: matched.id,
      hardwareFamily: matched.hardwareFamily,
      decodeHardwareFamily: matched.hardwareFamily,
      version: "v0.30.0",
      commandText: matched.command,
      prefillCommandText: fallbackPd.prefillCommand,
      decodeCommandText: fallbackPd.decodeCommand,
    };
  }

  const matchedPd = initialPresetId ? PD_DOCTOR_PRESETS.find((p) => p.id === initialPresetId) : undefined;
  if (matchedPd) {
    return {
      topology: "pd",
      activePresetId: matchedPd.id,
      hardwareFamily: matchedPd.hardwareFamily,
      decodeHardwareFamily: matchedPd.decodeHardwareFamily ?? matchedPd.hardwareFamily,
      version: isAscendTargetVersion(matchedPd.version) ? matchedPd.version : "v0.30.0",
      commandText: fallbackFullSingle.command,
      prefillCommandText: matchedPd.prefillCommand,
      decodeCommandText: matchedPd.decodeCommand,
    };
  }

  const matchedSingle =
    (initialPresetId
      ? (FULL_SINGLE_DOCTOR_PRESETS.find((p) => p.id === initialPresetId) ??
        MINIMAL_DOCTOR_PRESETS.find((p) => p.id === initialPresetId))
      : undefined) ?? fallbackFullSingle;

  return {
    topology: "single",
    activePresetId: matchedSingle.id,
    hardwareFamily: matchedSingle.hardwareFamily,
    decodeHardwareFamily: matchedSingle.hardwareFamily,
    version: isAscendTargetVersion(matchedSingle.version) ? matchedSingle.version : "v0.30.0",
    commandText: matchedSingle.command,
    prefillCommandText: fallbackPd.prefillCommand,
    decodeCommandText: fallbackPd.decodeCommand,
  };
}

interface ResolvedDoctorState extends InitialDoctorState {
  fromVersion: LegacyUpgradeFromVersion | undefined;
  modelHint: ModelHintKey;
  crossNodeRoce: boolean;
  isSharedCommandFromUrl: boolean;
}

function resolveDoctorViewState(
  effectiveMode: DoctorMode,
  initialPresetId?: string,
  query?: DoctorQueryOverrides,
): ResolvedDoctorState {
  const base = resolveInitialState(effectiveMode, query?.presetId ?? initialPresetId);
  if (effectiveMode !== "full" || !query) {
    return {
      ...base,
      fromVersion: undefined,
      modelHint: "auto",
      crossNodeRoce: false,
      isSharedCommandFromUrl: false,
    };
  }
  if (query.sharedPrefillCommand !== undefined && query.sharedDecodeCommand !== undefined) {
    const hw = query.hardwareFamily ?? "A3";
    return {
      ...base,
      topology: "pd",
      activePresetId: "",
      hardwareFamily: hw,
      decodeHardwareFamily: query.decodeHardwareFamily ?? hw,
      version: query.version ?? "v0.30.0",
      fromVersion: query.fromVersion,
      prefillCommandText: query.sharedPrefillCommand,
      decodeCommandText: query.sharedDecodeCommand,
      modelHint: query.modelHint ?? "auto",
      crossNodeRoce: query.crossNodeRoce ?? false,
      isSharedCommandFromUrl: true,
    };
  }
  if (query.sharedCommand !== undefined) {
    const hw = query.hardwareFamily ?? "A2";
    return {
      ...base,
      topology: "single",
      activePresetId: "",
      hardwareFamily: hw,
      decodeHardwareFamily: hw,
      version: query.version ?? "v0.30.0",
      fromVersion: query.fromVersion,
      commandText: query.sharedCommand,
      modelHint: query.modelHint ?? "auto",
      crossNodeRoce: query.crossNodeRoce ?? false,
      isSharedCommandFromUrl: true,
    };
  }
  const nextTopology = query.topology ?? base.topology;
  const fallbackPd = PD_DOCTOR_PRESETS[0]!;
  if (nextTopology === "pd" && !query.presetId) {
    const hw = query.hardwareFamily ?? fallbackPd.hardwareFamily;
    return {
      ...base,
      topology: "pd",
      activePresetId: fallbackPd.id,
      hardwareFamily: hw,
      decodeHardwareFamily: query.decodeHardwareFamily ?? fallbackPd.decodeHardwareFamily ?? hw,
      version: query.version ?? (isAscendTargetVersion(fallbackPd.version) ? fallbackPd.version : "v0.30.0"),
      fromVersion: query.fromVersion,
      prefillCommandText: fallbackPd.prefillCommand,
      decodeCommandText: fallbackPd.decodeCommand,
      modelHint: query.modelHint ?? "auto",
      crossNodeRoce: query.crossNodeRoce ?? false,
      isSharedCommandFromUrl: false,
    };
  }
  const hw = query.hardwareFamily ?? base.hardwareFamily;
  return {
    ...base,
    topology: nextTopology,
    hardwareFamily: hw,
    decodeHardwareFamily:
      query.decodeHardwareFamily ?? (nextTopology === "pd" ? base.decodeHardwareFamily : hw),
    version: query.version ?? base.version,
    fromVersion: query.fromVersion,
    modelHint: query.modelHint ?? "auto",
    crossNodeRoce: query.crossNodeRoce ?? false,
    isSharedCommandFromUrl: false,
  };
}

export interface ConfigDoctorViewProps {
  deployment?:
    | {
        commands: readonly string[];
        href: string;
        version: AscendTargetVersion;
        hardware: AscendFamily;
        secondary: AscendFamily | undefined;
      }
    | undefined;
  onOpenHardware?: ((href: string) => void) | undefined;
  mode?: "minimal" | "full" | undefined;
  title?: string | undefined;
  summary?: string | undefined;
  embedded?: boolean | undefined;
  initialPresetId?: string | undefined;
  isActive?: boolean | undefined;
  searchParams?: URLSearchParams | undefined;
  locationKey?: string | undefined;
  onUpdateSearchParams?: ((nextParams: URLSearchParams, opts?: { replace?: boolean }) => void) | undefined;
  onNavigateToKnobs?: (() => void) | undefined;
  onNavigateToCalculator?: (() => void) | undefined;
}

export function ConfigDoctorView({
  deployment,
  onOpenHardware,
  mode,
  title,
  summary,
  embedded = false,
  initialPresetId,
  isActive,
  searchParams,
  locationKey,
  onUpdateSearchParams,
  onNavigateToKnobs,
  onNavigateToCalculator,
}: ConfigDoctorViewProps) {
  const effectiveMode: DoctorMode = mode === "minimal" ? "minimal" : "full";
  const assistant = useOptionalWikiAssistant();
  const idPrefix = useId();
  const isDoctorRouteActive =
    effectiveMode === "full" &&
    !embedded &&
    (isActive !== undefined ? isActive : searchParams?.get("tab") === "doctor");

  const initialQuery = useMemo(
    () => (isDoctorRouteActive && searchParams ? parseDoctorQueryParams(searchParams) : undefined),
    [isDoctorRouteActive, searchParams],
  );
  const defaultState = useMemo(
    () => resolveInitialState(effectiveMode, initialPresetId),
    [effectiveMode, initialPresetId],
  );
  const initial = useMemo(
    () => resolveDoctorViewState(effectiveMode, initialPresetId, initialQuery),
    [effectiveMode, initialPresetId, initialQuery],
  );

  const [topology, setTopology] = useState<DoctorTopology>(initial.topology);
  const [activePresetId, setActivePresetId] = useState<string>(initial.activePresetId);
  const [hardwareFamily, setHardwareFamily] = useState<AscendFamily>(initial.hardwareFamily);
  const [decodeHardwareFamily, setDecodeHardwareFamily] = useState<AscendFamily>(
    initial.decodeHardwareFamily,
  );
  const [version, setVersion] = useState<AscendTargetVersion>(initial.version);
  const [fromVersion, setFromVersion] = useState<LegacyUpgradeFromVersion | undefined>(initial.fromVersion);
  const [crossNodeRoce, setCrossNodeRoce] = useState<boolean>(initial.crossNodeRoce);
  const [modelHint, setModelHint] = useState<ModelHintKey>(initial.modelHint);
  const [secondaryOptionsOpen, setSecondaryOptionsOpen] = useState<boolean>(() =>
    Boolean(initial.crossNodeRoce || initial.modelHint !== "auto"),
  );
  const secondarySummaryRef = useRef<HTMLElement | null>(null);
  const singleEditorRef = useRef<HTMLTextAreaElement | null>(null);
  const prefillEditorRef = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    if (effectiveMode !== "full") return;
    const summaryEl = secondarySummaryRef.current;
    if (!summaryEl) return;
    const handleSummaryClick = (event: Event) => {
      event.preventDefault();
      setSecondaryOptionsOpen((prev) => !prev);
    };
    summaryEl.addEventListener("click", handleSummaryClick);
    return () => summaryEl.removeEventListener("click", handleSummaryClick);
  }, [effectiveMode]);
  const [commandText, setCommandText] = useState<string>(initial.commandText);
  const [prefillCommandText, setPrefillCommandText] = useState<string>(initial.prefillCommandText);
  const [decodeCommandText, setDecodeCommandText] = useState<string>(initial.decodeCommandText);
  const [isSharedCommandFromUrl, setIsSharedCommandFromUrl] = useState<boolean>(
    initial.isSharedCommandFromUrl,
  );
  const [hasIncomingUrlShareParams, setHasIncomingUrlShareParams] = useState<boolean>(() =>
    Boolean(isDoctorRouteActive && hasExplicitDoctorQueryParams(searchParams)),
  );
  const [evidenceLegendOpen, setEvidenceLegendOpen] = useState<boolean>(false);
  const [undoStack, setUndoStack] = useState<readonly DoctorUndoSnapshot[]>([]);
  const latestUndo = undoStack.length > 0 ? (undoStack[undoStack.length - 1] ?? null) : null;
  const hasDoctorCommandInteractionRef = useRef<boolean>(false);
  const [linkCopied, setLinkCopied] = useState<boolean>(false);
  const [shareNotice, setShareNotice] = useState<{
    tone: "warn" | "redacted" | "ok";
    text: string;
  } | null>(null);
  const [findingFilter, setFindingFilter] = useState<FindingFilter>("all");
  const [handoffSourceLabel, setHandoffSourceLabel] = useState<string | null>(null);
  const [modelHintFromHandoff, setModelHintFromHandoff] = useState<boolean>(false);
  const handoffCliModelRef = useRef<string | null>(
    initialQuery?.sharedModelId || initialQuery?.sharedTraitOverride
      ? extractNormalizedCliModel(initial.commandText)
      : null,
  );
  const [handoffModelCtx, setHandoffModelCtx] = useState<{
    modelId?: string | undefined;
    cardId?: import("../../sim/modelspec/deployCalculator").AscendCalcCardId | undefined;
    weightPrecision?: import("../../sim/modelspec/deployCalculator").WeightPrecision | undefined;
    traitOverride?: DoctorModelTraitOverride | undefined;
    cliModel: string | null;
  } | null>(() =>
    initialQuery?.sharedModelId || initialQuery?.sharedTraitOverride
      ? {
          modelId: initialQuery.sharedModelId,
          traitOverride: initialQuery.sharedTraitOverride,
          cliModel: extractNormalizedCliModel(initial.commandText),
        }
      : null,
  );

  const wasActiveRef = useRef<boolean>(isDoctorRouteActive);
  const prevLocationKeyRef = useRef<string | undefined>(locationKey);
  const prevSerializedQueryRef = useRef<string>(searchParams?.toString() ?? "");
  const lastSelfSyncedQueryRef = useRef<string | null>(null);
  const skipNextUrlRestoreRef = useRef<boolean>(false);
  const lastConsumedHandoffSeqRef = useRef<number>(0);
  const strictModePendingHandoffRef = useRef<ReturnType<typeof workbenchHandoffStore.consumeDoctor>>(null);
  const strictModePending3dReturnRef = useRef<PendingDoctor3dReturn | null>(null);
  const mount3dGateRef = useRef<{
    isDoctorRouteActive: boolean;
    hasExplicitQuery: boolean;
  }>({
    isDoctorRouteActive,
    hasExplicitQuery: hasExplicitDoctorQueryParams(searchParams),
  });
  const handoffApplyingInCommitRef = useRef<boolean>(false);
  const restoringFromUrlInCommitRef = useRef<boolean>(false);
  handoffApplyingInCommitRef.current = false;
  restoringFromUrlInCommitRef.current = false;

  useEffect(() => {
    if (embedded) return;
    const { isDoctorRouteActive: activeOnMount, hasExplicitQuery } = mount3dGateRef.current;
    if (!activeOnMount || hasExplicitQuery) {
      clearPendingDoctor3dReturn();
      strictModePending3dReturnRef.current = null;
      return;
    }
    const fresh3d = consumePendingDoctor3dReturn();
    const ret3d = fresh3d ?? strictModePending3dReturnRef.current;
    if (!ret3d) return;
    if (fresh3d) {
      strictModePending3dReturnRef.current = fresh3d;
    }
    handoffApplyingInCommitRef.current = true;
    skipNextUrlRestoreRef.current = true;
    handoffCliModelRef.current = ret3d.handoffCliModel;
    setTopology(ret3d.topology);
    setHardwareFamily(ret3d.hardwareFamily);
    setDecodeHardwareFamily(ret3d.decodeHardwareFamily);
    setVersion(ret3d.version);
    setFromVersion(ret3d.fromVersion);
    setCrossNodeRoce(ret3d.crossNodeRoce);
    setModelHint(ret3d.modelHint);
    setModelHintFromHandoff(ret3d.modelHintFromHandoff);
    setHandoffSourceLabel(ret3d.handoffSourceLabel);
    setHandoffModelCtx(ret3d.handoffModelCtx);
    if (ret3d.crossNodeRoce || ret3d.modelHint !== "auto") {
      setSecondaryOptionsOpen(true);
    }
    setCommandText(ret3d.commandText);
    setPrefillCommandText(ret3d.prefillCommandText);
    setDecodeCommandText(ret3d.decodeCommandText);
    setHasIncomingUrlShareParams(true);
    const matched = matchExactDoctorPresetId({
      topology: ret3d.topology,
      commandText: ret3d.commandText,
      prefillCommandText: ret3d.prefillCommandText,
      decodeCommandText: ret3d.decodeCommandText,
    });
    setActivePresetId(matched ?? "");
  }, [embedded]);

  useEffect(() => {
    if (embedded) return;
    const applyPending = (fromStrictRemount = false) => {
      const fresh = workbenchHandoffStore.consumeDoctor(lastConsumedHandoffSeqRef.current);
      const payload = fresh ?? (fromStrictRemount ? strictModePendingHandoffRef.current : null);
      if (!payload) return;
      if (fresh) {
        lastConsumedHandoffSeqRef.current = fresh.seq;
        strictModePendingHandoffRef.current = fresh;
      }
      handoffApplyingInCommitRef.current = true;
      skipNextUrlRestoreRef.current = true;
      const cliModel = extractNormalizedCliModel(payload.commandText);
      handoffCliModelRef.current = cliModel;
      const nextTopology: DoctorTopology = payload.topology === "pd" ? "pd" : "single";
      setTopology(nextTopology);
      setActivePresetId("");
      setHardwareFamily(payload.hardwareFamily);
      if (nextTopology === "pd") {
        setDecodeHardwareFamily(payload.decodeHardwareFamily ?? payload.hardwareFamily);
        setPrefillCommandText(payload.commandText);
        setDecodeCommandText(payload.decodeCommandText ?? "");
      } else {
        hasDoctorCommandInteractionRef.current = true;
        setCommandText(payload.commandText);
      }
      setVersion(payload.version);
      setFromVersion(undefined);
      setIsSharedCommandFromUrl(false);
      setHasIncomingUrlShareParams(false);
      setUndoStack([]);
      setShareNotice(null);
      setFindingFilter("all");
      setHandoffSourceLabel(payload.sourceLabel);
      const nextHint: ModelHintKey = isConcreteModelHintKey(payload.modelId) ? payload.modelId : "auto";
      setModelHint(nextHint);
      setModelHintFromHandoff(nextHint !== "auto");
      if (nextHint !== "auto") setSecondaryOptionsOpen(true);
      setHandoffModelCtx(
        payload.modelId || payload.modelTraitOverride || payload.cardId || payload.weightPrecision
          ? {
              modelId: payload.modelId,
              cardId: payload.cardId,
              weightPrecision: payload.weightPrecision,
              traitOverride: payload.modelTraitOverride,
              cliModel,
            }
          : null,
      );
    };
    applyPending(true);
    const unsub = workbenchHandoffStore.subscribe(() => applyPending(false));
    return () => {
      unsub();
    };
  }, [embedded]);

  const lastSharedEnvSeqRef = useRef<number>(0);
  const prevDoctorEnvRef = useRef<{
    hardwareFamily: AscendFamily;
    version: AscendTargetVersion;
  }>({
    hardwareFamily,
    version: isAscendTargetVersion(version) ? version : "v0.30.0",
  });

  useEffect(() => {
    if (embedded) return;
    const applyEnvPatch = (isInitialMount: boolean) => {
      const latest = sharedWorkbenchEnvStore.getLastUserPatch();
      if (latest.seq <= lastSharedEnvSeqRef.current) return;
      lastSharedEnvSeqRef.current = latest.seq;
      if (!isInitialMount && latest.source === "doctor") return;
      if (isInitialMount && searchParams && hasExplicitDoctorQueryParams(searchParams)) return;
      const env = sharedWorkbenchEnvStore.getState();
      const applyHw = isInitialMount
        ? latest.touchedKeys.has("hardwareFamily") || latest.touchedKeys.has("cardId")
        : Boolean(latest.patch.hardwareFamily || latest.patch.cardId);
      const applyVer = isInitialMount ? latest.touchedKeys.has("version") : Boolean(latest.patch.version);
      const applyModel =
        !isInitialMount &&
        Boolean(latest.patch.modelPresetId) &&
        isConcreteModelHintKey(latest.patch.modelPresetId);
      if (!applyHw && !applyVer && !applyModel) return;
      prevDoctorEnvRef.current = {
        ...prevDoctorEnvRef.current,
        ...(applyHw ? { hardwareFamily: env.hardwareFamily } : {}),
        ...(applyVer ? { version: env.version } : {}),
      };
      if (applyHw) setHardwareFamily(env.hardwareFamily);
      if (applyVer) setVersion(env.version);
      if (applyModel && isConcreteModelHintKey(env.modelPresetId)) {
        setModelHint(env.modelPresetId);
        setModelHintFromHandoff(false);
        setHandoffModelCtx(null);
      }
    };
    applyEnvPatch(true);
    return sharedWorkbenchEnvStore.subscribe(() => applyEnvPatch(false));
  }, [embedded, searchParams]);

  useEffect(() => {
    if (embedded || !isDoctorRouteActive) return;
    const curVer: AscendTargetVersion = isAscendTargetVersion(version) ? version : "v0.30.0";
    const prev = prevDoctorEnvRef.current;
    const envChanged = prev.hardwareFamily !== hardwareFamily || prev.version !== curVer;
    if (envChanged) {
      prevDoctorEnvRef.current = { hardwareFamily, version: curVer };
      sharedWorkbenchEnvStore.applyUserEnvChange(
        {
          ...(prev.hardwareFamily !== hardwareFamily ? { hardwareFamily } : {}),
          ...(prev.version !== curVer ? { version: curVer } : {}),
        },
        "doctor",
      );
    }
    if (hasDoctorCommandInteractionRef.current && topology === "single") {
      const normalizedForStore = normalizeUniversalServeCommand(commandText);
      if (normalizedForStore.trim()) {
        sharedWorkbenchEnvStore.update({
          lastCommandText: normalizedForStore,
          lastCommandSource: "检查命令",
        });
      }
    }
  }, [embedded, isDoctorRouteActive, topology, commandText, hardwareFamily, version]);

  // URL -> State restoration on deep link / Back / Forward (strictly gated by isDoctorRouteActive)
  useEffect(() => {
    const wasActive = wasActiveRef.current;
    wasActiveRef.current = isDoctorRouteActive;
    const isNewLocation = prevLocationKeyRef.current !== locationKey;
    prevLocationKeyRef.current = locationKey;
    const serialized = searchParams?.toString() ?? "";
    const prevSerialized = prevSerializedQueryRef.current;
    prevSerializedQueryRef.current = serialized;
    if (!isDoctorRouteActive || !searchParams) return;
    if (skipNextUrlRestoreRef.current) {
      skipNextUrlRestoreRef.current = false;
      return;
    }
    if (serialized === lastSelfSyncedQueryRef.current) {
      lastSelfSyncedQueryRef.current = null;
      return;
    }
    const hasExplicit = hasExplicitDoctorQueryParams(searchParams);
    if (!wasActive && !hasExplicit) {
      // Keep-alive tab reactivation via plain ?tab=doctor preserves in-memory draft
      return;
    }
    if (wasActive && !isNewLocation && (serialized === "" || serialized === prevSerialized)) return;
    restoringFromUrlInCommitRef.current = true;
    const parsed = parseDoctorQueryParams(searchParams);
    const next = resolveDoctorViewState(effectiveMode, initialPresetId, parsed);
    const restoredCliModel =
      parsed.sharedModelId || parsed.sharedTraitOverride ? extractNormalizedCliModel(next.commandText) : null;
    handoffCliModelRef.current = restoredCliModel;
    setHandoffModelCtx(
      parsed.sharedModelId || parsed.sharedTraitOverride
        ? {
            modelId: parsed.sharedModelId,
            traitOverride: parsed.sharedTraitOverride,
            cliModel: restoredCliModel,
          }
        : null,
    );
    setHandoffSourceLabel(null);
    setModelHintFromHandoff(false);
    setTopology(next.topology);
    setActivePresetId(next.activePresetId);
    setHardwareFamily(next.hardwareFamily);
    setDecodeHardwareFamily(next.decodeHardwareFamily);
    setVersion(next.version);
    setFromVersion(next.fromVersion);
    setCrossNodeRoce(next.crossNodeRoce);
    setModelHint(next.modelHint);
    if (next.crossNodeRoce || next.modelHint !== "auto") {
      setSecondaryOptionsOpen(true);
    }
    setCommandText(next.commandText);
    setPrefillCommandText(next.prefillCommandText);
    setDecodeCommandText(next.decodeCommandText);
    setIsSharedCommandFromUrl(next.isSharedCommandFromUrl);
    setHasIncomingUrlShareParams(hasExplicit);
    setUndoStack([]);
    setShareNotice(null);
  }, [isDoctorRouteActive, searchParams, locationKey, effectiveMode, initialPresetId]);

  // Safe enum & preset-ID auto-sync (replace mode only; preserves already-redacted URL cmd when editing safe enums)
  useEffect(() => {
    if (!isDoctorRouteActive || !searchParams || !onUpdateSearchParams) return;
    if (handoffApplyingInCommitRef.current || restoringFromUrlInCommitRef.current) return;

    if (isSharedCommandFromUrl) {
      const nextParams = buildDoctorQueryParams(
        {
          topology,
          hardwareFamily,
          ...(topology === "pd" ? { decodeHardwareFamily } : {}),
          version,
          ...(fromVersion ? { fromVersion } : {}),
          modelHint,
          ...(crossNodeRoce ? { crossNodeRoce: true } : {}),
        },
        searchParams,
      );
      for (const sharedKey of ["cmd", "pcmd", "dcmd", "traits", "mid"] as const) {
        const existing = searchParams.get(sharedKey);
        if (existing !== null) {
          nextParams.set(sharedKey, existing);
        }
      }
      const nextStr = nextParams.toString();
      if (nextStr !== searchParams.toString()) {
        lastSelfSyncedQueryRef.current = nextStr;
        onUpdateSearchParams(nextParams, { replace: true });
      }
      return;
    }

    const matchedPresetId = matchExactDoctorPresetId({
      topology,
      commandText,
      prefillCommandText,
      decodeCommandText,
      preferredPresetId: activePresetId,
    });
    const hasSharedModelContext =
      topology === "single" &&
      modelHint === "auto" &&
      (searchParams.has("mid") || searchParams.has("traits"));
    const isAtDefault =
      !hasSharedModelContext &&
      topology === defaultState.topology &&
      matchedPresetId === defaultState.activePresetId &&
      hardwareFamily === defaultState.hardwareFamily &&
      version === defaultState.version &&
      fromVersion === undefined &&
      modelHint === "auto" &&
      !crossNodeRoce;

    if (isAtDefault && !hasExplicitDoctorQueryParams(searchParams)) return;

    const nextParams = isAtDefault
      ? buildDoctorQueryParams({}, searchParams)
      : buildDoctorQueryParams(
          {
            topology,
            presetId: matchedPresetId,
            hardwareFamily,
            ...(topology === "pd" ? { decodeHardwareFamily } : {}),
            version,
            ...(fromVersion ? { fromVersion } : {}),
            modelHint,
            ...(crossNodeRoce ? { crossNodeRoce: true } : {}),
          },
          searchParams,
        );
    if (topology === "single" && modelHint === "auto") {
      for (const ctxKey of ["mid", "traits"] as const) {
        const existing = searchParams.get(ctxKey);
        if (existing !== null) {
          nextParams.set(ctxKey, existing);
        }
      }
    }

    const nextStr = nextParams.toString();
    if (nextStr !== searchParams.toString()) {
      lastSelfSyncedQueryRef.current = nextStr;
      onUpdateSearchParams(nextParams, { replace: true });
    }
  }, [
    isDoctorRouteActive,
    searchParams,
    onUpdateSearchParams,
    isSharedCommandFromUrl,
    topology,
    activePresetId,
    hardwareFamily,
    decodeHardwareFamily,
    version,
    fromVersion,
    modelHint,
    crossNodeRoce,
    commandText,
    prefillCommandText,
    decodeCommandText,
    defaultState,
  ]);

  const effectiveTopology: DoctorTopology = effectiveMode === "minimal" ? "single" : topology;
  const effectiveVersion: RuleVersion = effectiveMode === "minimal" ? "v0.30.0" : version;
  const activeHandoffCtx = effectiveTopology === "single" ? handoffModelCtx : null;
  const activeModelId =
    effectiveMode === "full" ? (modelHint !== "auto" ? modelHint : activeHandoffCtx?.modelId) : undefined;
  const modelTraitOverride = useMemo(() => {
    if (effectiveMode !== "full") return undefined;
    if (modelHint !== "auto") {
      return resolveDoctorModelTraits(modelHint);
    }
    if (activeHandoffCtx) {
      return resolveDoctorModelTraits(activeHandoffCtx.modelId, activeHandoffCtx.traitOverride);
    }
    return undefined;
  }, [effectiveMode, modelHint, activeHandoffCtx]);

  const couplingTraitOverride = useMemo(
    () => toCouplingTraitOverride(modelTraitOverride),
    [modelTraitOverride],
  );

  const normalizedSingleCommand = useMemo(() => normalizeUniversalServeCommand(commandText), [commandText]);
  const normalizedPrefillCommand = useMemo(
    () => normalizeUniversalServeCommand(prefillCommandText),
    [prefillCommandText],
  );
  const normalizedDecodeCommand = useMemo(
    () => normalizeUniversalServeCommand(decodeCommandText),
    [decodeCommandText],
  );
  const singleHasLogPrefix = commandText.trim().length > 0 && normalizedSingleCommand !== commandText.trim();
  const pdHasLogPrefix =
    (prefillCommandText.trim().length > 0 && normalizedPrefillCommand !== prefillCommandText.trim()) ||
    (decodeCommandText.trim().length > 0 && normalizedDecodeCommand !== decodeCommandText.trim());

  const singleReport: SingleConfigDoctorReport | null = useMemo(() => {
    if (effectiveTopology !== "single") return null;
    return runSingleConfigDoctorWithLinks(normalizedSingleCommand, {
      mode: effectiveMode,
      hardwareFamily,
      version: effectiveVersion,
      ...(effectiveMode === "full" ? { crossNodeRoce } : {}),
      ...(couplingTraitOverride ? { modelTraitOverride: couplingTraitOverride } : {}),
    });
  }, [
    effectiveTopology,
    normalizedSingleCommand,
    effectiveMode,
    hardwareFamily,
    effectiveVersion,
    crossNodeRoce,
    couplingTraitOverride,
  ]);

  const pdReport: PdConfigDoctorReport | null = useMemo(() => {
    if (effectiveTopology !== "pd") return null;
    return runPdConfigDoctorWithLinks(normalizedPrefillCommand, normalizedDecodeCommand, {
      hardwareFamily,
      decodeHardwareFamily,
      version: effectiveVersion,
      crossNodeRoce,
      ...(couplingTraitOverride ? { modelTraitOverride: couplingTraitOverride } : {}),
    });
  }, [
    effectiveTopology,
    normalizedPrefillCommand,
    normalizedDecodeCommand,
    hardwareFamily,
    decodeHardwareFamily,
    effectiveVersion,
    crossNodeRoce,
    couplingTraitOverride,
  ]);

  const liveImportBundle = useMemo(() => {
    if (effectiveTopology === "pd") {
      if (!normalizedPrefillCommand && !normalizedDecodeCommand) return null;
      return importDeployScripts({
        mode: "pd",
        prefillText: normalizedPrefillCommand,
        decodeText: normalizedDecodeCommand,
        version: effectiveVersion,
      });
    }
    if (!normalizedSingleCommand) return null;
    return importDeployScripts({
      mode: "single",
      scriptText: normalizedSingleCommand,
      version: effectiveVersion,
    });
  }, [
    effectiveTopology,
    normalizedSingleCommand,
    normalizedPrefillCommand,
    normalizedDecodeCommand,
    effectiveVersion,
  ]);

  const safeSingleFixPlan: SafeSingleFixPlan | null = useMemo(() => {
    if (effectiveTopology !== "single" || !singleReport) return null;
    return planSafeSingleDoctorFix(singleReport, "single");
  }, [effectiveTopology, singleReport]);

  const safePdFixPlan: SafePdFixPlan | null = useMemo(() => {
    if (effectiveTopology !== "pd" || !pdReport) return null;
    return planSafePdDoctorFix(pdReport);
  }, [effectiveTopology, pdReport]);

  const upgradeRadarReport: UpgradeRadarReport | null = useMemo(() => {
    if (effectiveMode !== "full" || !fromVersion) return null;
    const targetVer: UpgradeTargetVersion = isAscendTargetVersion(version) ? version : "v0.30.0";
    if (effectiveTopology === "pd") {
      return analyzePdUpgradeRadar(
        pdReport?.prefill.parsed ?? normalizedPrefillCommand,
        pdReport?.decode.parsed ?? normalizedDecodeCommand,
        { fromVersion, toVersion: targetVer },
      );
    }
    return analyzeSingleUpgradeRadar(singleReport?.parsed ?? normalizedSingleCommand, {
      fromVersion,
      toVersion: targetVer,
    });
  }, [
    effectiveMode,
    fromVersion,
    version,
    effectiveTopology,
    pdReport,
    singleReport,
    normalizedPrefillCommand,
    normalizedDecodeCommand,
    normalizedSingleCommand,
  ]);

  const allFindings = useMemo(
    () =>
      sortFindingsBySeverity(
        effectiveTopology === "pd" ? (pdReport?.allFindings ?? []) : (singleReport?.findings ?? []),
      ),
    [effectiveTopology, pdReport, singleReport],
  );
  const errors = effectiveTopology === "pd" ? (pdReport?.errors ?? []) : (singleReport?.errors ?? []);
  const silentRewrites =
    effectiveTopology === "pd" ? (pdReport?.silentRewrites ?? []) : (singleReport?.silentRewrites ?? []);
  const warnings = effectiveTopology === "pd" ? (pdReport?.warnings ?? []) : (singleReport?.warnings ?? []);
  const unknowns = effectiveTopology === "pd" ? (pdReport?.unknowns ?? []) : (singleReport?.unknowns ?? []);

  // MODEL_PATH is deliberately a placeholder. The studio can supply the
  // actual model topology, but only for exactly the command it generated.
  const inheritedHardware =
    deployment &&
    deployment.version === effectiveVersion &&
    deployment.hardware === hardwareFamily &&
    (effectiveTopology === "single"
      ? deployment.commands.length === 1 && deployment.commands[0] === commandText
      : deployment.commands.length === 2 &&
        deployment.secondary === decodeHardwareFamily &&
        deployment.commands[0] === prefillCommandText &&
        deployment.commands[1] === decodeCommandText)
      ? deployment.href
      : null;
  const doctorHardwareHref = useMemo(() => {
    if (effectiveTopology === "single" && inheritedHardware) return inheritedHardware;
    if (effectiveTopology !== "single") return null;
    const ver: AscendTargetVersion = isAscendTargetVersion(effectiveVersion) ? effectiveVersion : "v0.30.0";
    const curCliModel = extractNormalizedCliModel(commandText);
    const matchesHandoff = Boolean(activeHandoffCtx && activeHandoffCtx.cliModel === curCliModel);
    const handoffCardMatchesFamily =
      matchesHandoff &&
      activeHandoffCtx?.cardId !== undefined &&
      ((activeHandoffCtx.cardId.startsWith("a2-") && hardwareFamily === "A2") ||
        (activeHandoffCtx.cardId === "a3-die64g" && hardwareFamily === "A3") ||
        (activeHandoffCtx.cardId === "310p-24g" && hardwareFamily === "310P") ||
        (activeHandoffCtx.cardId === "950dt-128g" && hardwareFamily === "A5"));
    const baseHref = buildHardwareDeployHrefFromCommand(commandText, {
      ...(handoffCardMatchesFamily && activeHandoffCtx?.cardId ? { cardId: activeHandoffCtx.cardId } : {}),
      ...(matchesHandoff && activeHandoffCtx?.weightPrecision
        ? { weightPrecisionOverride: activeHandoffCtx.weightPrecision }
        : {}),
      hardwareFamily,
      version: ver,
      allowBlocked: true,
      ...(searchParams ? { preserveParams: searchParams } : {}),
    });
    if (!baseHref) return null;
    return `${baseHref}&fromTools=doctor`;
  }, [
    effectiveTopology,
    effectiveVersion,
    commandText,
    hardwareFamily,
    searchParams,
    activeHandoffCtx,
    inheritedHardware,
  ]);

  const doctorPrefillHardwareHref = useMemo(() => {
    if (effectiveTopology !== "pd") return null;
    const ver: AscendTargetVersion = isAscendTargetVersion(effectiveVersion) ? effectiveVersion : "v0.30.0";
    const baseHref = buildHardwareDeployHrefFromCommand(prefillCommandText, {
      hardwareFamily,
      version: ver,
      allowBlocked: true,
      ...(searchParams ? { preserveParams: searchParams } : {}),
    });
    if (!baseHref) return null;
    return `${baseHref}&fromTools=doctor`;
  }, [effectiveTopology, effectiveVersion, prefillCommandText, hardwareFamily, searchParams]);

  const doctorDecodeHardwareHref = useMemo(() => {
    if (effectiveTopology !== "pd") return null;
    const ver: AscendTargetVersion = isAscendTargetVersion(effectiveVersion) ? effectiveVersion : "v0.30.0";
    const baseHref = buildHardwareDeployHrefFromCommand(decodeCommandText, {
      hardwareFamily: decodeHardwareFamily,
      version: ver,
      allowBlocked: true,
      ...(searchParams ? { preserveParams: searchParams } : {}),
    });
    if (!baseHref) return null;
    return `${baseHref}&fromTools=doctor`;
  }, [effectiveTopology, effectiveVersion, decodeCommandText, decodeHardwareFamily, searchParams]);

  const doctorPdOverviewHardwareHref = useMemo(() => {
    if (effectiveTopology === "pd" && inheritedHardware) return inheritedHardware;
    if (effectiveTopology !== "pd") return null;
    const ver: AscendTargetVersion = isAscendTargetVersion(effectiveVersion) ? effectiveVersion : "v0.30.0";
    const bundle = importDeployScripts({
      mode: "pd",
      prefillText: prefillCommandText,
      decodeText: decodeCommandText,
      version: ver,
    });
    if (!bundle.prefill || !bundle.decode) return null;
    const resolvedModel =
      modelHint !== "auto"
        ? resolveModelFromPreset(modelHint)
        : (tryResolveModelFromHint(bundle.prefill.rawModelArg ?? bundle.decode.rawModelArg) ??
          (handoffModelCtx?.modelId &&
          EXTENDED_MODEL_PRESETS.some((item) => item.id === handoffModelCtx.modelId)
            ? resolveModelFromPreset(handoffModelCtx.modelId)
            : null));
    if (!resolvedModel) return null;

    const toPool = (script: ImportedSingleScript, family: AscendFamily): PoolDeployInput => {
      const p = script.extractedParams;
      const cardId: AscendCalcCardId = familyToDefaultCardId(family);
      const defaultPrec: WeightPrecision = cardId === "310p-24g" ? "fp16" : "bf16";
      return {
        cardId,
        instanceCount: 1,
        weightPrecision: p.weightPrecision ?? defaultPrec,
        ...(p.activationDtype ? { activationDtype: p.activationDtype } : {}),
        kvCacheDtype: p.kvCacheDtype ?? "auto",
        ...(p.weightNzMode !== undefined ? { weightNzMode: p.weightNzMode } : {}),
        tpSize: p.tpSize ?? 1,
        ppSize: p.ppSize ?? 1,
        dpSize: p.dpSize ?? 1,
        ...(p.dpLocalSize !== undefined ? { dpLocalSize: p.dpLocalSize } : {}),
        pcpSize: p.pcpSize ?? 1,
        dcpSize: p.dcpSize ?? 1,
        enableEp: Boolean(p.enableEp),
        ...(p.enableSharedExpertDp ? { enableSharedExpertDp: true } : {}),
        ...(p.enableEplb ? { enableEplb: true } : {}),
        ...(p.numRedundantExperts !== undefined && p.numRedundantExperts > 0
          ? { numRedundantExperts: p.numRedundantExperts }
          : {}),
        gpuMemoryUtilization: p.gpuMemoryUtilization ?? DEFAULT_GPU_MEMORY_UTILIZATION,
        maxModelLen: p.maxModelLen ?? 32768,
        maxNumBatchedTokens: p.maxNumBatchedTokens ?? DEFAULT_MAX_NUM_BATCHED_TOKENS,
        maxNumSeqs: p.maxNumSeqs ?? DEFAULT_MAX_NUM_SEQS,
        cudagraphMode: p.enforceEager
          ? "NONE"
          : (p.cudagraphMode ?? (cardId === "310p-24g" ? "NONE" : "PIECEWISE")),
        ...(p.enforceEager ? { enforceEager: true } : {}),
        ...(p.useV2ModelRunner !== undefined ? { useV2ModelRunner: p.useV2ModelRunner } : {}),
        ...(p.hcclBuffsizeMiB !== undefined ? { hcclBuffsizeMiB: p.hcclBuffsizeMiB } : {}),
        ...(p.blockSize !== undefined ? { blockSize: p.blockSize, userSpecifiedBlockSize: true } : {}),
        ...(p.visibleDevices ? { visibleDevices: p.visibleDevices } : {}),
      };
    };

    const prefillPool = toPool(bundle.prefill, hardwareFamily);
    const decodePool = toPool(bundle.decode, decodeHardwareFamily);
    const pRanks = prefillPool.tpSize * prefillPool.ppSize * prefillPool.dpSize * prefillPool.pcpSize;
    const dRanks = decodePool.tpSize * decodePool.ppSize * decodePool.dpSize * decodePool.pcpSize;
    if (pRanks > MAX_DEPLOY_OVERLAY_RANKS || dRanks > MAX_DEPLOY_OVERLAY_RANKS) return null;

    try {
      const report = evaluatePdDeployPlan({
        model: resolvedModel,
        version: ver,
        connector: bundle.detectedConnector ?? "MooncakeConnectorV1",
        prefill: prefillPool,
        decode: decodePool,
      });
      const presetItem = resolvedModel.presetId
        ? EXTENDED_MODEL_PRESETS.find((item) => item.id === resolvedModel.presetId)
        : undefined;
      const modelKey: DeployOverlayModelKey =
        presetItem?.overlayModelKey ??
        (report.prefillPlan.wave4Arch.hasMla
          ? "custom-mla"
          : report.prefillPlan.wave4Arch.hasKda
            ? "custom-kda"
            : report.prefillPlan.isMoe
              ? "custom-moe"
              : "custom-dense");
      const v2 = buildOverlayV2FromPdReport(report, {
        modelKey,
        modelDisplayName: resolvedModel.displayName,
        prefillVisibleDevices: prefillPool.visibleDevices,
        decodeVisibleDevices: decodePool.visibleDevices,
      });
      return `${buildHardwareDeployHrefV2(v2, searchParams)}&fromTools=doctor`;
    } catch {
      return null;
    }
  }, [
    effectiveTopology,
    effectiveVersion,
    prefillCommandText,
    decodeCommandText,
    hardwareFamily,
    decodeHardwareFamily,
    modelHint,
    handoffModelCtx?.modelId,
    inheritedHardware,
    searchParams,
  ]);

  const inspectHardware = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const href = event.currentTarget.getAttribute("href");
    if (!href) return;
    if (onOpenHardware) {
      event.preventDefault();
      onOpenHardware(href);
    }
    const topo = effectiveTopology;
    pendingDoctor3dReturnSeq += 1;
    savePendingDoctor3dReturn({
      seq: pendingDoctor3dReturnSeq,
      topology: topo,
      commandText,
      prefillCommandText,
      decodeCommandText,
      hardwareFamily,
      decodeHardwareFamily,
      version: isAscendTargetVersion(effectiveVersion) ? effectiveVersion : "v0.30.0",
      ...(effectiveMode === "full"
        ? {
            fromVersion,
            crossNodeRoce,
            modelHint,
            modelHintFromHandoff,
            handoffSourceLabel,
            handoffCliModel: handoffCliModelRef.current,
            handoffModelCtx,
          }
        : {
            crossNodeRoce: false,
            modelHint: "auto",
            modelHintFromHandoff: false,
            handoffSourceLabel: null,
            handoffCliModel: null,
            handoffModelCtx: null,
          }),
    });
  };

  const handleSendToCalculator = () => {
    const ver: AscendTargetVersion = isAscendTargetVersion(effectiveVersion) ? effectiveVersion : "v0.30.0";
    const sharedEnv = sharedWorkbenchEnvStore.getState();
    const resolveCardForFamily = (family: AscendFamily, handoffCard?: AscendCalcCardId): AscendCalcCardId => {
      if (handoffCard && cardIdToHardwareFamily(handoffCard) === family) return handoffCard;
      if (cardIdToHardwareFamily(sharedEnv.cardId) === family) return sharedEnv.cardId;
      return familyToDefaultCardId(family);
    };
    const primaryCardId = resolveCardForFamily(hardwareFamily, activeHandoffCtx?.cardId);
    const decodeCardId = resolveCardForFamily(decodeHardwareFamily);
    if (effectiveTopology === "pd") {
      workbenchHandoffStore.sendToCalculatorScript({
        topology: "pd",
        prefillScriptText: normalizedPrefillCommand,
        decodeScriptText: normalizedDecodeCommand,
        cardId: primaryCardId,
        decodeCardId,
        version: ver,
        sourceLabel: `配置体检 · P/D 双实例 (${hardwareFamily} → ${decodeHardwareFamily})`,
      });
    } else {
      workbenchHandoffStore.sendToCalculatorScript({
        topology: "colocated",
        scriptText: normalizedSingleCommand,
        cardId: primaryCardId,
        version: ver,
        sourceLabel: `配置体检 · 单实例 (${hardwareFamily})`,
      });
    }
    if (onNavigateToCalculator) {
      onNavigateToCalculator();
    } else if (typeof window !== "undefined") {
      window.location.hash = "#/tools?tab=calculator";
    }
  };

  const handleSendToKnobs = (target: "single" | "prefill" | "decode") => {
    const ver: AscendTargetVersion = isAscendTargetVersion(effectiveVersion) ? effectiveVersion : "v0.30.0";
    const targetCmd =
      target === "prefill"
        ? normalizedPrefillCommand
        : target === "decode"
          ? normalizedDecodeCommand
          : normalizedSingleCommand;
    const targetFamily = target === "decode" ? decodeHardwareFamily : hardwareFamily;
    const sourceLabel =
      target === "prefill" ? "检查命令 · Prefill" : target === "decode" ? "检查命令 · Decode" : "检查命令";
    sharedWorkbenchEnvStore.update({
      hardwareFamily: targetFamily,
      version: ver,
      lastCommandText: targetCmd,
      lastCommandSource: sourceLabel,
    });
    workbenchHandoffStore.sendToKnobs({
      commandText: targetCmd,
      baseCommandText: targetCmd,
      hardwareFamily: targetFamily,
      version: ver,
      sourceLabel,
    });
    if (onNavigateToKnobs) {
      onNavigateToKnobs();
    } else if (typeof window !== "undefined") {
      window.location.hash = "#/tools?tab=knobs";
    }
  };

  const visibleFindings = useMemo(() => {
    if (findingFilter === "all") return allFindings;
    return allFindings.filter((f) => f.judgment === findingFilter);
  }, [allFindings, findingFilter]);

  const scopedRewrites: ScopedRewriteRow[] = useMemo(() => {
    if (effectiveTopology === "pd" && pdReport) {
      return [
        ...pdReport.prefill.effectiveRewrites.map((row) => ({ scopeLabel: "Prefill", row })),
        ...pdReport.decode.effectiveRewrites.map((row) => ({ scopeLabel: "Decode", row })),
      ];
    }
    return (singleReport?.effectiveRewrites ?? []).map((row) => ({ row }));
  }, [effectiveTopology, pdReport, singleReport]);

  const currentPresets: readonly (SingleDoctorPreset | PdDoctorPreset)[] =
    effectiveMode === "minimal"
      ? MINIMAL_DOCTOR_PRESETS
      : effectiveTopology === "pd"
        ? PD_DOCTOR_PRESETS
        : FULL_SINGLE_DOCTOR_PRESETS;

  const matchedPresetId = useMemo(
    () =>
      matchExactDoctorPresetId({
        topology: effectiveTopology,
        commandText,
        prefillCommandText,
        decodeCommandText,
        preferredPresetId: activePresetId,
      }),
    [effectiveTopology, commandText, prefillCommandText, decodeCommandText, activePresetId],
  );

  const clearInheritedHandoffTraits = () => {
    handoffCliModelRef.current = null;
    setHandoffModelCtx(null);
    setHandoffSourceLabel(null);
    if (modelHintFromHandoff) {
      setModelHint("auto");
      setModelHintFromHandoff(false);
    }
  };

  const handleSingleCommandChange = (nextCommand: string) => {
    hasDoctorCommandInteractionRef.current = true;
    strictModePending3dReturnRef.current = null;
    setCommandText(nextCommand);
    setIsSharedCommandFromUrl(false);
    setShareNotice(null);
    const nextMatched = matchExactDoctorPresetId({
      topology: "single",
      commandText: nextCommand,
      prefillCommandText,
      decodeCommandText,
      preferredPresetId: activePresetId,
    });
    setActivePresetId(nextMatched ?? "");
    if (handoffModelCtx || modelHintFromHandoff || handoffSourceLabel) {
      const nextModel = extractNormalizedCliModel(nextCommand);
      const expectedModel = handoffModelCtx?.cliModel ?? handoffCliModelRef.current;
      if (nextModel !== expectedModel) {
        clearInheritedHandoffTraits();
      }
    }
  };

  const handlePrefillCommandChange = (nextCommand: string) => {
    setPrefillCommandText(nextCommand);
    setIsSharedCommandFromUrl(false);
    setShareNotice(null);
    const nextMatched = matchExactDoctorPresetId({
      topology: "pd",
      commandText,
      prefillCommandText: nextCommand,
      decodeCommandText,
      preferredPresetId: activePresetId,
    });
    setActivePresetId(nextMatched ?? "");
  };

  const handleDecodeCommandChange = (nextCommand: string) => {
    setDecodeCommandText(nextCommand);
    setIsSharedCommandFromUrl(false);
    setShareNotice(null);
    const nextMatched = matchExactDoctorPresetId({
      topology: "pd",
      commandText,
      prefillCommandText,
      decodeCommandText: nextCommand,
      preferredPresetId: activePresetId,
    });
    setActivePresetId(nextMatched ?? "");
  };

  const handleSelectSinglePreset = (preset: SingleDoctorPreset) => {
    hasDoctorCommandInteractionRef.current = true;
    strictModePending3dReturnRef.current = null;
    pendingDoctor3dReturn = null;
    handoffCliModelRef.current = null;
    setActivePresetId(preset.id);
    setHardwareFamily(preset.hardwareFamily);
    setCommandText(preset.command);
    setIsSharedCommandFromUrl(false);
    setHasIncomingUrlShareParams(false);
    setUndoStack([]);
    setShareNotice(null);
    setFindingFilter("all");
    setModelHint("auto");
    setModelHintFromHandoff(false);
    setHandoffModelCtx(null);
    setHandoffSourceLabel(null);
    if (effectiveMode === "full") {
      setVersion(isAscendTargetVersion(preset.version) ? preset.version : "v0.30.0");
    }
  };

  const handleSelectPdPreset = (preset: PdDoctorPreset) => {
    strictModePending3dReturnRef.current = null;
    pendingDoctor3dReturn = null;
    handoffCliModelRef.current = null;
    setActivePresetId(preset.id);
    setHardwareFamily(preset.hardwareFamily);
    setDecodeHardwareFamily(preset.decodeHardwareFamily ?? preset.hardwareFamily);
    setVersion(isAscendTargetVersion(preset.version) ? preset.version : "v0.30.0");
    setPrefillCommandText(preset.prefillCommand);
    setDecodeCommandText(preset.decodeCommand);
    setIsSharedCommandFromUrl(false);
    setHasIncomingUrlShareParams(false);
    setUndoStack([]);
    setShareNotice(null);
    setFindingFilter("all");
    setModelHint("auto");
    setModelHintFromHandoff(false);
    setHandoffModelCtx(null);
    setHandoffSourceLabel(null);
  };

  const handleSwitchTopology = (next: DoctorTopology) => {
    if (next === topology) return;
    strictModePending3dReturnRef.current = null;
    pendingDoctor3dReturn = null;
    handoffCliModelRef.current = null;
    setTopology(next);
    setIsSharedCommandFromUrl(false);
    setHasIncomingUrlShareParams(false);
    setUndoStack([]);
    setShareNotice(null);
    setFindingFilter("all");
    setModelHint("auto");
    setModelHintFromHandoff(false);
    setHandoffModelCtx(null);
    setHandoffSourceLabel(null);
    if (next === "pd") {
      const matched = PD_DOCTOR_PRESETS.find((p) => p.id === activePresetId);
      if (!matched && PD_DOCTOR_PRESETS[0]) {
        setActivePresetId(PD_DOCTOR_PRESETS[0].id);
      }
    } else {
      const matched = FULL_SINGLE_DOCTOR_PRESETS.find((p) => p.id === activePresetId);
      if (!matched && FULL_SINGLE_DOCTOR_PRESETS[0]) {
        setActivePresetId(FULL_SINGLE_DOCTOR_PRESETS[0].id);
      }
    }
  };

  const pushUndoSnapshot = (snap: DoctorUndoSnapshot) => {
    setUndoStack((prev) => [...prev.slice(-(MAX_DOCTOR_UNDO_STACK - 1)), snap]);
  };

  const handleClearCommand = () => {
    hasDoctorCommandInteractionRef.current = true;
    strictModePending3dReturnRef.current = null;
    pendingDoctor3dReturn = null;
    clearInheritedHandoffTraits();
    setActivePresetId("");
    setIsSharedCommandFromUrl(false);
    setHasIncomingUrlShareParams(false);
    setUndoStack([]);
    setShareNotice(null);
    setFindingFilter("all");
    if (!embedded) {
      sharedWorkbenchEnvStore.update({
        lastCommandText: "",
        lastCommandSource: "检查命令",
      });
    }
    if (effectiveTopology === "pd") {
      setPrefillCommandText("");
      setDecodeCommandText("");
      prefillEditorRef.current?.focus();
    } else {
      setCommandText("");
      singleEditorRef.current?.focus();
    }
  };

  const handleSwapPdCommands = () => {
    const prevP = prefillCommandText;
    const prevD = decodeCommandText;
    const prevPHw = hardwareFamily;
    const prevDHw = decodeHardwareFamily;
    setPrefillCommandText(prevD);
    setDecodeCommandText(prevP);
    setHardwareFamily(prevDHw);
    setDecodeHardwareFamily(prevPHw);
    setActivePresetId("");
    setIsSharedCommandFromUrl(false);
    setShareNotice(null);
  };

  const handleAutoSplitPd = () => {
    if (
      !liveImportBundle?.autoSplitFromSinglePaste ||
      !liveImportBundle.prefill ||
      !liveImportBundle.decode
    ) {
      return;
    }
    pushUndoSnapshot({
      topology: "single",
      commandText,
      prefillCommandText,
      decodeCommandText,
      label: "自动拆分 P/D 双实例",
    });
    setTopology("pd");
    setActivePresetId("");
    setPrefillCommandText(liveImportBundle.prefill.rawText);
    setDecodeCommandText(liveImportBundle.decode.rawText);
    setDecodeHardwareFamily(hardwareFamily);
    setIsSharedCommandFromUrl(false);
    setHasIncomingUrlShareParams(false);
    setShareNotice(null);
    setFindingFilter("all");
  };

  const handleApplySingleAutofix = (nextCmd: string, label: string) => {
    pushUndoSnapshot({
      topology: "single",
      commandText,
      prefillCommandText,
      decodeCommandText,
      label,
    });
    handleSingleCommandChange(nextCmd);
  };

  const handleApplyPdAutofix = (nextPrefill: string, nextDecode: string, label: string) => {
    pushUndoSnapshot({
      topology: "pd",
      commandText,
      prefillCommandText,
      decodeCommandText,
      label,
    });
    handlePrefillCommandChange(nextPrefill);
    handleDecodeCommandChange(nextDecode);
  };

  const handleUndoAutofix = () => {
    if (!latestUndo) return;
    if (latestUndo.topology === "single") {
      hasDoctorCommandInteractionRef.current = true;
    }
    setTopology(latestUndo.topology);
    setCommandText(latestUndo.commandText);
    setPrefillCommandText(latestUndo.prefillCommandText);
    setDecodeCommandText(latestUndo.decodeCommandText);
    const restoredMatched = matchExactDoctorPresetId({
      topology: latestUndo.topology,
      commandText: latestUndo.commandText,
      prefillCommandText: latestUndo.prefillCommandText,
      decodeCommandText: latestUndo.decodeCommandText,
      preferredPresetId: activePresetId,
    });
    setActivePresetId(restoredMatched ?? "");
    setUndoStack((prev) => prev.slice(0, -1));
  };

  const handleCopyShareLink = () => {
    const baseToolsUrl =
      typeof window !== "undefined"
        ? `${window.location.origin}${window.location.pathname}#/tools`
        : "http://localhost/#/tools";
    const res = buildDoctorShareLink(
      {
        topology: effectiveTopology,
        hardwareFamily,
        decodeHardwareFamily,
        version,
        ...(fromVersion ? { fromVersion } : {}),
        modelHint,
        crossNodeRoce,
        preferredPresetId: matchedPresetId,
        ...(activeHandoffCtx?.modelId ? { sharedModelId: activeHandoffCtx.modelId } : {}),
        ...(activeHandoffCtx?.traitOverride ? { sharedTraitOverride: activeHandoffCtx.traitOverride } : {}),
        commandText,
        prefillCommandText,
        decodeCommandText,
      },
      searchParams,
      baseToolsUrl,
    );
    if (!res.ok) {
      setShareNotice({ tone: "warn", text: res.reason });
      return;
    }
    void copyTextToClipboard(res.url).then((copied) => {
      if (!copied) {
        setLinkCopied(false);
        setShareNotice({ tone: "warn", text: `剪贴板不可用，请手动复制分享链接：${res.url}` });
        return;
      }
      if (res.redactionCount > 0) {
        setShareNotice({
          tone: "redacted",
          text: `已自动脱敏 ${res.redactionCount} 处敏感凭据/IP 后复制分享链接`,
        });
      } else {
        setShareNotice(null);
      }
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 1800);
    });
  };

  const handleClearShareParams = () => {
    strictModePending3dReturnRef.current = null;
    pendingDoctor3dReturn = null;
    handoffCliModelRef.current = null;
    setHandoffModelCtx(null);
    setHandoffSourceLabel(null);
    setModelHintFromHandoff(false);
    setTopology(defaultState.topology);
    setActivePresetId(defaultState.activePresetId);
    setHardwareFamily(defaultState.hardwareFamily);
    setDecodeHardwareFamily(defaultState.decodeHardwareFamily);
    setVersion(defaultState.version);
    setFromVersion(undefined);
    setCrossNodeRoce(false);
    setModelHint("auto");
    setSecondaryOptionsOpen(false);
    setCommandText(defaultState.commandText);
    setPrefillCommandText(defaultState.prefillCommandText);
    setDecodeCommandText(defaultState.decodeCommandText);
    setIsSharedCommandFromUrl(false);
    setHasIncomingUrlShareParams(false);
    setUndoStack([]);
    setShareNotice(null);
    if (isDoctorRouteActive && searchParams && onUpdateSearchParams) {
      const cleanParams = buildDoctorQueryParams({}, searchParams);
      lastSelfSyncedQueryRef.current = cleanParams.toString();
      onUpdateSearchParams(cleanParams, { replace: false });
    }
  };

  const handleLoadUpgradeSample = (kind: UpgradeSampleKind) => {
    hasDoctorCommandInteractionRef.current = true;
    strictModePending3dReturnRef.current = null;
    pendingDoctor3dReturn = null;
    clearInheritedHandoffTraits();
    setTopology("single");
    setActivePresetId("");
    setHardwareFamily("A2");
    setUndoStack([]);
    if (kind === "v023-to-v030") {
      setFromVersion("v0.23.0");
      setVersion("v0.30.0");
      setCommandText(LEGACY_V023_MIGRATION_SAMPLE_CMD);
    } else {
      setFromVersion("v0.30.0");
      setVersion(version === "main" ? "main" : "v0.34.0");
      setCommandText(V030_TO_V034_MIGRATION_SAMPLE_CMD);
    }
    setIsSharedCommandFromUrl(false);
    setHasIncomingUrlShareParams(false);
    setShareNotice(null);
    setFindingFilter("all");
  };

  const handleAskAssistant = (event: MouseEvent<HTMLButtonElement>) => {
    if (!assistant) return;
    const rawPrompt = buildAssistantPrompt({
      mode: effectiveMode,
      topology: effectiveTopology,
      hardwareFamily,
      decodeHardwareFamily,
      version: effectiveVersion,
      commandText,
      prefillCommandText,
      decodeCommandText,
      findings: allFindings,
    });
    const { sanitized, redactionCount } = sanitizeDiagnosticText(rawPrompt);
    const mooncakeHint = sanitized.includes("MooncakeConnectorV1") ? "（含 MooncakeConnectorV1）" : "";
    const suggestedQuestion = `请结合 vllm-ascend ${effectiveVersion} 源码深究这套 vllm serve${mooncakeHint} 配置体检结果，并给出最小可行修改命令。`;
    const analysis = buildDoctorChatAnalysis({
      command: effectiveTopology === "pd" ? prefillCommandText : commandText,
      ...(effectiveTopology === "pd" ? { decodeCommand: decodeCommandText, decodeHardwareFamily } : {}),
      mode: effectiveMode,
      hardwareFamily,
      version: effectiveVersion,
      ...(effectiveMode === "full" ? { crossNodeRoce } : {}),
      ...(activeModelId ? { modelId: activeModelId } : {}),
      ...(modelTraitOverride ? { modelTraitOverride } : {}),
    });
    assistant.openChat({
      pendingAttachment: {
        title: `vllm serve 配置体检脱敏快照（${effectiveTopology === "pd" ? "P/D 双实例" : hardwareFamily}）`,
        summary: `共 ${errors.length} 项硬报错 · ${silentRewrites.length} 项静默改写 · ${warnings.length} 项告警`,
        sanitizedBlock: sanitized,
        redactionCount,
        suggestedQuestion,
        ...(analysis ? { analysis } : {}),
      },
      submit: false,
      trigger: event.currentTarget,
    });
  };

  const displayTitle =
    title ?? (effectiveMode === "minimal" ? "vllm serve 最小起服务体检" : "vllm serve 配置体检器");
  const activeVersionLabel =
    VERSION_OPTIONS.find((opt) => opt.value === effectiveVersion)?.label ?? "v0.30.0 (c09d3e20)";
  const activeAdvancedCount = (crossNodeRoce ? 1 : 0) + (modelHint !== "auto" ? 1 : 0);

  const liveUnknownFlags = useMemo(() => {
    if (effectiveTopology === "pd") {
      return Array.from(
        new Set([
          ...(pdReport?.prefill.parsed.unknownFlags ?? []),
          ...(pdReport?.decode.parsed.unknownFlags ?? []),
        ]),
      );
    }
    return singleReport?.parsed.unknownFlags ?? [];
  }, [effectiveTopology, pdReport, singleReport]);

  const liveUnresolvedEnvVars = useMemo(() => {
    if (effectiveTopology === "pd") {
      return Array.from(
        new Set([
          ...(liveImportBundle?.prefill?.unresolvedEnvVars ?? []),
          ...(liveImportBundle?.decode?.unresolvedEnvVars ?? []),
        ]),
      );
    }
    return liveImportBundle?.single?.unresolvedEnvVars ?? [];
  }, [effectiveTopology, liveImportBundle]);

  const liveHasLogPrefix = effectiveTopology === "pd" ? pdHasLogPrefix : singleHasLogPrefix;

  const insightsSummaryLine = useMemo(() => {
    if (effectiveTopology === "pd" && pdReport) {
      return `P: ${summarizeInstanceInsights(pdReport.prefill)} ｜ D: ${summarizeInstanceInsights(pdReport.decode)}`;
    }
    if (singleReport) {
      return summarizeInstanceInsights(singleReport);
    }
    return "批处理预算 · MoE 通信 · HCCL 显存 · ENV 核验";
  }, [effectiveTopology, pdReport, singleReport]);

  return (
    <div
      className={`wt-root ${embedded ? "wt-root-embedded" : "wt-root-full"}`}
      data-testid="config-doctor-view"
      data-mode={effectiveMode}
      data-topology={effectiveTopology}
    >
      {embedded ? (
        <>
          <header className="wiki-tool-head">
            <div className="wt-embedded-title-group">
              <strong className="wiki-tool-title">{displayTitle}</strong>
              <span className="wiki-tool-badge">
                {mode === "minimal" ? "最小起服务" : mode === "full" ? "完整体检" : "配置体检器"}
              </span>
            </div>
            <a className="wt-open-workbench" href="#/tools?tab=doctor">
              打开完整体检工作台 →
            </a>
          </header>
          {summary && <p className="wiki-tool-summary">{summary}</p>}
        </>
      ) : (
        <h2 className="sr-only">{displayTitle}</h2>
      )}

      {shareNotice && (
        <p
          className="wt-subtitle"
          data-testid="doctor-share-notice"
          role="status"
          style={{
            color:
              shareNotice.tone === "warn"
                ? "var(--color-danger)"
                : shareNotice.tone === "redacted"
                  ? "var(--color-warning)"
                  : "var(--color-token)",
            fontSize: 13,
          }}
        >
          {shareNotice.text}
        </p>
      )}

      {isSharedCommandFromUrl && (
        <div className="wt-handoff-banner" data-testid="doctor-share-banner" role="status">
          <span>当前正在检视分享链接带入的启动命令（凭据与 IP 在生成分享链接时已执行脱敏）。</span>
          <button
            type="button"
            className="wt-doc-compact-btn"
            data-testid="doctor-clear-share-params"
            onClick={handleClearShareParams}
          >
            清除分享参数
          </button>
        </div>
      )}

      {handoffSourceLabel && (
        <div className="wt-handoff-banner" data-testid="doctor-handoff-banner" role="status">
          <span>
            {handoffSourceLabel.startsWith("知识页") ? (
              <>
                已从「<strong>{handoffSourceLabel}</strong>」带入启动命令与环境变量，正在按源码规则体检。
              </>
            ) : (
              <>
                已从部署算账台（<strong>{handoffSourceLabel}</strong>）
                {activeHandoffCtx || modelHintFromHandoff
                  ? "带入启动命令、芯片族与模型结构参数，正在按源码规则体检。"
                  : "带入启动命令与芯片族（已手动覆盖模型结构），正在按源码规则体检。"}
              </>
            )}
          </span>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {(activeHandoffCtx || modelHintFromHandoff) && (
              <button
                type="button"
                className="wt-doc-compact-btn"
                data-testid="doctor-clear-handoff-traits"
                onClick={clearInheritedHandoffTraits}
              >
                清除继承的模型结构
              </button>
            )}
            <button
              type="button"
              className="wt-doc-compact-btn"
              onClick={() => {
                handoffCliModelRef.current = null;
                setHandoffSourceLabel(null);
              }}
            >
              知道了
            </button>
          </div>
        </div>
      )}

      <div className="wt-sub-strip wt-doc-deck" data-testid="doctor-command-deck">
        <div className="wt-doc-deck-left">
          {effectiveMode === "full" && (
            <div className="wt-segmented" role="tablist" aria-label="部署拓扑模式">
              <button
                type="button"
                role="tab"
                aria-selected={effectiveTopology === "single"}
                className={`wt-seg-btn ${effectiveTopology === "single" ? "is-active" : ""}`}
                data-testid="doctor-topology-single"
                onClick={() => handleSwitchTopology("single")}
              >
                单实例
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={effectiveTopology === "pd"}
                className={`wt-seg-btn ${effectiveTopology === "pd" ? "is-active" : ""}`}
                data-testid="doctor-topology-pd"
                onClick={() => handleSwitchTopology("pd")}
              >
                P/D 联检
              </button>
            </div>
          )}

          <label className="wt-doc-inline-field" htmlFor={`${idPrefix}-hw`}>
            <span className="wt-doc-inline-label">{effectiveTopology === "pd" ? "P 硬件" : "硬件族"}</span>
            <select
              id={`${idPrefix}-hw`}
              className="wt-doc-select"
              data-testid="doctor-hardware-select"
              value={hardwareFamily}
              onChange={(e) => {
                setHardwareFamily(e.target.value as AscendFamily);
                setShareNotice(null);
              }}
            >
              {HARDWARE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          {effectiveMode === "minimal" ? (
            <span className="wt-baseline-pill" data-testid="doctor-minimal-baseline">
              基线: v0.30.0 (c09d3e20)
            </span>
          ) : (
            <>
              {effectiveTopology === "pd" && (
                <label className="wt-doc-inline-field" htmlFor={`${idPrefix}-decode-hw`}>
                  <span className="wt-doc-inline-label">D 硬件</span>
                  <select
                    id={`${idPrefix}-decode-hw`}
                    className="wt-doc-select"
                    data-testid="doctor-decode-hardware-select"
                    value={decodeHardwareFamily}
                    onChange={(e) => {
                      setDecodeHardwareFamily(e.target.value as AscendFamily);
                      setShareNotice(null);
                    }}
                  >
                    {HARDWARE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {embedded && (
                <label className="wt-doc-inline-field" htmlFor={`${idPrefix}-ver`}>
                  <span className="wt-doc-inline-label">基线</span>
                  <select
                    id={`${idPrefix}-ver`}
                    className="wt-doc-select"
                    data-testid="doctor-version-select"
                    value={version}
                    onChange={(e) => {
                      setVersion(e.target.value as AscendTargetVersion);
                      setShareNotice(null);
                    }}
                  >
                    {VERSION_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label className="wt-doc-inline-field" htmlFor={`${idPrefix}-from-ver`}>
                <span className="wt-doc-inline-label">从旧版升级</span>
                <select
                  id={`${idPrefix}-from-ver`}
                  className="wt-doc-select"
                  data-testid="doctor-upgrade-from-select"
                  value={fromVersion ?? ""}
                  onChange={(e) => {
                    const val = e.target.value;
                    setFromVersion(
                      val === "v0.30.0" || val === "v0.32.0rc" || val === "v0.26.0rc" || val === "v0.23.0"
                        ? val
                        : undefined,
                    );
                    setShareNotice(null);
                  }}
                >
                  {UPGRADE_FROM_OPTIONS.map((opt) => (
                    <option key={opt.value || "off"} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <details
                className="wt-doc-adv-popover"
                data-testid="doctor-secondary-options"
                open={secondaryOptionsOpen}
                onToggle={(e) => {
                  const next = e.currentTarget.open;
                  setSecondaryOptionsOpen((prev) => (prev === next ? prev : next));
                }}
              >
                <summary
                  ref={secondarySummaryRef}
                  className="wt-doc-adv-summary"
                  data-testid="doctor-secondary-summary"
                >
                  <span>RoCE / 模型覆写</span>
                  {activeAdvancedCount > 0 && <span className="wt-doc-adv-badge">{activeAdvancedCount}</span>}
                </summary>
                <div className="wt-doc-adv-panel">
                  <label className="wt-doc-inline-field" htmlFor={`${idPrefix}-model-hint`}>
                    <span className="wt-doc-inline-label">
                      模型覆写{activeHandoffCtx && modelHint === "auto" ? "（已继承）" : ""}
                    </span>
                    <select
                      id={`${idPrefix}-model-hint`}
                      className="wt-doc-select"
                      data-testid="doctor-model-hint-select"
                      value={modelHint}
                      onChange={(e) => {
                        setModelHint(e.target.value as ModelHintKey);
                        setModelHintFromHandoff(false);
                        setHandoffModelCtx(null);
                        setShareNotice(null);
                      }}
                    >
                      {MODEL_HINT_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="wt-checkbox-label" htmlFor={`${idPrefix}-roce`}>
                    <input
                      id={`${idPrefix}-roce`}
                      type="checkbox"
                      data-testid="doctor-roce-checkbox"
                      checked={crossNodeRoce}
                      onChange={(e) => {
                        setCrossNodeRoce(e.target.checked);
                        setShareNotice(null);
                      }}
                    />
                    <span>跨机 RoCE 网络</span>
                  </label>
                </div>
              </details>
            </>
          )}
        </div>

        <div className="wt-doc-deck-right">
          <select
            className="wt-doc-select wt-doc-preset-select"
            aria-label="载入示例命令"
            data-testid="doctor-preset-select"
            value={matchedPresetId ?? ""}
            onChange={(e) => {
              const chosenId = e.target.value;
              const chosen = currentPresets.find((p) => p.id === chosenId);
              if (!chosen) return;
              if (chosen.kind === "pd") {
                handleSelectPdPreset(chosen);
              } else {
                handleSelectSinglePreset(chosen);
              }
            }}
          >
            <option value="">自定义命令 / 载入示例…</option>
            {currentPresets.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.health === "healthy" ? "[健康] " : "[踩坑] "}
                {preset.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            className="wt-doc-compact-btn"
            data-testid="doctor-clear-cmd"
            onClick={handleClearCommand}
          >
            清空贴真实命令
          </button>

          {!embedded && hasIncomingUrlShareParams && !isSharedCommandFromUrl && (
            <button
              type="button"
              className="wt-doc-compact-btn"
              data-testid="doctor-clear-share-params"
              onClick={handleClearShareParams}
            >
              清除分享参数
            </button>
          )}

          {!embedded && effectiveMode === "full" && (
            <button
              type="button"
              className="wt-doc-compact-btn"
              data-testid="doctor-copy-share-link"
              onClick={handleCopyShareLink}
            >
              {linkCopied ? "已复制链接" : "分享链接"}
            </button>
          )}

          {assistant && (
            <button
              type="button"
              className="wt-doc-compact-btn is-primary"
              data-testid="doctor-ask-assistant"
              onClick={handleAskAssistant}
            >
              问答助手
            </button>
          )}
        </div>
      </div>

      <div className="wt-doc-split">
        <div className="wt-doc-workbench">
          {effectiveMode === "full" &&
            effectiveTopology === "single" &&
            liveImportBundle?.autoSplitFromSinglePaste &&
            liveImportBundle.prefill &&
            liveImportBundle.decode && (
              <div className="wt-doc-autosplit-banner" data-testid="doctor-autosplit-banner" role="status">
                <span>
                  检测到单框中包含 Prefill + Decode 两条 vllm serve 命令
                  {liveImportBundle.detectedConnector ? `（${liveImportBundle.detectedConnector}）` : ""}
                </span>
                <button
                  type="button"
                  className="wt-doc-compact-btn is-primary"
                  data-testid="doctor-autosplit-pd"
                  onClick={handleAutoSplitPd}
                >
                  自动拆分到 P/D 双实例联检
                </button>
              </div>
            )}

          {effectiveTopology === "pd" ? (
            <div className="wt-doc-editor-stack">
              <div className="wt-editor-card">
                <div className="wt-editor-head">
                  <label className="wt-editor-title" htmlFor={`${idPrefix}-prefill-cmd`}>
                    Prefill 实例命令
                  </label>
                  <div className="wt-doc-editor-actions">
                    <span className="wt-editor-role is-prefill">kv_producer</span>
                    <button
                      type="button"
                      className="wt-doc-compact-btn"
                      data-testid="doctor-swap-pd"
                      onClick={handleSwapPdCommands}
                    >
                      P ↔ D 互换
                    </button>
                  </div>
                </div>
                <textarea
                  ref={prefillEditorRef}
                  id={`${idPrefix}-prefill-cmd`}
                  className="wt-textarea wt-doc-textarea-pd"
                  data-testid="doctor-prefill-input"
                  spellCheck={false}
                  value={prefillCommandText}
                  onChange={(e) => handlePrefillCommandChange(e.target.value)}
                />
              </div>
              <div className="wt-editor-card">
                <div className="wt-editor-head">
                  <label className="wt-editor-title" htmlFor={`${idPrefix}-decode-cmd`}>
                    Decode 实例命令
                  </label>
                  <div className="wt-doc-editor-actions">
                    <span className="wt-editor-role is-decode">kv_consumer</span>
                  </div>
                </div>
                <textarea
                  id={`${idPrefix}-decode-cmd`}
                  className="wt-textarea wt-doc-textarea-pd"
                  data-testid="doctor-decode-input"
                  spellCheck={false}
                  value={decodeCommandText}
                  onChange={(e) => handleDecodeCommandChange(e.target.value)}
                />
              </div>
            </div>
          ) : (
            <div className="wt-doc-editor-stack">
              <div className="wt-editor-card">
                <div className="wt-editor-head">
                  <label className="wt-editor-title" htmlFor={`${idPrefix}-single-cmd`}>
                    粘贴你的 vllm serve 启动命令与环境变量
                  </label>
                  <span className="wt-editor-role">
                    {modelTraitOverride?.numKvHeads !== undefined && activeHandoffCtx && modelHint === "auto"
                      ? `继承结构：Q=${modelTraitOverride.numAttentionHeads ?? "?"} / KV=${modelTraitOverride.numKvHeads}${modelTraitOverride.useMla ? " · MLA" : modelTraitOverride.isMoe ? " · MoE" : ""}`
                      : singleReport?.parsed.inferredHints.matchedPresetName
                        ? `识别模型：${singleReport.parsed.inferredHints.matchedPresetName}`
                        : "实时解析"}
                  </span>
                </div>
                <textarea
                  ref={singleEditorRef}
                  id={`${idPrefix}-single-cmd`}
                  className={`wt-textarea ${effectiveMode === "minimal" ? "wt-textarea-compact" : "wt-doc-textarea"}`}
                  data-testid="doctor-cmd-input"
                  spellCheck={false}
                  value={commandText}
                  onChange={(e) => handleSingleCommandChange(e.target.value)}
                />
              </div>
            </div>
          )}

          <div className="wt-doc-parse-strip" data-testid="doctor-parse-strip">
            <div className="wt-doc-parse-chips">
              {effectiveTopology === "pd" ? (
                <>
                  <span className="wt-doc-parse-chip">
                    P: TP={liveImportBundle?.prefill?.extractedParams.tpSize ?? 1}
                    {(liveImportBundle?.prefill?.extractedParams.ppSize ?? 1) > 1
                      ? `·PP=${liveImportBundle?.prefill?.extractedParams.ppSize}`
                      : ""}
                    {(liveImportBundle?.prefill?.extractedParams.dpSize ?? 1) > 1
                      ? `·DP=${liveImportBundle?.prefill?.extractedParams.dpSize}`
                      : ""}
                  </span>
                  <span className="wt-doc-parse-chip">
                    D: TP={liveImportBundle?.decode?.extractedParams.tpSize ?? 1}
                    {(liveImportBundle?.decode?.extractedParams.ppSize ?? 1) > 1
                      ? `·PP=${liveImportBundle?.decode?.extractedParams.ppSize}`
                      : ""}
                    {(liveImportBundle?.decode?.extractedParams.dpSize ?? 1) > 1
                      ? `·DP=${liveImportBundle?.decode?.extractedParams.dpSize}`
                      : ""}
                  </span>
                  {liveImportBundle?.detectedConnector && (
                    <span className="wt-doc-parse-chip is-info">{liveImportBundle.detectedConnector}</span>
                  )}
                </>
              ) : (
                <>
                  <span className="wt-doc-parse-chip">
                    TP={liveImportBundle?.single?.extractedParams.tpSize ?? 1}
                    {(liveImportBundle?.single?.extractedParams.ppSize ?? 1) > 1
                      ? ` · PP=${liveImportBundle?.single?.extractedParams.ppSize}`
                      : ""}
                    {(liveImportBundle?.single?.extractedParams.dpSize ?? 1) > 1
                      ? ` · DP=${liveImportBundle?.single?.extractedParams.dpSize}`
                      : ""}
                    {liveImportBundle?.single?.extractedParams.enableEp ? " · EP" : ""}
                  </span>
                  {singleReport?.parsed.visibleDevices && singleReport.parsed.visibleDevices.length > 0 && (
                    <span className="wt-doc-parse-chip">
                      NPU={singleReport.parsed.visibleDevices.join(",")}
                    </span>
                  )}
                  <span className="wt-doc-parse-chip">
                    ENV {Object.keys(singleReport?.parsed.envVars ?? {}).length} 项
                  </span>
                </>
              )}
              {liveHasLogPrefix && (
                <span className="wt-doc-parse-chip is-info" data-testid="doctor-log-prefix-chip">
                  已自动剥离日志时间戳前缀
                </span>
              )}
              {liveUnknownFlags.length > 0 && (
                <span className="wt-doc-parse-chip is-warn" data-testid="doctor-unknown-flags-chip">
                  未识别参数 {liveUnknownFlags.length} 项
                </span>
              )}
              {liveUnresolvedEnvVars.length > 0 && (
                <span className="wt-doc-parse-chip is-warn" data-testid="doctor-unresolved-vars-chip">
                  未展开变量 {liveUnresolvedEnvVars.length} 项
                </span>
              )}
            </div>

            {(liveUnknownFlags.length > 0 || liveUnresolvedEnvVars.length > 0) && (
              <div className="wt-doc-parse-degrade-row" data-testid="doctor-parse-degradation">
                {liveUnknownFlags.length > 0 && (
                  <span>
                    未映射参数（原样保留不阻断）：<code>{liveUnknownFlags.join(", ")}</code>
                  </span>
                )}
                {liveUnresolvedEnvVars.length > 0 && (
                  <span>
                    未定义变量（按字面量降级）：<code>{liveUnresolvedEnvVars.join(", ")}</code>
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="wt-doc-rail">
          <div
            className={`wt-doc-verdict-card ${errors.length === 0 ? "is-pass" : "is-blocked"}`}
            data-testid="doctor-summary-bar"
          >
            <div className="wt-doc-verdict-top">
              {errors.length === 0 ? (
                <span className="wt-pass-banner" data-testid="doctor-pass-banner">
                  ✓ 当前规则未发现冲突阻断
                </span>
              ) : (
                <span className="wt-blocked-banner" data-testid="doctor-blocked-banner">
                  ✕ 检出 {errors.length} 项硬阻断
                </span>
              )}
              <div className="wt-doc-verdict-tools">
                {latestUndo && (
                  <button
                    type="button"
                    className="wt-undo-btn"
                    data-testid="doctor-undo-autofix"
                    onClick={handleUndoAutofix}
                  >
                    ↩ 撤销上次自动修复（{latestUndo.label}
                    {undoStack.length > 1 ? ` · 剩 ${undoStack.length} 步` : ""}）
                  </button>
                )}
                <button
                  type="button"
                  className="wt-ev-legend-trigger"
                  data-testid="doctor-evidence-legend-toggle"
                  aria-expanded={evidenceLegendOpen}
                  onClick={() => setEvidenceLegendOpen((prev) => !prev)}
                >
                  [C/M/S/I] 证据口径
                </button>
              </div>
            </div>

            <p className="wt-doc-boundary-line">
              核验基线：{activeVersionLabel} · 静态源码规则校验（上线前仍需真机实测显存与依赖版本）
            </p>

            {evidenceLegendOpen && (
              <div className="wt-ev-legend-bar" data-testid="doctor-evidence-legend" role="note">
                <span>
                  <strong>[C]</strong> 源码确定性约束（含文件/行号）
                </span>
                <span>
                  <strong>[M]</strong> 硬件/实测规格约束
                </span>
                <span>
                  <strong>[S]</strong> 静态推导与工程经验
                </span>
                <span>
                  <strong>[I]</strong> 待核项（未命中白名单，需结合业务确认）
                </span>
              </div>
            )}

            <div className="wt-doc-filter-pills">
              {effectiveMode === "full" ? (
                (
                  [
                    { id: "all", label: `全部 ${allFindings.length}`, cls: "" },
                    { id: "error", label: `硬报错 ${errors.length}`, cls: "is-error" },
                    { id: "silent-rewrite", label: `静默改写 ${silentRewrites.length}`, cls: "is-rewrite" },
                    { id: "warn", label: `告警 ${warnings.length}`, cls: "is-warn" },
                    { id: "unknown", label: `待核 [I] ${unknowns.length}`, cls: "is-unknown" },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    className={`wt-doc-filter-pill ${tab.cls} ${findingFilter === tab.id ? "is-active" : ""}`}
                    data-testid={`doctor-filter-${tab.id}`}
                    onClick={() => setFindingFilter(tab.id)}
                  >
                    {tab.label}
                  </button>
                ))
              ) : (
                <>
                  <span className="wt-doc-filter-pill is-error">硬报错 {errors.length}</span>
                  <span className="wt-doc-filter-pill is-rewrite">静默改写 {silentRewrites.length}</span>
                  <span className="wt-doc-filter-pill is-warn">告警 {warnings.length}</span>
                  <span className="wt-doc-filter-pill is-unknown">待核 [I] {unknowns.length}</span>
                </>
              )}
            </div>
          </div>

          {effectiveMode === "minimal" &&
            singleReport?.deferredAdvancedPrompt &&
            singleReport.deferredAdvancedFeatures.length > 0 && (
              <div className="wt-notice-deferred" data-testid="doctor-deferred-notice" role="note">
                <div className="wt-notice-deferred-head">
                  <span className="wt-notice-deferred-title">{singleReport.deferredAdvancedPrompt}</span>
                  <a className="wt-open-workbench" href="#/tools?tab=doctor">
                    前往完整配置体检台展开 P/D 分离与图融合联检 →
                  </a>
                </div>
                <div className="wt-deferred-tags">
                  {singleReport.deferredAdvancedFeatures.map((feat) => (
                    <span key={feat} className="wt-deferred-tag">
                      {feat}
                    </span>
                  ))}
                </div>
              </div>
            )}

          <SafeAutofixDiffCard
            singlePlan={safeSingleFixPlan}
            pdPlan={safePdFixPlan}
            onApplySingle={(cmd, count) => handleApplySingleAutofix(cmd, `安全修复 ${count} 项`)}
            onApplyPd={(pre, dec, count) => handleApplyPdAutofix(pre, dec, `P/D 安全修复 ${count} 项`)}
          />

          <SilentRewritePrescriptionCard rows={scopedRewrites} />

          {effectiveMode === "full" && upgradeRadarReport && (
            <UpgradeRadarPanel
              report={upgradeRadarReport}
              showScope={effectiveTopology === "pd"}
              currentSingleCommand={commandText}
              currentPrefillCommand={prefillCommandText}
              currentDecodeCommand={decodeCommandText}
              onLoadSample={handleLoadUpgradeSample}
              onApplyRecommendedSingle={(cmd) =>
                handleApplySingleAutofix(cmd, `升级改写 → ${upgradeRadarReport.toVersion}`)
              }
              onApplyRecommendedPd={(pre, dec) =>
                handleApplyPdAutofix(pre, dec, `P/D 升级改写 → ${upgradeRadarReport.toVersion}`)
              }
            />
          )}

          <section className="wt-section" data-testid="doctor-findings-section">
            {visibleFindings.length === 0 ? (
              <div className="wt-empty-state">
                {allFindings.length === 0
                  ? "当前配置未命中任何硬报错、静默改写或告警规则（仍建议上线前实机核对显存与依赖版本）。"
                  : "当前筛选条件下暂无诊断条目，可切换「全部」查看。"}
              </div>
            ) : (
              <div className="wt-doc-findings-scroll">
                {visibleFindings.map((finding) => (
                  <FindingCard
                    key={`${finding.scope}-${finding.id}-${finding.title}-${finding.message.slice(0, 24)}`}
                    finding={finding}
                    showScope={effectiveTopology === "pd"}
                  />
                ))}
              </div>
            )}
          </section>

          {(!embedded ||
            doctorHardwareHref ||
            doctorPdOverviewHardwareHref ||
            doctorPrefillHardwareHref ||
            doctorDecodeHardwareHref) && (
            <div className="wt-doc-actions-footer" data-testid="doctor-actions-footer">
              {!embedded && (
                <div className="wt-doc-actions-primary">
                  <span className="wt-doc-actions-label">工作台流转</span>
                  <button
                    type="button"
                    className="wt-doc-compact-btn is-primary"
                    data-testid="doctor-send-to-calculator"
                    onClick={handleSendToCalculator}
                  >
                    {effectiveTopology === "pd" ? "核算 P/D 双池显存 →" : "核算显存 →"}
                  </button>
                  {effectiveTopology === "pd" ? (
                    <>
                      <button
                        type="button"
                        className="wt-doc-compact-btn"
                        data-testid="doctor-send-to-knobs"
                        onClick={() => handleSendToKnobs("prefill")}
                      >
                        带入 Prefill 调优开关 →
                      </button>
                      <button
                        type="button"
                        className="wt-doc-compact-btn"
                        data-testid="doctor-send-to-knobs-decode"
                        onClick={() => handleSendToKnobs("decode")}
                      >
                        带入 Decode 调优开关 →
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="wt-doc-compact-btn"
                      data-testid="doctor-send-to-knobs"
                      onClick={() => handleSendToKnobs("single")}
                    >
                      带入调优开关 →
                    </button>
                  )}
                </div>
              )}

              {(doctorHardwareHref ||
                doctorPdOverviewHardwareHref ||
                doctorPrefillHardwareHref ||
                doctorDecodeHardwareHref) && (
                <div className="wt-doc-actions-secondary">
                  <span className="wt-doc-actions-label">3D 硬件透视</span>
                  {doctorHardwareHref && (
                    <a
                      className="wt-doc-compact-btn"
                      data-testid="doctor-open-3d-sharding"
                      href={doctorHardwareHref}
                      style={{ textDecoration: "none" }}
                      onClick={inspectHardware}
                    >
                      在 3D 整机看权重切分 →
                    </a>
                  )}
                  {doctorPdOverviewHardwareHref && (
                    <a
                      className="wt-doc-compact-btn"
                      data-testid="doctor-open-3d-pd-overview"
                      href={doctorPdOverviewHardwareHref}
                      style={{ textDecoration: "none" }}
                      onClick={inspectHardware}
                    >
                      在 3D 看 PD 双池全景 →
                    </a>
                  )}
                  {doctorPrefillHardwareHref && (
                    <a
                      className="wt-doc-compact-btn"
                      data-testid="doctor-open-3d-prefill"
                      href={doctorPrefillHardwareHref}
                      style={{ textDecoration: "none" }}
                      onClick={inspectHardware}
                    >
                      P 池单机 3D →
                    </a>
                  )}
                  {doctorDecodeHardwareHref && (
                    <a
                      className="wt-doc-compact-btn"
                      data-testid="doctor-open-3d-decode"
                      href={doctorDecodeHardwareHref}
                      style={{ textDecoration: "none" }}
                      onClick={inspectHardware}
                    >
                      D 池单机 3D →
                    </a>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {effectiveMode === "full" && (
        <>
          <EffectiveRewritesTable rows={scopedRewrites} />
          <details className="wt-section wt-doc-collapsible" data-testid="doctor-insights-section">
            <summary className="wt-doc-collapsible-summary">
              <span className="wt-doc-collapsible-title">生效配置拆解</span>
              <span className="wt-doc-collapsible-summary-meta">{insightsSummaryLine}</span>
            </summary>
            <div className="wt-doc-collapsible-body">
              {effectiveTopology === "pd" && pdReport ? (
                <>
                  <InstanceInsightsCards report={pdReport.prefill} scopeTitle="Prefill" />
                  <InstanceInsightsCards report={pdReport.decode} scopeTitle="Decode" />
                </>
              ) : (
                singleReport && <InstanceInsightsCards report={singleReport} />
              )}
            </div>
          </details>
        </>
      )}
    </div>
  );
}
