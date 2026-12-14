# Performance Optimization Architecture & Benchmarks (v0.2 Delivered)

This document records the v0.2 performance architecture delivered atop the v0.1 open-source baseline, covering bundle deduplication, two-tier Web Worker search, React/WebGL rendering isolation, 3D Draco asset compression, and local `server/` async incremental caching.

## 1. Studio Web Worker Deduplication, Lazy Dataset Hydration & Route Splitting

- **Delivered Architecture**:
  - **Pure Module Decoupling**: Extracted pure SHA-256 (`src/sim/shared/sha256.ts`), public model identity (`src/sim/modelspec/publicIdentity.ts`), workload predicates (`src/app/tools/studio/workload.ts`), portable deploy packing (`deployPack.ts`), and `./plan`-free measurement reconciliation (`measurementCore.ts`), eliminating ~1.79 MB of transitive side-effect imports from measurement parsing.
  - **Single Worker Entry + Dynamic Sub-Chunks**: Consolidated `search.worker.ts`, `experiment.worker.ts`, `measurement.worker.ts`, and `traffic.worker.ts` into `src/app/tools/studio/studio.worker.ts` (`~1.2 KB`), dynamically loading `studioImportTasks.ts` (`~0.4 KB` for measurement/traffic parsing) or `studioComputeTasks.ts` (`~1.45 MB` shared once across search and replay), backed by controller-scoped warm leases (`studioWorkerClient.ts`) with idle auto-eviction.
  - **On-Demand Single-Copy JSON Hydration**: Moved `kernels.json`, `public.json`, `modelslim.json`, and `forwardWindows.json` out of JS bundles into content-hashed `dist/assets/*.json` loaded on demand via `src/sim/shared/simJsonLoader.ts` (Singleflight + `CacheStorage` persistence + Node `file:` sync/async fallback for CLI and Vitest).
  - **Standalone Diagnostic Shell**: Deep-links to `?tab=doctor|troubleshoot|knobs|wargame` mount `src/app/tools/StandaloneDiagnosticShell.tsx` (`~10.1 KB`), deferring the ~1.67 MB `Studio` bundle until the user upgrades into full Studio views.
- **Measured Impact**: Studio worker JS dropped from **6.34 MB raw (1.72 MB gz)** to **1.48 MB raw (405 KB gz)** (**`-77%`**), with zero duplicated large JSON tables.

## 2. Two-Tier Sharded Wiki Search & Web Worker Offloading

- **Delivered Architecture**:
  - **Zero-Recall-Loss Two-Tier Index (`src/content/wiki/tiered-index.ts`)**: Replaced the monolithic 6.70 MB `dist/wiki-search/index-<rev>.json` with a self-contained **Tier-0 anchor index** (`tier0-<rev>.json`, **`~173 KB` raw / `~76 KB` gz**) plus **64 FNV-1a delta-varint body shards** (`shard-00..3f-<rev>.json`, **`~30–36 KB` raw** each). Preserves 100% of CJK bigrams (including `df=1` technical terms) and all CLI/env/knob identifiers (`0.00%` score/rank difference across the 189+ engineering evaluation suite, sharing `src/content/wiki/search-core.ts` with `pnpm wiki:find` and `pnpm wiki:mcp`).
  - **Dedicated Search Worker & `QuickSearch` Decoupling**: Moved index decoding and BM25F scoring into `src/content/wiki/search.worker.ts` (`~29 KB` raw, **0 ms** main-thread blocking) with a 50 ms coalescing grace window, and decoupled `QuickSearch.tsx` from static `sim-modelspec` (`865 KB`), `sim-doctor`, and `sim-troubleshoot` imports.

## 3. Hardware GLB Draco Compression, Decoder Deduplication & Lifecycle Governance

- **Delivered Architecture**:
  - **High-Precision Draco Pipeline (`scripts/compress-hardware-glbs.ts`)**: Compressed all 9 hardware `.glb` models in `public/experiences/whole/assets/` using `16-bit` mesh-local position quantization and `14-bit` octahedral normals (`prune({ keepExtras: true, keepLeaves: true })`), reducing `.glb` payload from **24.50 MB (23.37 MiB)** to **2.20 MB (2.10 MiB)** (**`-91.0%`**, zero close-up specular faceting).
  - **Single Shared Decoder & Dual-Mode Node Test Decoder**: Stripped duplicate Three.js bundled Draco assets via `vite.config.ts` (`stripBundledThreeDracoPlugin`) and removed legacy `500 KB` asm.js fallback, leaving a single `245 KB` WASM decoder wired across all 3 `GLTFLoader` callsites via `src/app/three/gltfLoader.ts`. Migrated `scene-parallel-strategy.test.ts` and `scripts/experiences.test.ts` to `scripts/testing/glbNodeDecoder.ts` so full geometric Z-fighting, fan-bore, and silicon-die split invariants run directly against shipped Draco GLBs.
  - **Bounded Caches & Offscreen Pause**: Added reference-counted LRU eviction to `glbPrototypeCache` (`assetPool.ts`), memory-tier-aware template bounds in `experiences/hardware/viewer.js`, and zero-`dt`-jump `document.hidden` + `240px` `IntersectionObserver` pausing in `DiagramPlayer.tsx` and `experiences/qwen-flow/`.

## 4. React Rendering Isolation, 2D/3D Smoothness & CJK Font Pruning

- **Delivered Architecture**:
  - **Context & Imperative Playback Isolation**: Split `WikiAssistantProvider` (`assistant-context.tsx`) into static actions, session metadata, and an isolated `WikiChatStoreContext` (0 `AppShell`/`WikiPage` commits during SSE token streaming); converted 2D `WikiScene` 60 fps playback to imperative DOM/SVG updates matching the 3D path; added `evaluateDeployPlanFast` (`< 1 ms` single-point evaluation skipping 64-card Q4 search) for instant `LabSpecimen` and `FormulaRuler` scrubbing; upgraded parallel 3D clay contrast (`>= 40 L*`), 3/4 rim lighting, `translate3d` label compositing, and `36s` fast-opening timelines.
  - **Lazy Panels, Sandboxes & Log Virtualization**: Converted all 8 2D interactive sandboxes (`interactive-diagrams.ts`) to `React.lazy` with zero-CLS in-memory `safeSvg` placeholders; lazy-loaded closed `WikiPanel` via `virtual:wiki-reader-routes`; cached rank `RegExp` compilation and added `> 2,500`-line variable-height virtualization (preserving native `Ctrl+F` below 2,500 lines plus a full-DOM toggle) in `LogStreamPanel.tsx`; pruned unused CJK font weights (`-5.71 MB` in `dist/`) and skipped CJK WebFont downloads on OSes with native multi-weight CJK fonts.

## 5. Local `server/` Async Incremental Cache & Slim API Protocol

- **Delivered Architecture**:
  - **Async `WorkspaceCache` (`server/workspace-cache.ts`)**: Replaced synchronous per-request `lstatSync` / triple-parse loops in `server/snapshot.ts` and `server/status.ts` with `fs/promises`, Singleflight epoch locks, immediate `0 ms` `fs.watch` dirty-generation tracking, and `PersistedSnapshotV3` (`130 MB -> ~28 MB`), cutting warm `/api/wiki/status` from **~824 ms to `< 2 ms`** and keeping Node event-loop stalls `< 2 ms` on warm requests.
  - **Slim `/api/wiki/pages` & Incremental Sandbox Verification**: Slimmed default `GET /api/wiki/pages` from **55.21 MB** to a **~186 KB** `kind: "manifest"` summary (with RFC 9110 `ETag` / `304` and `?full=1` compatibility), serving individual pages on demand via `GET /api/wiki/pages/:id` (`~45–95 KB`) and tiered search/graph views via `?view=graph|search-tier0|search-shard`; replaced twice-per-turn 3,984-file synchronous chat sandbox reads (`server/chat-route.ts`) with `watchSandboxTurn` + async `FileStamp` verification (`verifySnapshotAsync`).

## 6. Future Optional Polish (v0.3 Candidates)

- Move `ConfigDoctorView` inline Wiki title lookup metadata onto `virtual:wiki-reader-routes` so standalone `#/tools?tab=doctor` avoids fetching `wiki-snapshot` (`~307 KB` raw).
- Evaluate gzip-streamed / quantized binary delivery for `public/experiences/glm-flow/` activation `.bin` assets.
