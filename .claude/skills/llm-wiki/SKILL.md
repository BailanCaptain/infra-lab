---
name: llm-wiki
description: Query the source-pinned vLLM / vLLM-Ascend / Huawei Ascend inference knowledge base and deterministic HBM/Workbench calculators before answering mechanisms, parameters, 2-version differences (v0.34.0 / main), or multi-card deployment questions. Works both standalone via `npx -y @infra-lab/mcp` (zero repo clone) and inside an `infra-lab` checkout.
---

# llm-wiki: Source-Pinned vLLM & Ascend Knowledge + Calculators

Before answering any question on **vLLM**, **vLLM-Ascend**, **Huawei Ascend NPU**, KV cache memory, ACLGraph, HCCL, MoE/EP/EPLB, PD disaggregation, or behavioral differences between `v0.34.0` and `main`, consult the knowledge base and deterministic calculators instead of relying on model memory.

## Version and evidence boundaries

The 212 formal wiki pages include 156 concept or feature pages, 54 parameter pages and 2 source baselines. The unified Ascend catalog covers 235 parameters. Use `v034-release-baseline` for the baseline guide. The retired `profiling-chunk-config` page redirects to `dynamic-chunked-pp`.

Compare `releases/v0.34.0` (`vllm-ascend@4fdaeb39` + `vllm@62d4bc3c`) with rolling `main` (`vllm-ascend@d9945916` + `vllm@65ada0c4`). Model Runner V2 (MRV2) runs unconditionally from `v0.34.0` onward. Respect three provenance exceptions.

- **Exception A** — RFork follows `main@d9945916`. Keep archived checks at `9228f19e`.
- **Exception B** — GLM-5.3-Flash worked examples retain `vllm-ascend@db701c1f` and `vllm@0fc695fc`.
- **Exception C** — `wiki/sources/ascend-910b3-measured-baseline.md` (`ascend-910b3-measured`, `verified: []`) and related figures preserve historical 910B3 hardware telemetry. Cite the original test environment. Neither active version can claim these measurements pending Stage 4 remeasurement.

## Mode 1: Standalone Zero-Clone (Any Workspace via `@infra-lab/mcp`)

Use this mode whenever you are **outside** an `infra-lab` repository clone (no NPU, no repo files, and no runtime npm dependencies required).

- **Register MCP Server (if not already connected)**:
  - Claude Code: `claude mcp add infra-lab -- npx -y @infra-lab/mcp`
  - Codex CLI: `codex mcp add infra-lab -- npx -y @infra-lab/mcp`
  - Cursor / generic MCP JSON: `{ "command": "npx", "args": ["-y", "@infra-lab/mcp"] }`
- **7 Read-Only MCP Tools**:
  1. `wiki_search` — search all source-pinned wiki pages (English or Chinese queries, CLI flags, env vars, error codes); returns `id`, `title`, `asciiAliases`, `enSummary`, `evidence`, and `verified` tags.
  2. `wiki_get_page` — read full pre-composed Markdown with pinned `repo@commit:path#Lstart-Lend` sources and version slices.
  3. `wiki_neighbors` — traverse typed bidirectional edges (`builds-on`, `variant-of`, `conflicts-with`, `alternative-to`) to connect mechanisms accurately.
  4. `ascend_plan_deploy` — deterministic 7-stage HBM, KV capacity, HCCL buffer, and Roofline planner across all 18 catalog presets or a custom HuggingFace `config.json`.
  5. `ascend_evaluate_workbench` — exact Inference Workbench evaluator for `mixed` or `pd` topologies (per-rank HBM ledger, 2-version `ascendSupport()` verdict, simulation eligibility, and CLI/export blockers).
  6. `ascend_lint_serve_cmd` — static `vllm serve` linter for single-instance and P/D commands (errors, silent rewrites, warnings, env classifications).
  7. `ascend_reconcile_startup_log` — reconcile real Ascend startup logs against theoretical memory budgets with automatic credential redaction.

## Mode 2: Inside an `infra-lab` Repository Checkout

When working inside an `infra-lab` clone (verify `package.json` + `wiki/AGENTS-GUIDE.md` exist in the current workspace), read `wiki/AGENTS-GUIDE.md` as the authoritative in-repo guide:

- **Direct files**: `wiki/index.md`, `src/content/wiki/registry.json`, `wiki/{concepts,params,sources}/*.md`
- **Read-only CLI**: `pnpm -s wiki:find "<term>"`, `pnpm -s wiki:find --page <id>`, `pnpm -s wiki:find --neighbors <id>`
- **In-repo MCP Server**: `pnpm wiki:mcp`

## Core Discipline (Both Modes)

1. **Deterministic calculators first for numbers & config checks**: Call `ascend_plan_deploy` / `ascend_evaluate_workbench` / `ascend_lint_serve_cmd` / `ascend_reconcile_startup_log` rather than doing mental HBM arithmetic.
2. **Preserve evidence level and scope.** Cite the page ID, pinned commit and applicable version. Treat a missing `verified` entry as unverified. Keep the original version when a legacy URL or Workbench input redirects to the baseline with a provenance notice.
3. **Be honest about gaps**: If a symbol, parameter, or error is absent from the wiki after searching aliases/English terms, say so explicitly instead of inventing wiki citations.
4. **Never bypass repo writing standards**: Inside a clone, follow `docs/wiki-writing-standard.md`, `wiki/HANDBOOK.md`, and `docs/CONTRIBUTE-WIKI.md`; do not bulk-scan optional `tools/repos/` clones.
