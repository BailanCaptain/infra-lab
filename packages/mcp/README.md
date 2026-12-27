# `@infra-lab/mcp`

Standalone, zero-clone, read-only **Model Context Protocol (MCP)** server for **vLLM** and **Huawei Ascend (`vllm-ascend`)** inference engineering.

- **Zero runtime npm dependencies** (`"dependencies": {}`), no Three.js / React / Playwright / Vite, no NPU or repository clone required.
- **Pre-composed source-pinned Wiki** (`wiki_search`, `wiki_get_page`, `wiki_neighbors`) with tiered FNV-1a search shards and deterministic English metadata (`asciiAliases` & `enSummary`).
- **43-Model Deterministic Ascend Calculators** (`ascend_plan_deploy`, `ascend_lint_serve_cmd`, `ascend_reconcile_startup_log`, `ascend_evaluate_workbench`) covering HBM ledgers, 4-version compatibility (`v0.30.0` / `v0.32.0rc` / `v0.34.0` / `main`), PD disaggregation, and export/CLI blockers.
- **Portable Agent Skills Installer** for Claude Code, Codex CLI, and Cursor.

## Quick Start

### Claude Code

```bash
claude mcp add infra-lab -- npx -y @infra-lab/mcp
npx -y @infra-lab/mcp skills install --target claude
```

### Codex CLI

```bash
codex mcp add infra-lab -- npx -y @infra-lab/mcp
npx -y @infra-lab/mcp skills install --target codex
```

### Cursor / Standard `mcpServers` JSON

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

```bash
npx -y @infra-lab/mcp skills install --target cursor
```

## Available Read-Only Tools (7)

| Tool | Purpose |
| --- | --- |
| `wiki_search` | Search source-pinned vLLM / vLLM-Ascend wiki entries (English or Chinese) with `asciiAliases` and `enSummary` |
| `wiki_get_page` | Fetch full pre-composed Markdown with pinned `repo@commit:path#Lstart-Lend` sources + English metadata |
| `wiki_neighbors` | Traverse typed bidirectional knowledge-graph edges (`builds-on`, `variant-of`, `conflicts-with`, `alternative-to`) |
| `ascend_plan_deploy` | Deterministic 7-stage HBM, KV pool, HCCL, and Roofline planner across all 43 catalog models or custom HF `config.json` |
| `ascend_lint_serve_cmd` | Static `vllm serve` linter for single-instance and P/D commands (errors, silent rewrites, warnings, env classifications) |
| `ascend_reconcile_startup_log` | Reconcile real Ascend startup logs against theoretical memory budgets with secret redaction |
| `ascend_evaluate_workbench` | Full Inference Workbench evaluator: per-rank HBM ledger, 4-version `ascendSupport()` verdict, simulation eligibility, and CLI/export blockers |

## License

MIT — see [LICENSE](LICENSE). Upstream `vLLM` / `vLLM-Ascend` code excerpts remain under their original Apache-2.0 licenses.
