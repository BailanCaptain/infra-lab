# Performance Optimization Roadmap (v0.2 Backlog)

This document tracks post-v0.1 performance optimizations deferred from the initial open-source release. Launch-critical correctness and latency fixes (eliminating the double-Zod parse of the 6.7 MB search index, guarding regex compilation in `retrieve.ts`, debouncing `QuickSearch`, fixing the `contactShadowTextureCache` disposal bug, and adding HTTP status checks in `glm-flow`) were landed in v0.1; the items below are scoped for v0.2 to keep v0.1 low-risk and avoid breaking asset loaders or test contracts.

## 1. Studio Web Worker Deduplication & Lazy Dataset Loading

- **Problem**: `search.worker.ts`, `experiment.worker.ts`, and `measurement.worker.ts` currently produce ~6.2 MB of duplicated worker chunks because each bundles full copies of large JSON tables (`kernels.json`, `modelslim.json`, `headers.json`) and `deployCalculator.ts` (in particular, `src/app/tools/studio/measurement.ts` imports `solve` from `./plan`, dragging ~1.77 MB into `measurement.worker.ts`).
- **Planned Work**:
  - Split pure measurement file parsing (`readMeasurement`) out of `measurement.ts` so `measurement.worker.ts` has zero dependency on `./plan`.
  - Multiplex Studio worker tasks into a single shared worker (or dynamically `fetch()` large JSON operator/weight datasets via HTTP cache instead of inlining into every worker bundle).
  - Route standalone diagnostic tabs (`doctor`, `troubleshoot`, `knobs`, `wargame`) before eagerly mounting the full `Studio` bundle.

## 2. Hardware GLB Draco Compression & Draco Decoder Deduplication

- **Problem**: The 9 hardware `.glb` assets in `public/experiences/whole/assets/` (~23.4 MB total) are currently uncompressed, and the build ships two copies of the Draco decoder (Three.js bundled assets in `dist/assets/` plus `public/draco/`).
- **Why Deferred**: Compressing hardware `.glb` files is not drop-in — `src/app/wiki/scene-engine/assetPool.ts` and `experiences/hardware/viewer.js` use plain `GLTFLoader` without `DRACOLoader`, and `src/app/wiki/scene-parallel-strategy.test.ts` directly reads raw uncompressed `Float32Array` `POSITION` buffers from `atlas-800t-a2.glb`.
- **Planned Work**:
  - Wire a shared `DRACOLoader` instance into `assetPool.ts` and `experiences/hardware/viewer.js` with a single canonical decoder path (removing duplicate copies).
  - Update `scene-parallel-strategy.test.ts` to validate geometry via a Draco-aware parser or exported geometry metadata.
  - Apply Draco/Meshopt compression to the 9 hardware `.glb` models (~15–19 MB estimated reduction in `dist/`) and add LRU eviction to `glbPrototypeCache`.

## 3. Client Rendering, Lazy Loading & Asset Delivery

- **React Context & 2D rAF Isolation**:
  - Split `ChatState` out of `WikiAssistantProvider` (`src/app/wiki/assistant-context.tsx`) so chat typing and SSE token streaming do not re-render `AppShellView` and unrelated consumers.
  - Drive 2D `WikiScene` animation frames via ref/DOM callbacks (matching the 3D path) instead of calling `setTime()` at 60 fps inside React state (`src/app/wiki/WikiScene.tsx`).
  - Memoize `TrafficProvider` context value (`src/app/tools/studio/TrafficProvider.tsx`).
- **Lazy-Load Interactive 2D Sandboxes & Heavy Panels**:
  - Convert `INTERACTIVE_2D_REGISTRY` entries to `React.lazy(() => import(...))` so pages without sandboxes do not download all 8 sandbox bundles.
  - Virtualize the "Show All" log view and hoist compiled `RegExp` patterns in `src/app/tools/troubleshoot/LogStreamPanel.tsx`.
  - Add `document.hidden` visibility pauses and unmount `cancelAnimationFrame` cleanup in `DiagramPlayer.tsx` and `experiences/qwen-flow/index.js`.
- **Search Index & Asset Payload Trimming**:
  - Split lightweight title/heading/symbol index (~300 KB) from full-text postings or move search index hydration/querying into a Web Worker, and prune `df=1` body-only CJK bigram noise.
  - Evaluate CJK `.woff2` font subsetting/on-demand loading and quantized/gzip-streamed delivery for `public/experiences/glm-flow/` `.bin` data.
  - Cap per-entry source context windows in build-generated `dist/wiki-evidence/` and lower `vite.config.ts` `chunkSizeWarningLimit`.

## 4. Local `server/` Async Caching & API Pagination

- **Context**: `server/` is a local-only (`127.0.0.1`) companion server for development, AI Q&A, and editorial review workflows (not used on the static GitHub Pages deployment).
- **Planned Work**:
  - Replace synchronous disk stat/re-read loops in `server/snapshot.ts` and `server/status.ts` with `fs.watch` / TTL invalidation and deduplicated reads.
  - Add cursor/limit pagination and field projection to `/api/wiki/pages` (currently returning all full page payloads in one response).
  - Switch `scripts/wiki/reader-plugin.ts` `writeBundle` emission to bounded concurrent async writes.
