import { ArrowUpRight, BookOpenText, CheckCircle2, Info, Sparkles, Wrench } from "lucide-react";
import { useMemo } from "react";
import { useInRouterContext, useNavigate, useSearchParams } from "react-router";
import { getCatalogModel, type Model } from "../../../sim/modelspec/catalog";
import type { PoolDeployInput } from "../../../sim/modelspec/pdDeployCalculator";
import {
  type ClockRulerRecommendation,
  type ClockSupportDiagnosis,
  diagnoseClockSupport,
} from "../../../sim/pareto/a3/clockSupport";
import { modelEvidence, publicModelName } from "../../../sim/pareto/a3/evidence";
import { preserveWikiBackParams } from "../workbenchHandoff";
import { type Demand, defaultLoad, replayBlocker, replayReadiness, type Workload } from "./performance";
import { asPool, changePlan, type Plan, type Solution, solve, starter } from "./plan";

export interface ReplayBlockedCardProps {
  m: Model;
  s: Plan;
  w: Workload;
  out: Solution;
  result: Demand;
  block: string;
  change: (patch: Partial<Plan>) => void;
  openEvidence?: (() => void) | undefined;
}

export interface PoolClockDiagnosis {
  pool: "实例" | "Prefill" | "Decode";
  index: number;
  diagnosis: ClockSupportDiagnosis;
}

export interface VerifiedQuickFix {
  id: string;
  label: string;
  description: string;
  patch: Partial<Plan>;
  strict: boolean;
  pass: boolean;
}

export function diagnosePools(out: Solution): PoolClockDiagnosis[] {
  const found: PoolClockDiagnosis[] = [];
  for (let i = 0; i < out.plans.length; i++) {
    const diagnosis = diagnoseClockSupport(out.plans[i]!);
    if (diagnosis) {
      found.push({
        pool: out.pd ? (i === 0 ? "Prefill" : "Decode") : "实例",
        index: i,
        diagnosis,
      });
    }
  }
  return found;
}

export function firstClockDiagnosis(out: Solution): ClockSupportDiagnosis | null {
  return diagnosePools(out)[0]?.diagnosis ?? null;
}

function largestValidSingleNodeTp(m: Model, preferred = 16): number {
  const full = m.spec.layers.find((l) => l.attention.kind !== "linear_kda")?.attention;
  const options = [16, 8, 4, 2, 1].filter((tp) => !full || full.numHeads % tp === 0);
  if (options.includes(preferred)) return preferred;
  return options[0] ?? 1;
}

function assignPoolField<K extends keyof PoolDeployInput>(
  target: PoolDeployInput,
  key: K,
  value: PoolDeployInput[K],
): void {
  target[key] = value;
}

function mergePlanPatches(s: Plan, patches: readonly Partial<Plan>[]): Partial<Plan> {
  let merged: Partial<Plan> = {};
  let decodePatch: PoolDeployInput | null = null;
  for (const p of patches) {
    const { decode, ...rest } = p;
    merged = { ...merged, ...rest };
    if (decode) {
      const nextDecode: PoolDeployInput = { ...(decodePatch ?? s.decode) };
      for (const key of Object.keys(decode) as Array<keyof PoolDeployInput>) {
        if (!Object.is(decode[key], s.decode[key])) {
          assignPoolField(nextDecode, key, decode[key]);
        }
      }
      decodePatch = nextDecode;
    }
  }
  if (decodePatch && s.split) {
    merged = { ...merged, decode: decodePatch };
  }
  return merged;
}

type PoolFixPatch = Partial<
  Pick<
    PoolDeployInput,
    | "cardId"
    | "weightPrecision"
    | "activationDtype"
    | "kvCacheDtype"
    | "tpSize"
    | "dpSize"
    | "ppSize"
    | "pcpSize"
    | "dcpSize"
    | "enableEp"
    | "enableSharedExpertDp"
    | "numSpecTokens"
    | "speculativeConfig"
  >
>;

function patchPools(
  s: Plan,
  out: Solution,
  build: (side: PoolDeployInput, plan: Solution["plans"][number], idx: number) => PoolFixPatch | null,
): Partial<Plan> | null {
  const p0 = build(asPool(s), out.plans[0]!, 0);
  const p1 = s.split && out.plans[1] ? build(s.decode, out.plans[1], 1) : null;
  if (!p0 && !p1) return null;
  return {
    ...(p0 ?? {}),
    ...(p1 && s.split ? { decode: { ...s.decode, ...p1 } } : {}),
  };
}

export function resolveVerifiedQuickFixes(m: Model, s: Plan, out: Solution): VerifiedQuickFix[] {
  const poolDiags = diagnosePools(out);
  if (poolDiags.some((d) => d.diagnosis.missingMechanisms.length > 0)) return [];

  const boundPrecision = m.source.quantPrecisionMap ? m.source.quantHint?.suggestedPrecision : undefined;
  const baseStarter = starter(m);
  const bestTp = largestValidSingleNodeTp(m, 16);

  const atomics: { id: string; tag: string; label: string; description: string; patch: Partial<Plan> }[] = [];

  if (out.pd && out.pd.connector !== "MooncakeConnectorV1") {
    atomics.push({
      id: "connector",
      tag: "切回 Mooncake V1",
      label: "切回 Mooncake V1 冷拉取",
      description: "将 P/D 传输连接器改为 MooncakeConnectorV1 以启用分池算子回放。",
      patch: { connector: "MooncakeConnectorV1" },
    });
  }

  const cardPatch = patchPools(s, out, (_side, plan) =>
    plan.card.id !== "a3-die64g" ? { cardId: "a3-die64g" } : null,
  );
  if (cardPatch) {
    atomics.push({
      id: "switch_a3",
      tag: "切至 Atlas A3",
      label: "切换至 Atlas A3 试算",
      description: "将阻塞池的目标硬件切为 Atlas A3（64 GiB/Die）。",
      patch: cardPatch,
    });
  }

  const ppCpPatch = patchPools(s, out, (_side, plan) =>
    plan.inputSummary.ppSize !== 1 || plan.inputSummary.pcpSize !== 1 || plan.inputSummary.dcpSize !== 1
      ? { ppSize: 1, pcpSize: 1, dcpSize: 1 }
      : null,
  );
  if (ppCpPatch) {
    atomics.push({
      id: "clear_pp_cp",
      tag: "重置 PP/PCP/DCP=1",
      label: "重置为 PP=1 / PCP=1 / DCP=1",
      description: "清除流水线与上下文并行，恢复单机连续批处理调度。",
      patch: ppCpPatch,
    });
  }

  const specPatch = patchPools(s, out, (side, plan) =>
    plan.inputSummary.numSpecTokens ||
    plan.weightAnatomy.specDraftBytes ||
    side.numSpecTokens ||
    side.speculativeConfig
      ? { numSpecTokens: 0, speculativeConfig: undefined }
      : null,
  );
  if (specPatch || s.draft) {
    atomics.push({
      id: "disable_speculation",
      tag: "关闭投机解码",
      label: "关闭投机解码试算",
      description: "临时关闭草稿解码，先查看主干模型在 A3 上的基线算子回放。",
      patch: { ...(specPatch ?? {}), draft: undefined },
    });
  }

  const sharedDpPatch = patchPools(s, out, (_side, plan) =>
    plan.inputSummary.enableSharedExpertDp && plan.inputSummary.dpSize > 1
      ? { enableSharedExpertDp: undefined }
      : null,
  );
  if (sharedDpPatch) {
    atomics.push({
      id: "disable_shared_expert_dp",
      tag: "关共享专家 DP",
      label: "关闭共享专家 DP",
      description: "改为按 TP 切分共享专家权重即可继续回放。",
      patch: sharedDpPatch,
    });
  }

  const precisionPatch = patchPools(s, out, (side, plan) => {
    const x = plan.inputSummary;
    const mismatchBound = Boolean(boundPrecision && !plan.quantPrecisionMap);
    const badPrecision =
      !["bf16", "w8a8", "w8a8_dynamic", "w4a8"].includes(x.weightPrecision) ||
      x.activationDtype === "float16" ||
      x.kvCacheDtype === "mxfp8";
    if (!mismatchBound && !badPrecision) return null;
    const targetPrecision = boundPrecision ?? (m.moe ? "w8a8_dynamic" : "bf16");
    return {
      weightPrecision: targetPrecision,
      activationDtype: undefined,
      kvCacheDtype: side.kvCacheDtype === "mxfp8" ? "auto" : side.kvCacheDtype,
    };
  });
  if (precisionPatch) {
    const targetLabel = boundPrecision
      ? boundPrecision.toUpperCase()
      : m.moe
        ? "W8A8 + BF16 激活"
        : "BF16 权重与激活";
    atomics.push({
      id: "fix_precision",
      tag: boundPrecision ? `切回已绑定 ${targetLabel}` : `切至 ${targetLabel}`,
      label: boundPrecision ? `切回已绑定精度（${targetLabel}）` : `切至 ${targetLabel}`,
      description: "恢复到 A3 算子库完整支持且与权重一致的精度组合。",
      patch: precisionPatch,
    });
  }

  const needsTopologyFix = (plan: Solution["plans"][number]) => {
    const x = plan.inputSummary;
    const world = x.tpSize * x.dpSize;
    return (
      plan.placement.nodes !== 1 ||
      world > 16 ||
      ![1, 2, 4, 8, 16].includes(x.tpSize) ||
      ![1, 2, 4, 8, 16].includes(world)
    );
  };

  const singleNodeKeepPatch = patchPools(s, out, (side, plan) => {
    if (!needsTopologyFix(plan)) return null;
    const x = plan.inputSummary;
    const tp = [1, 2, 4, 8, 16].includes(x.tpSize) ? x.tpSize : largestValidSingleNodeTp(m, x.tpSize);
    const useStarterLayout =
      baseStarter.tpSize * baseStarter.dpSize <= 16 &&
      baseStarter.ppSize === 1 &&
      side.weightPrecision === baseStarter.weightPrecision;
    const nextTp = useStarterLayout && tp < baseStarter.tpSize ? baseStarter.tpSize : tp;
    const nextDp = useStarterLayout && nextTp === baseStarter.tpSize ? baseStarter.dpSize : 1;
    return {
      tpSize: nextTp,
      dpSize: nextDp,
      ppSize: 1,
      pcpSize: 1,
      dcpSize: 1,
      enableEp: m.moe && nextTp * nextDp > 1,
    };
  });
  if (singleNodeKeepPatch) {
    atomics.push({
      id: "single_node_keep",
      tag: "缩至单机 16 Die 内",
      label: "保持当前精度 · 缩至单机回放",
      description: "保持当前精度，将并行拓扑收缩到单台 Atlas A3（≤16 Die）与 2 的幂通信组。",
      patch: singleNodeKeepPatch,
    });
  }

  const canTryW4A8 = !boundPrecision || boundPrecision === "w4a8";
  const singleNodeW4Patch = canTryW4A8
    ? patchPools(s, out, (side, plan) => {
        if (!needsTopologyFix(plan)) return null;
        if (side.weightPrecision === "w4a8") return null;
        return {
          weightPrecision: "w4a8",
          activationDtype: undefined,
          kvCacheDtype: side.kvCacheDtype === "mxfp8" ? "auto" : side.kvCacheDtype,
          tpSize: bestTp,
          dpSize: 1,
          ppSize: 1,
          pcpSize: 1,
          dcpSize: 1,
          enableEp: m.moe && bestTp > 1,
        };
      })
    : null;
  if (singleNodeW4Patch) {
    atomics.push({
      id: "single_node_w4a8",
      tag: `切为 W4A8 单机 TP${bestTp}`,
      label: `切为 W4A8 · 单机 ${bestTp} Die`,
      description: `改用 W4A8 并收缩为 TP=${bestTp}、DP=1（1 台 A3）后即可单机回放。`,
      patch: singleNodeW4Patch,
    });
  }

  const verify = (item: {
    id: string;
    label: string;
    description: string;
    patch: Partial<Plan>;
  }): VerifiedQuickFix | null => {
    const nextPlan = changePlan(s, item.patch);
    const nextOut = solve(m, nextPlan);
    if (nextOut.verdict === "blocked") return null;
    if (replayBlocker(m, nextOut, true)) return null;
    return {
      ...item,
      strict: !replayBlocker(m, nextOut, false),
      pass: nextOut.verdict === "pass",
    };
  };

  const verifiedAtomics: VerifiedQuickFix[] = [];
  for (const item of atomics) {
    const ok = verify(item);
    if (ok) verifiedAtomics.push(ok);
  }

  if (verifiedAtomics.length > 0) {
    return verifiedAtomics
      .sort((a, b) => Number(b.strict) - Number(a.strict) || Number(b.pass) - Number(a.pass))
      .slice(0, 3);
  }

  // No single atomic patch clears every blocker (e.g. A2 + PP2, or A2 + multi-node):
  // verify combined patches (keeping current precision first, then W4A8 fallback).
  const keepComboItems = atomics.filter((a) => a.id !== "single_node_w4a8");
  const w4ComboItems = atomics.filter((a) => a.id !== "single_node_keep");
  const combos: VerifiedQuickFix[] = [];
  if (keepComboItems.length > 1) {
    const ok = verify({
      id: "combined_keep",
      label: `一键修正并回放（${keepComboItems.map((a) => a.tag).join(" + ")}）`,
      description: "同时修正多项配置限制，直接满足 Atlas A3 算子回放准入条件。",
      patch: mergePlanPatches(
        s,
        keepComboItems.map((a) => a.patch),
      ),
    });
    if (ok) combos.push(ok);
  }
  if (w4ComboItems.length > 1 && singleNodeW4Patch) {
    const ok = verify({
      id: "combined_w4a8",
      label: `一键修正并回放（${w4ComboItems.map((a) => a.tag).join(" + ")}）`,
      description: "同时修正多项限制并切为 W4A8 单机拓扑，满足 Atlas A3 算子回放准入条件。",
      patch: mergePlanPatches(
        s,
        w4ComboItems.map((a) => a.patch),
      ),
    });
    if (ok) combos.push(ok);
  }
  return combos
    .sort((a, b) => Number(b.strict) - Number(a.strict) || Number(b.pass) - Number(a.pass))
    .slice(0, 2);
}

export function buildRulerSearch(rulerId: string, w: Workload, preserve?: URLSearchParams): string {
  const next = new URLSearchParams();
  next.set("view", "performance");
  next.set("analysis", "replay");
  next.set("preset", rulerId);
  preserveWikiBackParams(next, preserve);

  let effectiveLoad: Workload = { ...w };
  const target = getCatalogModel(rulerId);
  if (target) {
    const basePlan = starter(target);
    const needed = w.input + w.output;
    if (needed > basePlan.maxModelLen) {
      const raisedLen = Math.min(target.spec.maxPosition, 1_048_576, needed);
      const raisedPlan = changePlan(basePlan, { maxModelLen: raisedLen });
      const raisedOut = solve(target, raisedPlan);
      if (raisedLen >= needed && !replayReadiness(target, effectiveLoad, raisedOut, true).error) {
        if (raisedLen !== basePlan.maxModelLen) next.set("maxLen", String(raisedLen));
      } else {
        const baseOut = solve(target, basePlan);
        const cap = basePlan.maxModelLen;
        const scaledOut = Math.max(1, Math.min(w.output, Math.floor(cap / 4)));
        const scaledIn = Math.max(1, Math.min(w.input, cap - scaledOut));
        const fitted: Workload = { ...w, input: scaledIn, output: scaledOut };
        if (!replayReadiness(target, fitted, baseOut, true).error) {
          effectiveLoad = fitted;
        } else if (!replayReadiness(target, defaultLoad, baseOut, true).error) {
          effectiveLoad = { ...defaultLoad };
        }
      }
    } else {
      const baseOut = solve(target, basePlan);
      if (
        replayReadiness(target, effectiveLoad, baseOut, true).error &&
        !replayReadiness(target, defaultLoad, baseOut, true).error
      ) {
        effectiveLoad = { ...defaultLoad };
      }
    }
  }

  for (const [key, value] of Object.entries(effectiveLoad)) {
    if (value !== defaultLoad[key as keyof Workload]) next.set(`load.${key}`, String(value));
  }
  return next.toString();
}

function RouterRulerGrid({ rulers, w }: { rulers: readonly ClockRulerRecommendation[]; w: Workload }) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  return (
    <div className="pf-blocked-rulers">
      {rulers.map((r) => (
        <button
          key={r.id}
          type="button"
          className="pf-ruler-btn"
          onClick={() =>
            navigate({ pathname: "/tools", search: `?${buildRulerSearch(r.id, w, searchParams)}` })
          }
        >
          <span>
            <strong>{r.name}</strong>
            <ArrowUpRight />
          </span>
          <small>{r.reason}</small>
        </button>
      ))}
    </div>
  );
}

function StaticRulerGrid({ rulers, w }: { rulers: readonly ClockRulerRecommendation[]; w: Workload }) {
  return (
    <div className="pf-blocked-rulers">
      {rulers.map((r) => (
        <a key={r.id} className="pf-ruler-btn" href={`#/tools?${buildRulerSearch(r.id, w)}`}>
          <span>
            <strong>{r.name}</strong>
            <ArrowUpRight />
          </span>
          <small>{r.reason}</small>
        </a>
      ))}
    </div>
  );
}

function evidenceButtonLabel(pubName: string | undefined, directA3: number, relatedA3: number): string {
  const hasDirectDeviceSteps = pubName === "DeepSeek-V4.1-Flash" || pubName === "GLM-5.3-Flash";
  const hasRelatedDeviceSteps = pubName === "DeepSeek-V4.1-Flash-1017";
  if (hasDirectDeviceSteps) return "查看本模型公开实测与设备步时";
  if (hasRelatedDeviceSteps) {
    return directA3 > 0
      ? `查看本模型 A3 实测（${directA3} 条）与同架构基线步时`
      : "查看同架构基线实测与设备步时";
  }
  if (directA3 > 0 && relatedA3 > 0) {
    return `查看本模型 A3 实测（${directA3} 条，另含同系列 ${relatedA3} 条）`;
  }
  if (directA3 > 0) return `查看本模型公开实测（${directA3} 条 A3 数据）`;
  if (relatedA3 > 0) return `查看同系列公开实测对照（${relatedA3} 条 A3 数据）`;
  return "查看公开实测记录";
}

export function ReplayBlockedCard({
  m,
  s,
  w,
  out,
  result,
  block,
  change,
  openEvidence,
}: ReplayBlockedCardProps) {
  const inRouter = useInRouterContext();
  const poolDiags = useMemo(() => diagnosePools(out), [out]);
  const primaryPoolDiag = poolDiags[0] ?? null;
  const diagnosis = primaryPoolDiag?.diagnosis ?? null;
  const blockMatchesClock = diagnosis?.summary === block;
  const headline =
    blockMatchesClock && diagnosis
      ? s.split && primaryPoolDiag
        ? `${primaryPoolDiag.pool} 池：${diagnosis.headline}`
        : diagnosis.headline
      : block;

  const proof = modelEvidence(m);
  const pubName = publicModelName(m);
  const hasEvidence =
    proof.available ||
    result.references.length > 0 ||
    result.studies.length > 0 ||
    result.windows.length > 0 ||
    result.excluded.length > 0;
  const evidenceLabel = evidenceButtonLabel(pubName, proof.a3.points, proof.a3.related);

  const quickFixes = useMemo(() => resolveVerifiedQuickFixes(m, s, out), [m, s, out]);
  const rulers = (diagnosis?.rulerModels ?? []).filter((r) => r.id !== m.id && !!getCatalogModel(r.id));
  const showRulers =
    rulers.length > 0 &&
    (!diagnosis ||
      diagnosis.category === "architecture" ||
      diagnosis.missingMechanisms.length > 0 ||
      quickFixes.length === 0);

  return (
    <section className="pf-blocked" aria-label="A3 算子回放不可用说明">
      <div className="pf-blocked-head">
        <Info className="pf-blocked-icon" />
        <div>
          <strong>{headline}</strong>
          <p className="pf-blocked-desc">
            A3 算子回放基于单台 Atlas A3 的实测算子微基准与连续批处理调度器，逐请求估算 TTFT、TPOT、KV
            抢占与单步算子构成；遇到尚未标定的机制时不强行拼凑总时延。
          </p>
        </div>
      </div>

      {diagnosis && (diagnosis.missingMechanisms.length > 0 || diagnosis.coveredBackbone.length > 0) && (
        <div className="pf-blocked-grid">
          {diagnosis.missingMechanisms.length > 0 && (
            <div className="pf-blocked-col" data-kind="missing">
              <h4>当前模型触发的未覆盖机制</h4>
              <ul className="pf-blocked-list">
                {diagnosis.missingMechanisms.map((item) => (
                  <li key={item.id}>
                    <strong>{item.label}</strong>
                    <span>{item.detail}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {diagnosis.coveredBackbone.length > 0 && (
            <div className="pf-blocked-col" data-kind="covered">
              <h4>算子库已覆盖的主干部分</h4>
              <ul className="pf-blocked-tags">
                {diagnosis.coveredBackbone.map((item) => (
                  <li key={item}>
                    <CheckCircle2 />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {(hasEvidence && openEvidence) || quickFixes.length > 0 ? (
        <div className="pf-blocked-actions">
          {hasEvidence && openEvidence && (
            <button type="button" className="mc-primary" onClick={openEvidence}>
              <BookOpenText />
              {evidenceLabel}
              <ArrowUpRight />
            </button>
          )}
          {quickFixes.map((fix) => (
            <button
              key={fix.id}
              type="button"
              className="mc-btn"
              title={fix.description}
              onClick={() => change(fix.patch)}
            >
              <Wrench />
              {fix.label}
            </button>
          ))}
        </div>
      ) : null}

      {showRulers && (
        <div className="pf-blocked-preview">
          <div className="pf-blocked-preview-head">
            <Sparkles />
            <span>
              想直接查看 A3 算子回放图表？可切换同量级已支持标尺模型体验（浏览器后退可返回当前方案）
            </span>
          </div>
          {inRouter ? <RouterRulerGrid rulers={rulers} w={w} /> : <StaticRulerGrid rulers={rulers} w={w} />}
        </div>
      )}
    </section>
  );
}
