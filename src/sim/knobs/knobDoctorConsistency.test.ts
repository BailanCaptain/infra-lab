import { describe, expect, it } from "vitest";
import { runSingleConfigDoctor } from "../doctor/configDoctor";
import type { CouplingCheckInput } from "../rules";
import {
  applyKnobFixAction,
  evaluateKnobRecipe,
  KNOB_RECIPE_PRESETS,
  type KnobSandboxContext,
  type KnobSelectionMap,
} from "./index";

function toDoctorModelTraits(ctx: KnobSandboxContext): Partial<CouplingCheckInput> {
  if (ctx.modelKind === "mla_moe" || ctx.modelKind === "engram_moe") {
    return { isMoe: true, useMla: true };
  }
  if (ctx.modelKind === "moe") {
    return { isMoe: true, useMla: false };
  }
  return { isMoe: false, useMla: false };
}

describe("KnobRadar -> ConfigDoctor cross-engine consistency guard", () => {
  it("every clean KNOB_RECIPE_PRESETS shell command passes ConfigDoctor with zero hard errors", () => {
    const cleanPresets = KNOB_RECIPE_PRESETS.filter((p) => p.id !== "preset-legacy-docs-minefield");
    expect(cleanPresets.length).toBeGreaterThanOrEqual(5);

    for (const preset of cleanPresets) {
      const knobRes = evaluateKnobRecipe(preset.context, preset.selections);
      expect(knobRes.blockers, `KnobRadar preset ${preset.id} should have zero blockers`).toHaveLength(0);

      const doctorRes = runSingleConfigDoctor(knobRes.shellCommand, {
        mode: "full",
        hardwareFamily: preset.context.soc,
        version: preset.context.version,
        modelTraitOverride: toDoctorModelTraits(preset.context),
      });

      expect(
        doctorRes.errors.map((e) => `${e.id}: ${e.title}`),
        `Preset ${preset.id} generated command failed ConfigDoctor:\n${knobRes.shellCommand}`,
      ).toEqual([]);
    }
  });

  it("repaired minefield preset converges to zero Knob blockers and zero ConfigDoctor hard errors", () => {
    const minefield = KNOB_RECIPE_PRESETS.find((p) => p.id === "preset-legacy-docs-minefield");
    expect(minefield).toBeDefined();
    if (!minefield) return;

    let ctx: KnobSandboxContext = { ...minefield.context, ppSize: minefield.context.ppSize ?? 1 };
    let sel: KnobSelectionMap = { ...minefield.selections };
    for (let step = 0; step < 50; step += 1) {
      const res = evaluateKnobRecipe(ctx, sel);
      const fixable = res.findings.find((f) => f.severity !== "synergy" && f.fixAction !== undefined);
      if (!fixable?.fixAction) break;
      const next = applyKnobFixAction(ctx, sel, fixable.fixAction);
      ctx = { ...next.context, ppSize: next.context.ppSize ?? 1 };
      sel = next.selections;
    }

    const converged = evaluateKnobRecipe(ctx, sel);
    expect(converged.blockers).toHaveLength(0);

    const doctorRes = runSingleConfigDoctor(converged.shellCommand, {
      mode: "full",
      hardwareFamily: ctx.soc,
      version: ctx.version,
      modelTraitOverride: toDoctorModelTraits(ctx),
    });
    expect(doctorRes.errors.map((e) => `${e.id}: ${e.title}`)).toEqual([]);
  });
});
