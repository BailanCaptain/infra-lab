import type { Model } from "../../../sim/modelspec/catalog";
import { EXTENDED_MODEL_PRESETS } from "../../../sim/modelspec/modelResolution";
import {
  buildHardwareDeployHrefV2,
  buildOverlayV2FromPdReport,
  buildOverlayV2FromSinglePlan,
  type DeployOverlayModelKey,
  MAX_DEPLOY_OVERLAY_RANKS,
} from "../../model/hardwareDeployOverlay";
import { serializeCustomModelForShare } from "../workbenchHandoff";
import type { Workload } from "./performance";
import type { Plan, Solution } from "./plan";
import { planParams } from "./route";

export function hardwareDeployment(m: Model, s: Plan, out: Solution, pool: number, w?: Workload) {
  if (out.plans.some((p) => p.fourQuestions.q2Capacity.currentTotalCards > MAX_DEPLOY_OVERLAY_RANKS))
    return null;
  const modelKey: DeployOverlayModelKey =
    EXTENDED_MODEL_PRESETS.find((p) => p.id === m.id)?.overlayModelKey ??
    (m.spec.layers.some((l) => l.attention.kind === "linear_kda")
      ? "custom-kda"
      : m.spec.layers.some((l) => l.attention.kvLoraRank)
        ? "custom-mla"
        : m.moe
          ? "custom-moe"
          : "custom-dense");
  const options = {
    modelKey,
    modelDisplayName: m.name,
    calc: { ...s, pcp: s.pcpSize, dcp: s.dcpSize, dpLocal: s.dpLocalSize },
    visibleDevices: out.plans[0]!.placement.order,
    prefillVisibleDevices: out.plans[0]!.placement.order,
    decodeVisibleDevices: out.plans[1]?.placement.order,
  };
  const payload = out.pd
    ? buildOverlayV2FromPdReport(out.pd, options)
    : buildOverlayV2FromSinglePlan(out.plans[0]!, options);
  const custom = m.source.compactConfigJson ? serializeCustomModelForShare(m.source.compactConfigJson) : null;
  const link = buildHardwareDeployHrefV2(payload, undefined, custom?.ok ? custom.compact : null);
  const params = new URLSearchParams(link.split("?")[1]);
  if (out.pd) {
    params.set("pool", pool ? "decode" : "prefill");
    // The native viewer derives the hardware model from the chosen pool.
    if (pool && s.decode.cardId !== s.cardId) params.delete("model");
  }
  try {
    const restore = planParams(m, s, w);
    restore.delete("customModel");
    if (pool) restore.set("pool", "decode");
    params.set(
      "studio",
      (m.quant && m.quant.kind !== "modelscope") || s.draft ? "local=1" : restore.toString(),
    );
  } catch {
    params.set("studio", "local=1");
  }
  const rawLevel = params.get("level");
  const macro: "pd-overview" | "cluster" | null =
    rawLevel === "pd-overview" || rawLevel === "cluster" ? rawLevel : null;
  const href = "#/hardware?" + params;
  params.set("level", "2");
  return { href, params, macro };
}
