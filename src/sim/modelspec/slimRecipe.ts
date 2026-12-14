import type { QuantDescriptionHint } from "./modelResolution";
import type { QuantLayerPrecisionEntry, QuantPrecisionMap } from "./types";

/** Only public, typed layout metadata is shipped. Expert counts are kept
 * exactly, even when thousands of keys share the same precision. */
export interface SlimPin {
  model: string;
  label: string;
  repo: string;
  revision: string;
  configSha256: string;
  descriptionSha256: string;
  legacyIndex?: boolean;
}
export interface SlimEvidence {
  headerSha256: string;
  indexSha256: string;
  files: number;
  tensors: number;
  weights: number;
  /** Sum over the single owner of every indexed tensor, excluding headers. */
  tensorBytes: number;
  indexBytes: number;
  /** Bytes present in the shards and index map but outside metadata.total_size. */
  extra?: { kind: "rot" | "engram"; bytes: number };
  /** Keys also seen outside their index owners. Values have not been compared. */
  duplicateKeys?: string[];
}
export interface SlimRecipe extends SlimPin, SlimEvidence {
  baseRevision: string;
  hint: Omit<QuantDescriptionHint, "precisionMap">;
  summary: Omit<QuantPrecisionMap, "layers">;
  layerOrder: number[];
  patterns: Omit<QuantLayerPrecisionEntry, "layerIndex">[];
}

export function expandTags(entry: SlimRecipe): QuantDescriptionHint & { precisionMap: QuantPrecisionMap } {
  const layers: Record<number, QuantLayerPrecisionEntry> = {};
  for (const [index, kind] of entry.layerOrder.entries()) {
    const tags = entry.patterns[kind];
    if (!tags) throw Error("量化权重缺少层级映射 " + index);
    layers[index] = { ...tags, layerIndex: index };
  }
  return { ...entry.hint, precisionMap: { ...entry.summary, layers } };
}
export function compressTags(full: QuantDescriptionHint) {
  const { precisionMap, ...hint } = full;
  if (!precisionMap) throw Error("缺少量化精度映射");
  const { layers, ...summary } = precisionMap;
  const patterns: SlimRecipe["patterns"] = [];
  const order = new Map<string, number>();
  const layerOrder: number[] = [];
  for (let i = 0; i < summary.mappedLayerCount; i++) {
    const layer = layers[i];
    if (!layer || layer.layerIndex !== i) throw Error("量化层编号不连续 " + i);
    const { layerIndex: _, ...tags } = layer;
    const key = JSON.stringify(tags);
    const type = order.get(key) ?? patterns.length;
    if (type === patterns.length) {
      patterns.push(tags);
      order.set(key, type);
    }
    layerOrder.push(type);
  }
  return { hint, summary, patterns, layerOrder };
}
