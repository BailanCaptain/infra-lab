<div align="center">

**English** · [简体中文](README.md)

# infra-lab · Journey Through LLM Inference

**An interactive, zero-hardware open-source lab that turns vLLM and Huawei Ascend (`vllm-ascend`) execution paths, HBM ledgers, multi-card parallelism, and production troubleshooting into verifiable calculations pinned line-by-line to real source commits.**

[![License: MIT](https://img.shields.io/badge/License-MIT-black.svg)](LICENSE)
[![CI](https://github.com/BailanCaptain/infra-lab/actions/workflows/ci.yml/badge.svg)](https://github.com/BailanCaptain/infra-lab/actions/workflows/ci.yml)
[![Live Demo](https://img.shields.io/badge/Live_Demo-GitHub_Pages-087f73.svg)](https://bailancaptain.github.io/infra-lab/)
[![Baseline](https://img.shields.io/badge/vllm--ascend-v0.34.0_%7C_main-c78300.svg)](wiki/index.md)
[![Knowledge Base](https://img.shields.io/badge/Wiki-213_Source--Pinned_Entries_%7C_692_Diagrams_%7C_18_Models-4c65b6.svg)](wiki/index.md)

[Live Demo](https://bailancaptain.github.io/infra-lab/) · [Table of Contents](https://bailancaptain.github.io/infra-lab/#/?section=toc) · [Constellation Graph](https://bailancaptain.github.io/infra-lab/#/wiki?view=graph) · [Valley Workshop](https://bailancaptain.github.io/infra-lab/#/journey) · [Model Catalog & 3D](https://bailancaptain.github.io/infra-lab/#/model?catalog=1) · [5-Level Hardware](https://bailancaptain.github.io/infra-lab/#/hardware) · [Inference Workbench](https://bailancaptain.github.io/infra-lab/#/tools)

</div>

<p align="center">
  <img src="docs/assets/preview-cover.webp" alt="infra-lab 3D Compute City cover and monograph table of contents" width="100%" />
</p>

---

## Why `infra-lab`

When shipping LLM inference on **vLLM** and **Huawei Ascend NPUs (`vllm-ascend`)**, production bottlenecks rarely come from textbook theory—they come from three concrete failure modes:

- **HBM accounting drift**: Why did the worker see only `60.96 GiB` on a nominal `64 GiB` Ascend 910B3 in the [hardware tests](wiki/sources/ascend-910b3-measured-baseline.md)? Why is `ACLGraph` captured after KV pool allocation—relying on `(1 - u)` headroom or pinning `--kv-cache-memory-bytes` (logged as `--kv-cache-memory=<bytes>` by `worker.py`) to fit strictly inside the requested budget?
- **Multi-card root-cause ambiguity**: When an 8-card service floods `HCCL EI0002` timeouts, is the fabric broken—or did a single rank OOM or stall an operator first and drag the collective group down? When should an 8-card, 16-Die, or 32-Die `2× Atlas A3` cluster switch to Prefill/Decode disaggregation?
- **Docs vs. upstream code**: CLI flags, `additional_config`, and environment variables get silently rewritten or deprecated across releases (`v0.34.0` → `main`).

`infra-lab` runs **100% offline in a browser**—no NPU, no CANN driver, no model weights, and no gigabyte repo clones—while keeping every number and mechanism pinned to exact upstream commits and line ranges.

---

## Six Linked Modules & Dual-Theme Optical System

All six modules share the unified **Porcelain (day)** and **Basalt (night)** optical token system (see [`docs/DESIGN.md`](docs/DESIGN.md)) with one-click theme switching, and all 692 vector diagrams pass Chromium geometry checks alongside dual-theme (Porcelain / Basalt) contrast gates.

| Module | Route | Engineering Capability |
| --- | --- | --- |
| **01 · 3D Compute City & Monograph TOC** | `/` · `/#/?section=toc` | Interactive 3D city entry, 6 landmark portals, full catalog TOC, and the 8-Act `Spine-40` zero-backtrack reading path |
| **02 · Source-Pinned Wiki & Constellation Graph** | `/#/wiki` · `/#/wiki?view=graph` | 213 source-pinned wiki entries, 692 verified vector diagrams, 44 cutaway plates, 1,071 causal edges, 9 interactive 2D sandboxes, and 16 inline scenes (`Ctrl+\` split-screen dock) |
| **03 · Valley Inference Workshop** | `/#/journey` | Orthogonal HD-2D / 3D workshop mapping all 8 Acts (`Spine-40`) and every wiki entry to physical courtyards, live probe gauges, side-by-side experiments, and 38 in-situ pixel RPG artisan stations |
| **04 · Unified Two-Act Inference Workbench v4** | `/#/tools` | Act 01 Physical Deployment → Act 02 Live Runtime & Performance: per-rank HBM ledgers (incl. `950PR`, `HiF8`/`MXFP8`/`MXFP4` & SuperNode analytical cards), Live Layer-Operator Roofline + HCCL bandwidth strip, SLO discrete Pareto frontier, 910B3 Anomaly Lab (`<5 MB` trace summary import), and standalone SVG / 2× PNG / single-file offline HTML Engineering Review Report export |
| **05 · Model Structure Catalog & 3D Compute Stage** | `/#/model?catalog=1` · `/#/model` | Unified layer graphs across 18 curated catalog models (10 teaching/calibration rulers + 8 Q4 2026 open-source flagships, all verified HF snapshots), 2D architecture schematics, 3D tensor placement, and step-by-step forward playback (`Qwen3-8B`, `Qwen3-30B-A3B`, `GLM-5.3-Flash`) |
| **06 · 5-Level Ascend Hardware Cutaway** | `/#/hardware` | Rack → Server → Module/Board → Package → Die internals (Cube/FixPipe matrix path vs. UB/Vector path) across Atlas A2 / A3 / 300I Duo / Ascend 950DT·950PR and NVIDIA DGX reference views |

### 01 · Source-Pinned Wiki, Constellation Graph & 2D/3D Labs

> **12 Topic Parts · 213 Formal Entries (157 Concepts/Features + 54 Params + 2 Source Baselines) · `Spine-40` Zero-Backtrack Path · 1,071 Causal Edges**

Follow a single inference request end-to-end ([start at Entry 01](https://bailancaptain.github.io/infra-lab/#/wiki/request-overview)):

```text
Tokenization → QKV / GQA / MLA → PagedAttention Block Table
  → DaVinci Cube / Vector Pipeline → HCCL Collectives → P/D Disaggregation → 7-Stage Cold-Start HBM Profile
```

- **The active 2-version window** covers the `releases/v0.34.0` baseline (`vllm-ascend@4fdaeb39` + `vllm@62d4bc3c`) and rolling `main` (`vllm-ascend@d9945916` + `vllm@65ada0c4`). Model Runner V2 (MRV2) runs unconditionally from `v0.34.0` onward. The wiki uses `wiki/versions.json`, sparse delta slices, and AST pin rebasing via `pnpm wiki:rebase-pins`. Open `WikiPanel` to check pinned lines or report an error.
- **Legacy URLs and Workbench inputs** redirect to `v0.34.0` with a notice identifying the original version. The baseline guide uses ID `v034-release-baseline`. See the [provenance rules](docs/wiki-writing-standard.md) for RFork, GLM-5.3-Flash, and verified 910B3 `v0.34.0` (`CANN 9.3.0`) hardware measurements.
- **692 Verified Vector Diagrams + 44 Cutaway Plates + 9 2D Sandboxes + 16 Inline Scenes**: Every SVG passes dual-theme (Porcelain + Basalt) Chromium pixel-contrast and geometry checks (zero overlap, zero clipping, `>= 12px` legibility). Core pages cover the Q4 2026 three-axis architecture ledger ([`layer-execution-and-kv-ownership`](wiki/concepts/layer-execution-and-kv-ownership.md)), HBM/TP rulers, 6-mode `FormulaRuler`, 9 SHA-256-locked 2D sandboxes (including the Prefix Caching `256 → 257` block cliff & Agent multi-turn `APC vs Radix` tree sandbox), and 16 `wiki-scene`s (9 WebGL 3D + 7 precision 2D DOM/SVG, dockable split-screen via `Ctrl+\` / `⌘\`).
- **Interactive Constellation Graph ([`/#/wiki?view=graph`](https://bailancaptain.github.io/infra-lab/#/wiki?view=graph))**: Switch between the full galaxy, the 8-Act `Spine-40` backbone (111 internal `builds-on` edges with zero inversions), and parameter impact views for 54 parameter pages and 8 related topics across Porcelain (day) and Basalt (night) themes.

<p align="center">
  <img src="docs/assets/preview-reader.webp" alt="Source-pinned wiki reader with interactive HBM caliper and evidence drawer" width="100%" />
</p>

<p align="center">
  <img src="docs/assets/preview-galaxy.webp" alt="Interactive knowledge constellation graph showing Spine-40 and 1,071 causal edges" width="100%" />
</p>

### 02 · Valley Inference Workshop ([`/#/journey`](https://bailancaptain.github.io/infra-lab/#/journey))

The workshop maps 213 wiki entries to 40 mainline courtyards across 8 acts (`Spine-40`), 117 topic lecterns (`M1`–`M117`), 54 parameter valves, and 2 archive boards (`A1`–`A2`). Jump to a station with `?chapter=` or `?node=`, compare mechanisms side by side (`C`), or send parameters to the Workbench. The scene supports Porcelain/Basalt lighting and L0–L3 adaptive GPU scaling.

<p align="center">
  <img src="docs/assets/preview-journey.webp" alt="Valley Inference Workshop courtyards, water channels, and live probe readouts" width="100%" />
</p>

### 03 · Unified Two-Act Inference Workbench v4 ([`/#/tools`](https://bailancaptain.github.io/infra-lab/#/tools))

The unified Ascend catalog covers 235 parameters. The Workbench is built around strict **four-fact separation** (model architecture, quantized checkpoint recipe, 2-version software support matrix, and measured vs. parametric performance boundaries):

| Workbench Act | What It Solves |
| --- | --- |
| **Act 01 · Physical Deployment (`stage=deploy`)** | Per-rank weight, activation, reserve, and KV-pool HBM accounting across Atlas A2 / A3 / 310P / 950DT·950PR (with `HiF8`/`MXFP8`/`MXFP4` micro-block & SuperNode analytical cards); colocated mixed & P/D disaggregation topologies; 910B3 Anomaly Lab & `<5 MB` trace summary import; A/B diffs; standalone SVG / 2× PNG & single-file offline HTML report export; 1-click handoff to 3D hardware placement |
| **Act 02 · Runtime & Performance (`stage=live`)** | Step-level request scheduler replay, Live Layer-Operator Roofline scatter band + dedicated HCCL bandwidth strip, SLO-constrained discrete Pareto frontier (Chip/Die/Cluster + A→B displacement vector), TTFT/TPOT/E2EL sweeps, and offline telemetry reconciliation (`AISBench`, `vllm bench serve`, `msServiceProfiler`, `Prometheus /metrics`) |

<p align="center">
  <img src="docs/assets/demo-workbench.webp" alt="Inference Workbench v4 demo: Act 01 physical deployment linked to Act 02 live runtime curves" width="100%" />
</p>

<details>
<summary>High-resolution still: Act 01 Physical Deployment & single-Die HBM accounting (1440×900)</summary>

<p align="center">
  <img src="docs/assets/preview-workbench.webp" alt="Inference Workbench physical deployment topology, 3D Atlas A3 dual-Die placement, and HBM ledger" width="100%" />
</p>

</details>

### 04 · Model Structure Catalog, 3D Compute Stage & 5-Level Hardware Cutaway

- **Model Catalog ([`/#/model?catalog=1`](https://bailancaptain.github.io/infra-lab/#/model?catalog=1)) & 3D Stage ([`/#/model`](https://bailancaptain.github.io/infra-lab/#/model))**: Unified layer graphs across 18 curated catalog models (10 teaching/calibration rulers + 8 Q4 2026 open-source flagship HF snapshots) with 2D schematics, 3D tensor sharding, Rank attribution, and continuous forward playback for `Qwen3-8B`, `Qwen3-30B-A3B`, and `GLM-5.3-Flash`.
- **5-Level Hardware Cutaway ([`/#/hardware`](https://bailancaptain.github.io/infra-lab/#/hardware))**: Draco-compressed (`-91%`) procedural 3D drill-down from Rack → Server → Board → Package → Die AI Core (`Cube/FixPipe` vs. `UB/Vector`) for Atlas 800T A2, Atlas 800I A3, Atlas 800 (300I Duo), Ascend 950DT (with 950PR analytical deployment overlay), and NVIDIA DGX H100/B200/GB200 references.

<p align="center">
  <img src="docs/assets/preview-model.webp" alt="Model Structure Catalog: Qwen3-30B-A3B isometric tensor layout and 128-expert MoE placement" width="100%" />
</p>

<p align="center">
  <img src="docs/assets/demo-hardware.webp" alt="5-level Ascend hardware cutaway animation from Rank 0 shard view to Die AI Core internals" width="100%" />
</p>

---

## Zero-Clone AI Agent Integration (`@infra-lab/mcp` & Portable Skills)

Use `infra-lab`'s source-pinned wiki and deterministic 18-model Ascend calculators directly inside **Claude Code**, **Codex CLI**, **Cursor**, or **Antigravity**—**without cloning this repository or installing React/Three.js/Playwright**.

### 1. Standalone Zero-Clone MCP Server (`npx -y @infra-lab/mcp`)

Zero runtime npm dependencies (`"dependencies": {}`), pre-bundled with the composed 213-entry wiki snapshot, tiered FNV-1a search shards, English metadata (`asciiAliases` + `enSummary`), offline CLI (`summarize-trace`, `doctor --stdin --json`, `compare-versions`), and **7 read-only tools** (3 knowledge-base tools + 4 deterministic Ascend simulators shared with `/#/tools`):

| Tool | Category | Engineering Capability |
| --- | --- | --- |
| `wiki_search` | Knowledge Base | Bilingual (EN/ZH) search across 213 entries, CLI flags, env vars, and error codes; returns ranked IDs, `asciiAliases`, `enSummary`, source paths, evidence levels, and verified releases |
| `wiki_get_page` | Knowledge Base | Fetch full pre-composed Markdown by canonical or legacy ID, including pinned frontmatter (`repo@commit:path#Lstart-Lend`) and active 2-version slices where applicable |
| `wiki_neighbors` | Knowledge Base | Return typed bidirectional knowledge-graph edges (`builds-on`, `variant-of`, `conflicts-with`, `alternative-to`) with rationale notes |
| `ascend_plan_deploy` | Ascend Simulator | Deterministic 7-stage cold-start HBM, KV capacity, HCCL buffer, and Roofline planner across all 18 catalog presets or custom HF `config.json` (`a2-64g`, `a2-32g`, `a3-die64g`, `310p-24g`, `950dt-128g`, `950pr-128g`) |
| `ascend_lint_serve_cmd` | Ascend Simulator | Static linter for single-instance or P/D (`command` + `decodeCommand`) `vllm serve` commands; reports hard errors, silent rewrites, env classifications, and upstream source anchors |
| `ascend_reconcile_startup_log` | Ascend Simulator | Reconcile real `vllm-ascend` startup logs against theoretical HBM budgets (weights, non-KV overhead, KV pool, ACLGraph capture, `1-u` reserve) with credential redaction and `targetRank` selection |
| `ascend_evaluate_workbench` | Ascend Simulator | Exact `/#/tools` Inference Workbench engine for `mixed` / `pd` topologies: per-rank HBM ledger, 2-version `ascendSupport()` matrix for catalog presets (`null` for custom `config.json`), simulation eligibility, and `deployPackTar` export blockers |

```bash
# Claude Code
claude mcp add infra-lab -- npx -y @infra-lab/mcp

# Codex CLI
codex mcp add infra-lab -- npx -y @infra-lab/mcp
```

For **Claude Code** (`.mcp.json`), **Cursor** (`.cursor/mcp.json`), or **Claude Desktop** (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "infra-lab": {
      "command": "npx",
      "args": ["-y", "@infra-lab/mcp"]
    }
  }
}
```

### 2. One-Line Portable Skills & Multi-Platform Plugin Install

Install the portable `llm-wiki` and `vllm-error-trace` skills in any workspace:

```bash
# Via @infra-lab/mcp built-in installer (claude | codex | cursor)
npx -y @infra-lab/mcp skills install --target claude
npx -y @infra-lab/mcp skills install --target codex
npx -y @infra-lab/mcp skills install --target cursor

# Via agentskills.io / Vercel Skills CLI
npx skills add BailanCaptain/infra-lab --skill vllm-error-trace
npx skills add BailanCaptain/infra-lab --skill llm-wiki

# Via native platform plugin managers
agy plugin install https://github.com/BailanCaptain/infra-lab       # Antigravity
# Claude Code: /plugin marketplace add BailanCaptain/infra-lab  ->  /plugin install infra-lab@infra-lab
# Codex CLI:   codex plugin marketplace add BailanCaptain/infra-lab  ->  codex plugin add infra-lab@infra-lab
# Cursor:      /add-plugin BailanCaptain/infra-lab
```

---

## Local Development (Zero-Hardware Static App)

**Requirements**: Node.js `22.21+` or `24.5+`, pnpm `10.x` (see [`package.json`](package.json)).

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm dev             # Opens at http://127.0.0.1:5173 (100% offline, zero NPU needed)
```

Production build & standalone MCP build:

```bash
pnpm build           # Static web bundle -> dist/
pnpm mcp:build       # Standalone zero-clone @infra-lab/mcp -> packages/mcp/dist/
pnpm preview         # Preview dist/ locally
```

### Static Web App vs. Local Enhanced Mode

| Capability | Static Build (GitHub Pages / `pnpm dev`) | Local Enhanced (`pnpm dev:all` or CLI/MCP) |
| --- | --- | --- |
| Full wiki, `Spine-40`, Constellation Graph, Workshop, 2D/3D stages, Workbench, `Ctrl+K` | ✅ 100% offline | ✅ Available |
| Inline citations & source-line drawer (`WikiPanel`) | ✅ Built-in cited source slices + 177 archived `wiki/raw/` snapshots + exact GitHub line links | ✅ Add full offline upstream repo slices via `pnpm wiki:clone --seeds wiki/seeds/vllm-ascend-code.yaml` |
| Live `/` AI Q&A & Drop ingestion review | ❌ No backend on static hosting | ✅ Loopback-only (`127.0.0.1:8790`) with your configured model provider |

---

## Architecture & Verification Gates

Strict unidirectional layer boundary enforced by `pnpm check:deps`:

```text
design  ←  sim  ←  viz2d  ←  content  ←  app
```

```bash
pnpm lab verify              # Read-only static gates (check:deps, lint, diagrams, wiki:lint, check:content, typecheck) + unit tests
pnpm test:integration        # Wiki, standalone MCP, and build integration tests
pnpm wiki:gaps --check       # Unresolved concept reference check
pnpm wiki:svg-geometry       # Headless Chromium SVG geometry verification
pnpm test:e2e:preview tests/preview-smoke.spec.ts   # Cross-platform dist/ preview smoke E2E
pnpm media:readme --dry-run                         # Preview 2x Retina README showcase capture plan (pass --preset hero for dual-theme suite)
```

---

## Contributing & License

- **5-Minute Wiki Contribution Fast-Lane**: See [`docs/CONTRIBUTE-WIKI.md`](docs/CONTRIBUTE-WIKI.md) for external PRs (plain Markdown + 1 real source link + `pnpm lab check`).
- **Full Engineering & PR Guide**: See [`CONTRIBUTING.md`](CONTRIBUTING.md), [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`docs/DESIGN.md`](docs/DESIGN.md), [`docs/ROADMAP-PERF.md`](docs/ROADMAP-PERF.md), and [`SECURITY.md`](SECURITY.md).
- **License**: Original code and content are licensed under **[MIT](LICENSE)**. Quoted `vLLM` / `vLLM-Ascend` source excerpts and `public/draco/` decoders remain under their upstream **Apache-2.0** licenses (see [`docs/wiki-assets-and-attribution.md`](docs/wiki-assets-and-attribution.md)).
