# 别的 agent 怎么用这个知识库

`wiki/` 是一个 vLLM / vLLM-Ascend / 昇腾推理的知识库，每条结论钉在上游某个 commit 的某几行上。
涉及这两个项目的机制、参数、默认值、活跃双版本窗口（`v0.34.0` / `main`）差异的问题，**先查它，再回答**。

这一页不依赖任何具体工具，Claude Code、Codex、脚本都能照着做（Claude Code 的 `.claude/skills/llm-wiki/SKILL.md` 直接指向本文件作为唯一真相源）。
知识库的写作规范见 [docs/wiki-writing-standard.md](../docs/wiki-writing-standard.md) 与 [HANDBOOK.md](HANDBOOK.md)，那是写页的人看的，不是查页的人看的。

## 三种用法

**① 直接读文件**（零依赖，最省事）

- [index.md](index.md) —— 人读的目录，按类型列出全部 **213 篇正式页面**（`157` 概念与特性页 + `54` 正式参数页 + `2` 来源基线），配套 `692` 套矢量机制图、`44` 张剖面插画与 `9` 座 2D 交互沙盘；每行是 `` `[标题](concepts/<id>.md)` — 一句话摘要 ``。
- `../src/content/wiki/registry.json` —— 机器读的索引：每页的 `id`、`title`、`aliases`、`summary`、`relations`、`backlinks`、`verified`、`file`。
  按 `aliases` 找页（别名就是为「layer share」「cudagraph_mode」这类问法写的），拿到 `file` 再读 `wiki/<file>`。
- 页面正文在 `concepts/<id>.md`（概念与特性，157 篇）、`params/<id>.md`（正式参数页，54 篇）、`sources/<id>.md`（真机实测与全案来源基线，共 2 篇）。统一昇腾目录覆盖 235 项参数。第 9 部分 `cases` 承载 `GLM-5.3-Flash` 与 `DeepSeek-V4.1-Flash` 全案。

**② 命令行**（能跑 shell 就能用，只读）

```bash
pnpm -s wiki:find "layer share"           # 搜：id、命中方式、文件路径、标题、摘要、已核对的版本
pnpm -s wiki:find "异步调度" --json        # 同上，机器可读；--limit N 要更多结果
pnpm -s wiki:find --page one-request      # 打印这一页的完整 markdown（含 frontmatter）
pnpm -s wiki:find --neighbors block-table # 这页和哪些页有关，每条边带一句理由
```

**③ MCP server**（给 MCP 客户端用，只读：不写文件、不调模型、不联网；支持**零克隆独立包** `npx -y @infra-lab/mcp` 与**仓内实时版** `pnpm wiki:mcp`）

```bash
npx -y @infra-lab/mcp   # 零克隆独立包（0 运行时依赖，内置预合成快照、分片索引与 18 模型仿真引擎）
pnpm wiki:mcp           # 仓内实时版（stdio JSON-RPC，共 7 个只读工具：3 个知识库 + 4 个确定性昇腾仿真）
```

- 知识库工具（3 个，支持中/英文查询，响应附带确定性 `asciiAliases` 与 `enSummary` 元数据）：`wiki_search` / `wiki_get_page` / `wiki_neighbors`
- 确定性仿真工具（4 个零幻觉纯函数，与前端 `/#/tools` 推理工作台同源，动态派生全部 **18 款目录模型预设** + 自定义 HuggingFace `config.json`）：
  - `ascend_plan_deploy`（7 级显存、KV 容量、HCCL 缓冲与 Roofline 算账，覆盖全部 18 款目录模型或自定义 `config.json`）
  - `ascend_evaluate_workbench`（完整推理工作台引擎：支持 `mixed` 混部与 `pd` 分离拓扑，输出逐 rank 权重/激活/KV/预留显存账本、`ascendSupport()` 双版本官方兼容矩阵、仿真准入判定以及 `deployPackTar` 导出阻塞项与脱敏 CLI 命令）
  - `ascend_lint_serve_cmd`（单机或 P/D 启动命令体检、静默改写与点分 `--additional-config.<key>` 检测，P/D 模式并附带逐端 `prefill` / `decode` 环境分类与生效改写明细）
  - `ascend_reconcile_startup_log`（理论预算 vs 实机启动日志逐项对账，同样覆盖全部 18 款预设并自动脱敏凭据）

涉及报错与多卡排障调查时，请用 `wiki_search` / `wiki_get_page` 检索正式知识页（如 `inference-troubleshooting`、`cann-hccl`）并核对原始日志证据。

各客户端即拷即用接入方式（优先零克隆 `npx -y @infra-lab/mcp`；若需实时读取本地克隆仓，可改用 `pnpm --dir <本仓库绝对路径> -s wiki:mcp`）：

- **Claude Code（零克隆 MCP + 一键技能/插件安装）**：
  ```bash
  claude mcp add infra-lab -- npx -y @infra-lab/mcp
  npx -y @infra-lab/mcp skills install --target claude
  # 或在 Claude Code 内执行：/plugin marketplace add BailanCaptain/infra-lab && /plugin install infra-lab@infra-lab
  ```
- **Codex CLI（零克隆 MCP + 一键技能/插件安装）**：
  ```bash
  codex mcp add infra-lab -- npx -y @infra-lab/mcp
  npx -y @infra-lab/mcp skills install --target codex
  # 或：codex plugin marketplace add BailanCaptain/infra-lab && codex plugin add infra-lab@infra-lab
  ```
- **Cursor / Antigravity / `agentskills.io`**：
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
  npx -y @infra-lab/mcp skills install --target cursor          # Cursor（或 /add-plugin BailanCaptain/infra-lab）
  agy plugin install https://github.com/BailanCaptain/infra-lab # Antigravity
  npx skills add BailanCaptain/infra-lab --skill vllm-error-trace
  ```

②③ 共用同一个检索入口（`src/content/wiki/retrieve.ts`），命中规则和站内问答完全一致，不是另一套。

## 怎么读一页

- `sources` 指向钉住 commit 的来源，例如 `vllm-ascend@4fdaeb39:vllm_ascend/worker/v2/block_table.py#L20-L127` 与 `vllm@62d4bc3c:vllm/v1/worker/gpu/block_table.py#L17-L75`。
- Stage 2 Edition-A 页面保持教学正文清爽，将 `[C3]` / `[S1]` / `[M1]`（指 `sources` 条目：`C` 源码，`S` 官方文档或论文，`M` 真机实测快照）及源码锚点统一收敛在文末 `## 对照源码` 中；参数页允许在 `## 事实表` 保留紧凑标识。
- 不带编号的 `[D]` 推导、`[I]` 推断、`[A]` 教学假设、`[!]` 矛盾或会踩的坑——**这四种最该警惕，转述时把等级与适用边界带上**。
- `verified` 仅列出逐条核过的版本。默认基线为 `releases/v0.34.0`（`vllm-ascend@4fdaeb39` + `vllm@62d4bc3c`），滚动对照为 `main`（`vllm-ascend@d9945916` + `vllm@65ada0c4`）。`v0.34.0` 起无条件使用 Model Runner V2（MRV2）。
  **没列出的版本 = 没人对过，不等于在那个版本上不成立。**
- RFork（例外 A）按下方专题入口核查。GLM-5.3-Flash 绑定算例（例外 B）沿用 `vllm-ascend@db701c1f` / `vllm@0fc695fc`。
- [Ascend 910B3 真机实测来源页](sources/ascend-910b3-measured-baseline.md)（原例外 C 已在 Stage 4 退役）现已对齐 `releases/v0.34.0`（`CANN 9.3.0`、`verified: [releases/v0.34.0]`）。转述 910B3 实测数字时须连同采集拓扑、图模式与软件栈条件一并交代，详见[写作标准](../docs/wiki-writing-standard.md)。
- 查询基线指南用 `v034-release-baseline`，退役的 `profiling-chunk-config` 会转到 `dynamic-chunked-pp`。旧 URL 和工作台输入自动转到 `v0.34.0` 并提示原版本（P0-A）。查版本差异时先读差异表及其对使用者的影响。
- `--neighbors` 给出的每条边都带理由，回答里说明几页之间的关系时照它写，不要自己编。

## 三条规矩

### RFork 排错的特别入口

涉及 RFork 的报错，先 `pnpm -s wiki:find --page rfork-troubleshooting`，再按它链接的机制页查。整章入口为 [rfork](concepts/rfork.md)。RFork 实现现已合入上游 `vllm-project/vllm-ascend` `main`（当前种子 `d9945916`，专题原有核验快照为 `9228f19e`，见 `wiki/seeds/vllm-ascend.yaml`）。

先向日志确认实际代码提交、main/draft 角色、rank、两端参数及 Planner 版本。先说已证实的阶段与影响，再列候选原因和需要补的现场证据；不能把 400 自动解释成 TTL 过期，也不能把 seed 发布失败自动解释成模型加载失败。源码 C 级证据不等于真实 NPU 实测。

1. **结论带页面链接，版本说清楚。** 让人能顺着来源行号去核对；引用版本相关的结论时说明是哪个版本、`verified` 里有没有它。
2. **没收录就说没收录。** 不要拿模型自己的知识冒充知识库结论。换别名 / 英文名 / 参数名再查一次仍然没有，就如实说，并把缺口记下来（现成的清单命令是 `pnpm wiki:gaps`）。
3. **不要私自绕过规范改 `wiki/` 下的页面，不要扫整个 `tools/repos/`。** 知识库的写入遵守 [HANDBOOK.md](HANDBOOK.md) 与 [docs/wiki-writing-standard.md](../docs/wiki-writing-standard.md)，只读查页时发现错误报告出来；`tools/repos/` 仅在按需执行 `pnpm wiki:clone` 时生成（约 1.6 GiB 的第三方源码全量克隆，默认克隆不包含），该引的行号页面里已经钉好了。
