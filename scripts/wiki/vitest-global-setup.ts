import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildReaderVirtualArtifacts } from "./reader-plugin";
import {
  computeReaderVirtualCacheKey,
  readPrewarmedReaderCache,
  VITEST_READER_CACHE_VERSION,
  writePrewarmedReaderCache,
} from "./vitest-reader-cache";

const REPO_ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));

interface VitestGlobalSetupProject {
  readonly globalConfig?: { readonly watch?: boolean };
}

export async function setup(project?: VitestGlobalSetupProject): Promise<void> {
  if (project?.globalConfig?.watch) {
    process.env.INFRA_LAB_VITEST_WATCH = "1";
    delete process.env.INFRA_LAB_VITEST_READER_CACHE_KEY;
    return;
  }
  delete process.env.INFRA_LAB_VITEST_WATCH;

  const cacheKey = await computeReaderVirtualCacheKey(REPO_ROOT);
  const existing = await readPrewarmedReaderCache(REPO_ROOT, cacheKey);
  if (!existing) {
    const built = await buildReaderVirtualArtifacts(REPO_ROOT, {
      isBuild: false,
      snapshotOpts: { persistCache: false, bypassDiskCache: true },
    });
    await writePrewarmedReaderCache(REPO_ROOT, {
      version: VITEST_READER_CACHE_VERSION,
      cacheKey,
      root: REPO_ROOT,
      revision: built.revision,
      snapshotModuleCode: built.snapshotModuleCode,
      routesModuleCode: built.routesModuleCode,
      homeDirectoryMetaCode: built.homeDirectoryMetaCode,
      constellationLayoutCode: built.constellationLayoutCode,
      pages: built.pages,
      diagrams: built.diagrams,
      searchIndex: built.searchIndex,
      searchIndexJson: built.searchIndexJson,
      tier0Module: built.tier0Module,
      tier0Json: built.tier0Json,
      shardModules: built.shardModules,
      shardJsons: built.shardJsons,
      graph: built.graph,
      graphJson: built.graphJson,
      lockedEvidence: built.lockedEvidence,
    });
  }
  process.env.INFRA_LAB_VITEST_READER_CACHE_KEY = cacheKey;
}
