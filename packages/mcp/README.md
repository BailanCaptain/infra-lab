# `@infra-lab/mcp`

Standalone, zero-clone, read-only **Model Context Protocol (MCP)** server for **vLLM** and **Huawei Ascend (`vllm-ascend`)** inference engineering.

- **Zero runtime npm dependencies** (`"dependencies": {}`), no Three.js / React / Playwright / Vite, no NPU or repository clone required.
- **Pre-composed source-pinned Wiki** (`wiki_search`, `wiki_get_page`, `wiki_neighbors`) covering 213 pages with tiered FNV-1a search shards and deterministic English metadata (`asciiAliases` & `enSummary`).
- **18-Model Deterministic Ascend Calculators** (`ascend_plan_deploy`, `ascend_lint_serve_cmd`, `ascend_reconcile_startup_log`, `ascend_evaluate_workbench`) covering HBM ledgers, 2-version compatibility (`v0.34.0` / `main`), PD disaggregation, and export/CLI blockers.
- **Portable Agent Skills Installer** for Claude Code, Codex CLI, and Cursor.

## Quick Start

### Offline CLI

After installation, run the binary directly. From a checkout, run `pnpm mcp:build` and substitute `node packages/mcp/dist/cli.mjs` for `infra-lab-mcp`.

```sh
infra-lab-mcp find "ACLGraph capture OOM"
infra-lab-mcp read acl-graph
infra-lab-mcp summarize-trace trace.json > summary.json
infra-lab-mcp summarize-trace --stdin < trace.json > summary.json
printf '%s\n' 'vllm serve Qwen/Qwen3-8B --tensor-parallel-size 4' | infra-lab-mcp doctor --stdin --json
infra-lab-mcp compare-versions
infra-lab-mcp compare-versions --page kv_trace --json
```

- **find / read** query and print pages from the bundled 213-page source-pinned Wiki snapshot directly from a shell (use `--json` for structured output and `--limit <1..50>` on `find`).
- **summarize-trace** streams UTF-8 Chrome trace JSON from Ascend or PyTorch. Supply an event array or an object with `traceEvents`. It sums nonnegative `dur` in microseconds by name for complete events (`ph: "X"` or omitted), excluding common host runtime annotations (`cpu_op`, `user_annotation`, `python_function`, `cuda_runtime`, `cuda_driver`, `AscendCL`, `cann`). Other events may overlap or include host work. The result cannot establish wall time or reconstruct graph internals. Arguments and metadata stay out of the output. Event names undergo credential redaction and may still identify your workload.
- Open **工作台 → 物理部署 → 异常档案** and drop the UTF-8 summary there. The browser accepts up to 5 MiB, either the following object or just its `topKernels` array. Each trimmed name must be unique and nonempty (up to 512 characters), with a positive integer count and finite nonnegative total. The CLI retains at most 4,096 entries in descending duration order and emits fewer than 500,000 bytes including the newline. Split inputs above 100,000 distinct names by rank or time window.

```json
{"version":1,"topKernels":[{"name":"Example","count":3,"totalUs":42.5}],"omittedKernels":0}
```

- **doctor** accepts one startup command up to 8 KiB. It runs static checks without executing the command. Inspect `keyMetrics.hasBlockers`, `findings`, `effectiveRewrites` and `versionProvenance`. Invalid input returns a JSON error and a nonzero exit code.
- **compare-versions** shows scheduling, ACL Graph and KV tracing across v0.34.0 and main. Use `--page` for a Wiki page ID or parameter name. The bundled slice retains its `verified` tags and numbered source pins, including when a parameter is absent on one side.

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
| `ascend_plan_deploy` | Deterministic 7-stage HBM, KV pool, HCCL, and Roofline planner across all 18 catalog models or custom HF `config.json` |
| `ascend_lint_serve_cmd` | Static `vllm serve` linter for single-instance and P/D commands (errors, silent rewrites, warnings, env classifications) |
| `ascend_reconcile_startup_log` | Reconcile real Ascend startup logs against theoretical memory budgets with secret redaction |
| `ascend_evaluate_workbench` | Full Inference Workbench evaluator: per-rank HBM ledger, 2-version `ascendSupport()` verdict, simulation eligibility, and CLI/export blockers |

## License

MIT — see [LICENSE](LICENSE). Upstream `vLLM` / `vLLM-Ascend` code excerpts remain under their original Apache-2.0 licenses.
