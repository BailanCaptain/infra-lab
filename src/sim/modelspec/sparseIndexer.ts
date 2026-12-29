import { isV034OrMain, type RuleVersion } from "../rules/types";
import { indexerBytesPerTokenLayer } from "./analyze";
import type { AttentionSpec, ModelSpec, QuantPrecisionMap } from "./types";

/** Regular Lightning Indexer, excluding V4/conditional sources and the
 * GLM-Next pooled indexer. Their cache owners and gates differ. */
export function supportsSparseIndexer(spec: ModelSpec) {
  const attn = spec.layers.find((l) => l.attention.kind === "dsa")?.attention;
  return (
    !!attn &&
    !!attn.kvLoraRank &&
    !attn.v4 &&
    !attn.v41 &&
    attn.isKvSource === undefined &&
    (attn.indexKpool ?? 1) === 1
  );
}

type Tags = NonNullable<QuantPrecisionMap["sparseIndexer"]>[number];
/** ascend_config.py 4fdaeb39:1021-1028,1376-1390 and d9945916:1039-1046,1402-1416.
 * A3 supports NATIVE_INT8_SPARSE. An explicit rollback (e.g. FLOAT)
 * wins over a W8A8_DYNAMIC projection in the newer filter. */
function enabled(tags: Tags | undefined, recent: boolean) {
  const valid = (s?: string) =>
    s === "INT8_DYNAMIC" || s === "W8A8_MXFP8" || (recent && s === "W8A8_DYNAMIC");
  if (!tags) return false;
  return valid(tags.cache) || ((!recent || !tags.cache) && valid(tags.projection));
}
export interface IndexerLayout {
  owners: number;
  int8: number;
  reused: number;
  bytesPerToken: number;
  savedPerToken: number;
  basis: "model" | "recipe" | "unfiltered" | "unsupported";
}

export function resolveSparseIndexer(
  spec: ModelSpec,
  version: RuleVersion,
  a3: boolean,
  request: "int8" | undefined,
  precision?: QuantPrecisionMap,
): { spec: ModelSpec; layout?: IndexerLayout } {
  if (!supportsSparseIndexer(spec) || !a3) {
    if (!request) return { spec };
    return {
      spec,
      layout: { owners: 0, int8: 0, reused: 0, bytesPerToken: 0, savedPerToken: 0, basis: "unsupported" },
    };
  }
  const tags = precision?.sparseIndexer;
  const layout: IndexerLayout = {
    owners: 0,
    int8: 0,
    reused: 0,
    bytesPerToken: 0,
    savedPerToken: 0,
    basis: !request ? "model" : tags ? "recipe" : "unfiltered",
  };
  const layers = spec.layers.map((l) => {
    const a = l.attention;
    if (a.kind !== "dsa") return l;
    if (a.reusedIndexFrom !== undefined) {
      layout.reused++;
      return l;
    }
    layout.owners++;
    const compressed = request ? !tags || enabled(tags[l.index], isV034OrMain(version)) : false;
    const attn: AttentionSpec = request
      ? {
          ...a,
          indexerKvDtype: compressed ? "int8" : "bfloat16",
          indexerKvElemBytes: compressed ? 1 : 2,
          indexerQuantEnabled: compressed,
        }
      : a;
    if (attn.indexerKvDtype === "int8" || (attn.indexerKvDtype === undefined && attn.indexerQuantEnabled))
      layout.int8++;
    const size = indexerBytesPerTokenLayer(attn);
    layout.bytesPerToken += size;
    layout.savedPerToken += (a.indexHeadDim ?? 128) * 2 - size;
    return request ? { ...l, attention: attn } : l;
  });
  return { spec: request ? { ...spec, layers } : spec, layout };
}
