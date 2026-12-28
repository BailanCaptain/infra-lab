/**
 * Private historical A3 calibration & regression fixtures (Gate #4).
 *
 * ZERO registration in `manifest.json`, `catalog.ts`, UI pickers, or MCP.
 * Kept solely so historical A3 benchmark replays (`predict.ts`, `backtest.ts`,
 * `profileTransfer.ts`, `decodeTransfer.ts`, `directionalEvidence.ts`,
 * `startupEvidence.ts`, and `sparseIndexer.test.ts`) remain 100% bit-exact after
 * obsolete snapshots are hard-deleted from the public catalog.
 */

import { parseHfConfig } from "../../../modelspec/parseHfConfig";
import { expandTags, type SlimRecipe } from "../../../modelspec/slimRecipe";
import type { ModelSpec, QuantPrecisionMap } from "../../../modelspec/types";
import glm52Config from "./GLM-5.2.config.json";
import glm53Config from "./GLM-5.3.config.json";
import historicalModelslim from "./historicalModelslim.json";
import qwen34bConfig from "./Qwen3-4B.config.json";
import qwen3CoderConfig from "./Qwen3-Coder-30B-A3B-Instruct.config.json";
import qwen354bConfig from "./Qwen3.5-4B.config.json";
import qwen3635bConfig from "./Qwen3.6-35B-A3B.config.json";

export const CALIBRATION_CONFIGS = {
  "Qwen3-Coder-30B-A3B-Instruct": qwen3CoderConfig,
  "Qwen3-4B": qwen34bConfig,
  "Qwen3.5-4B": qwen354bConfig,
  "Qwen3.6-35B-A3B": qwen3635bConfig,
  "GLM-5.2": glm52Config,
  "GLM-5.3": glm53Config,
} as const;

export type CalibrationModelName = keyof typeof CALIBRATION_CONFIGS;

const CALIBRATION_CONFIG_LOOKUP: Readonly<Record<string, Record<string, unknown>>> = {
  "qwen3-coder-30b-a3b-instruct": qwen3CoderConfig,
  "qwen3-4b": qwen34bConfig,
  "qwen3.5-4b": qwen354bConfig,
  "qwen3.6-35b-a3b": qwen3635bConfig,
  "glm-5.2": glm52Config,
  "glm-5.3": glm53Config,
};

/** Resolve a historical calibration model by name/id, returning raw HF config or the input string for live catalog models. */
export function resolveCalibrationModelInput(modelName: string): string | Record<string, unknown> {
  const key = modelName.trim().toLowerCase();
  return CALIBRATION_CONFIG_LOOKUP[key] ?? modelName;
}

/** Resolve a historical GLM-5.2 / GLM-5.3 ModelSlim precision map for regression tests & startup evidence. */
export function getHistoricalModelslimFixture(
  modelId: "glm-5.2" | "glm-5.3",
  selector: { label?: string; revision?: string },
): {
  spec: ModelSpec;
  quantPrecisionMap: QuantPrecisionMap;
  revision: string;
  repo: string;
} {
  const rows = historicalModelslim as unknown as SlimRecipe[];
  const hit = rows.find(
    (r) =>
      r.model === modelId &&
      (selector.revision ? r.revision === selector.revision : r.label === selector.label),
  );
  if (!hit) {
    throw new Error(`Missing historical modelslim fixture for ${modelId} (${JSON.stringify(selector)})`);
  }
  const rawCfg = modelId === "glm-5.2" ? glm52Config : glm53Config;
  const spec = parseHfConfig(rawCfg, { id: modelId, name: modelId.toUpperCase() });
  const hint = expandTags(hit);
  return {
    spec,
    quantPrecisionMap: hint.precisionMap,
    revision: hit.revision,
    repo: hit.repo,
  };
}
