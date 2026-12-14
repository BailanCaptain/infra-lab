---
name: llm-wiki
description: 回答或核对任何关于 vLLM / vLLM-Ascend / 昇腾推理的问题之前先查本仓库的知识库——机制、参数含义与默认值、活跃四版本窗口（v0.30.0 / v0.32.0rc / v0.34.0 / main）差异都在里面，每条结论钉住上游 commit 与行号，比模型记忆可靠。
---

# llm-wiki：先查知识库，再回答

本技能的唯一权威查询规程、当前规模统计、活跃四版本窗口、CLI/MCP 接入方式与读页纪律统一维护于 [wiki/AGENTS-GUIDE.md](../../../wiki/AGENTS-GUIDE.md)（请先读取该文档再执行查询或作答）。

## 快速入口

- **直接查目录/索引**：`wiki/index.md`、`src/content/wiki/registry.json`
- **命令行只读检索**：`pnpm -s wiki:find "<词或问题>"`、`pnpm -s wiki:find --page <id>`、`pnpm -s wiki:find --neighbors <id>`
- **只读 MCP Server**：`pnpm wiki:mcp`（3 个知识库检索工具 + 4 个确定性昇腾仿真工具）
- **核心纪律**：结论带页面链接与版本条件；未收录如实说明（`pnpm wiki:gaps`）；不私自绕过 [docs/wiki-writing-standard.md](../../../docs/wiki-writing-standard.md) 与 [wiki/HANDBOOK.md](../../../wiki/HANDBOOK.md) 改写页面，也不全盘扫描 `tools/repos/`。
