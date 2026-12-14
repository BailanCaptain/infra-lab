import type { Configuration } from "./archive";
import { replayReadiness } from "./performance";
import { changePlan, solve } from "./plan";
import type { SizedRow } from "./sizing";

export function shapeName(
  r:
    | Pick<Extract<SizedRow, { mode: "mixed" }>, "mode" | "instances">
    | Pick<Extract<SizedRow, { mode: "pd" }>, "mode" | "P" | "D">,
) {
  return r.mode === "mixed" ? `${r.instances} 副本` : `${r.P}P + ${r.D}D`;
}

/** Rebuild the real plan before committing the two coupled state changes.
 * Preserve all non-sizing choices, including version and weight binding. */
export function sizingPlan({ m, s, w }: Configuration, row: SizedRow) {
  if (!row.fits || s.split !== (row.mode === "pd") || row.nodes > w.budget)
    throw Error("配置或目标已变更，请重新推算");
  const patch =
    row.mode === "mixed"
      ? { instanceCount: row.instances }
      : { instanceCount: row.P, decode: { ...s.decode, instanceCount: row.D } };
  const next = changePlan(s, patch);
  const load = { ...w, concurrency: row.concurrency };
  const out = solve(m, next, load.isolated);
  const error = replayReadiness(m, load, out).error;
  if (error) throw Error(error);
  if (out.cards !== row.cards || out.nodes !== row.nodes) throw Error("推算布局与实际排卡不一致，请重新推算");
  return { patch, load };
}
