import type { mountDeploymentScene as MountDeploymentSceneFn } from "./mountDeploymentScene";

let resolvedFactory: typeof MountDeploymentSceneFn | null = null;
let inflightPromise: Promise<typeof MountDeploymentSceneFn> | null = null;
let loadFailed = false;

export function hasWebGL2Support(): boolean {
  return typeof window !== "undefined" && typeof window.WebGL2RenderingContext === "function";
}

export function isSaveDataActive(): boolean {
  if (typeof navigator === "undefined") return false;
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return Boolean(conn?.saveData);
}

export function getLoadedDeploymentScene(): typeof MountDeploymentSceneFn | null {
  return resolvedFactory;
}

export function hasDeploymentSceneLoadFailed(): boolean {
  return loadFailed;
}

/**
 * Load and cache the dynamic `mountDeploymentScene` chunk once per page lifetime.
 * Keeps `mountDeploymentScene-*.js` and `three-vendor` out of `InferenceWorkbench`'s
 * static chunk closure while allowing synchronous `useLayoutEffect` mounting once resolved.
 */
export function preloadDeploymentScene(): Promise<typeof MountDeploymentSceneFn> {
  if (resolvedFactory) return Promise.resolve(resolvedFactory);
  if (inflightPromise) return inflightPromise;
  inflightPromise = import("./mountDeploymentScene")
    .then((mod) => {
      resolvedFactory = mod.mountDeploymentScene;
      loadFailed = false;
      return mod.mountDeploymentScene;
    })
    .catch((error: unknown) => {
      inflightPromise = null;
      loadFailed = true;
      throw error;
    });
  return inflightPromise;
}
