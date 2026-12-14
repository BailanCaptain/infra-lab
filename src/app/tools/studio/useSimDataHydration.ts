import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { ensureModelslimLoaded } from "../../../sim/modelspec/modelslim";
import { ensureCorpusLoaded } from "../../../sim/pareto/a3/corpus";
import { ensureForwardWindowsLoaded } from "../../../sim/pareto/a3/forwardWindows";
import { ensureKernelsLoaded } from "../../../sim/pareto/a3/kernels";
import {
  getSimJsonLoader,
  type SimDataLoadError,
  type SimDatasetId,
  type SimJsonLoader,
} from "../../../sim/shared/simJsonLoader";

export type StudioSimDatasetId = Exclude<SimDatasetId, "headers">;

export interface SimDataHydrationState {
  readonly ready: boolean;
  readonly loading: boolean;
  readonly error: SimDataLoadError | null;
  readonly version: string;
  readonly retry: () => void;
}

function ensureById(id: StudioSimDatasetId): Promise<unknown> {
  switch (id) {
    case "kernels":
      return ensureKernelsLoaded();
    case "corpus":
      return ensureCorpusLoaded();
    case "modelslim":
      return ensureModelslimLoaded();
    case "forwardWindows":
      return ensureForwardWindowsLoaded();
  }
}

function getLoader(id: StudioSimDatasetId): SimJsonLoader<unknown> {
  const loader = getSimJsonLoader(id);
  if (!loader) {
    throw Error(`未注册仿真数据集加载器：${id}`);
  }
  return loader;
}

function snapshotKey(ids: readonly StudioSimDatasetId[]): string {
  return ids
    .map((id) => {
      const loader = getLoader(id);
      const ready = loader.tryGet() !== null ? 1 : 0;
      const loading = loader.isLoading() ? 1 : 0;
      const hasErr = loader.getError() ? 1 : 0;
      return `${id}:${loader.getVersion()}:${ready}:${loading}:${hasErr}`;
    })
    .join("|");
}

export function useSimDataHydration(
  datasets: readonly StudioSimDatasetId[],
  options?: { readonly enabled?: boolean },
): SimDataHydrationState {
  const enabled = options?.enabled ?? true;
  const key = datasets.join(",");
  const stableIds = useMemo(() => (key ? (key.split(",") as StudioSimDatasetId[]) : []), [key]);

  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      const unsubs = stableIds.map((id) => getLoader(id).subscribe(onStoreChange));
      return () => {
        for (const unsub of unsubs) unsub();
      };
    },
    [stableIds],
  );

  const getSnapshot = useCallback(() => snapshotKey(stableIds), [stableIds]);
  const version = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    if (!enabled) return;
    for (const id of stableIds) {
      const loader = getLoader(id);
      if (loader.tryGet() === null && !loader.isLoading()) {
        void ensureById(id).catch(() => {});
      }
    }
  }, [enabled, stableIds]);

  const retry = useCallback(() => {
    for (const id of stableIds) {
      const loader = getLoader(id);
      if (loader.tryGet() === null) {
        void ensureById(id).catch(() => {});
      }
    }
  }, [stableIds]);

  let ready = true;
  let loading = false;
  let error: SimDataLoadError | null = null;
  for (const id of stableIds) {
    const loader = getLoader(id);
    const hydrated = loader.tryGet() !== null;
    if (!hydrated) {
      ready = false;
      if (loader.isLoading()) loading = true;
      const err = loader.getError();
      if (!error && err) error = err;
    }
  }

  return { ready, loading, error, version, retry };
}
