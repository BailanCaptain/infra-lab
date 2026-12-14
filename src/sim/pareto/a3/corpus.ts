import {
  createSimJsonLoader,
  createSyncedObjectBinding,
  type SimJsonLoaderOptions,
} from "../../shared/simJsonLoader";
import {
  type BenchmarkCorpus,
  type BenchmarkSeries,
  type ExcludedReport,
  validateBenchmarks,
  type WindowReport,
} from "./benchmarks";
import type { Study } from "./studies";

export const EMPTY_CORPUS: BenchmarkCorpus = Object.freeze({
  schema: 1,
  sources: Object.freeze({}),
  series: Object.freeze([]) as unknown as BenchmarkSeries[],
  excluded: Object.freeze([]) as unknown as ExcludedReport[],
  studies: Object.freeze([]) as unknown as Study[],
  windows: Object.freeze([]) as unknown as WindowReport[],
});

const corpusAssetUrl = new URL("./public.json", import.meta.url);

export const corpusLoader = createSimJsonLoader<BenchmarkCorpus>("corpus", corpusAssetUrl, (raw) =>
  validateBenchmarks(raw),
);

export const ensureCorpusLoaded = (opts?: SimJsonLoaderOptions): Promise<BenchmarkCorpus> =>
  corpusLoader.ensureLoaded(opts);
export const isCorpusLoaded = (): boolean => corpusLoader.isLoaded();
export const tryGetCorpus = (opts?: SimJsonLoaderOptions): BenchmarkCorpus | null =>
  corpusLoader.tryGet(opts);
export const getCorpus = (opts?: SimJsonLoaderOptions): BenchmarkCorpus => corpusLoader.getOrThrow(opts);
export const getCorpusOrEmpty = (opts?: SimJsonLoaderOptions): BenchmarkCorpus =>
  corpusLoader.tryGet(opts) ?? EMPTY_CORPUS;

// Backward-compatible plain-object binding (structuredClone & Worker.postMessage safe)
// that hydrates synchronously in Node/Vitest and syncs in-place after ensureCorpusLoaded() in browsers.
export const corpus: BenchmarkCorpus = createSyncedObjectBinding(corpusLoader, () => getCorpusOrEmpty());
