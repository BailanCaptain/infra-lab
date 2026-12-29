<div align="center">

[English](README.en.md) · **简体中文**

# infra-lab · 《大模型推理之旅》

**把 vLLM 与 vLLM-Ascend 的底层执行链路、显存账本、多卡并行与线上排障，变成可交互、可验算、可逐行对照源码的开源推理实验室。**

*An interactive, zero-hardware open-source lab for LLM inference engineering focused on **vLLM** and **Huawei Ascend (`vllm-ascend`)**.*
*Explore 213 source-pinned wiki entries across two active versions (`v0.34.0` / `main`), 692 verified vector diagrams, the interactive Valley Inference Workshop (`/#/journey`), 2D/3D model & 5-level hardware stages, and the Unified Two-Act Inference Workbench v4 directly in your browser.*
*100% offline-capable as a static web app, with optional zero-clone standalone MCP (`npx -y @infra-lab/mcp`), local CLI, and loopback-only AI Q&A.*

[![License: MIT](https://img.shields.io/badge/License-MIT-black.svg)](LICENSE)
[![CI](https://github.com/BailanCaptain/infra-lab/actions/workflows/ci.yml/badge.svg)](https://github.com/BailanCaptain/infra-lab/actions/workflows/ci.yml)
[![在线体验](https://img.shields.io/badge/在线体验-GitHub_Pages-087f73.svg)](https://bailancaptain.github.io/infra-lab/)
[![Baseline](https://img.shields.io/badge/vllm--ascend-v0.34.0_%7C_main-c78300.svg)](wiki/index.md)
[![Knowledge Base](https://img.shields.io/badge/知识库-213_篇源码词条_%7C_692_套机制图_%7C_18_款模型-4c65b6.svg)](wiki/index.md)

[在线体验](https://bailancaptain.github.io/infra-lab/) · [知识库总目](https://bailancaptain.github.io/infra-lab/#/?section=toc) · [导览星图](https://bailancaptain.github.io/infra-lab/#/wiki?view=graph) · [溪谷工坊](https://bailancaptain.github.io/infra-lab/#/journey) · [模型目录与舞台](https://bailancaptain.github.io/infra-lab/#/model?catalog=1) · [5 级硬件透视](https://bailancaptain.github.io/infra-lab/#/hardware) · [推理工作台](https://bailancaptain.github.io/infra-lab/#/tools)

</div>

<p align="center">
  <img src="docs/assets/preview-cover.webp" alt="infra-lab 3D 算力之城首页与全书总目" width="100%" />
</p>

---

## 为什么做这个项目

做大模型推理工程（尤其是面向 **vLLM** 与 **昇腾 NPU / vLLM-Ascend**）时，真正卡住进度的往往不是概念本身，而是下面三类具体问题：

- **显存账算不清**：在 [910B3 真机实测](wiki/sources/ascend-910b3-measured-baseline.md)中，标称 `64 GiB` 的昇腾 910B3，为什么进程可见总显存只有 `60.96 GiB`？为什么先按 `gpu_memory_utilization` 划定 KV 池、随后再跑 `ACLGraph` 录图会越过请求水位，甚至在图显存偏大时直接触发录图 OOM？
- **多卡报错分不清主次**：8 卡推理满屏刷 `HCCL EI0002` 通信超时，究竟是网络故障，还是某一张卡先一步 OOM 或算子挂死拖垮了整个集合通信组？单机 8 卡、16-Die 与 32-Die `2× Atlas A3` 什么时候该切 PD 分离？
- **文档与源码对不上**：CLI 参数、`additional_config` 与环境变量跨版本静默改写或废弃，看二手总结永远差一层真相。

`infra-lab` 不需要本机具备 NPU、CANN 驱动或几十 GB 模型权重——打开浏览器，就能在六大联动舞台中把每一步算清、看透，并逐行对齐到固定 commit 的真实源码。

---

## 六大核心模块与双主题光学系统

全站六大联动模块共享统一的 **Porcelain（日间瓷白） / Basalt（夜间玄武岩）** 双主题光学令牌（参见 [`docs/DESIGN.md`](docs/DESIGN.md)），支持一键主题切换；全库 692 套矢量机制图均通过 Chromium 几何门禁与昼夜双主题（Porcelain / Basalt）对比度门禁校验。

| 模块 | 路由入口 | 核心能力 |
| --- | --- | --- |
| **01 · 3D 算力之城与知识总目** | `/` · `/#/?section=toc` | 3D 推理城市开场、6 大地标导览、四幕两馆全书目录与 `Spine-40` 八幕顺读主线 |
| **02 · 源码钉点知识库与星图** | `/#/wiki` · `/#/wiki?view=graph` | 213 篇源码钉点词条、692 套矢量机制图、45 张剖面插画、1,071 条因果边星图、9 座 2D 交互沙盘与 16 处页内交互场景（支持 `Ctrl+\` 分屏停靠） |
| **03 · 溪谷推理工坊** | `/#/journey` | HD-2D / 正交 3D 沉浸式推理工坊漫游，将八幕 40 篇顺读主线与全库 213 篇知识节点映射到实体院落、装置读数与并排对照实验 |
| **04 · 统一两幕推理工作台 v4** | `/#/tools` | 「01 物理部署 → 02 运行与性能」两幕工作台：逐 rank 显存账本（含 `950PR` / `HiF8` / `MXFP8` / `MXFP4` 与超节点分析卡）、Live 算子 Roofline + HCCL 带宽带、SLO 离散 Pareto 前沿、910B3 实测异常档案（含 `<5 MB` 轨迹摘要导入）、出版级 SVG / 2× PNG 与单文件离线 HTML 评审报告导出 |
| **05 · 模型结构目录与 3D 舞台** | `/#/model?catalog=1` · `/#/model` | 18 款精选模型（10 款核心教学与标定标尺 + 8 款 2026 Q4 开源旗舰，全部来自 HF 真实快照）统一层图目录、二维架构图、张量 3D 视图、Rank 物理定位，以及 `Qwen3-8B` / `Qwen3-30B-A3B` / `GLM-5.3-Flash` 逐层计算播放 |
| **06 · 昇腾 5 级物理硬件透视** | `/#/hardware` | 机柜 → 整机 → 模组/主板 → 芯片封装 → 昇腾 Die 内部（Cube/FixPipe 矩阵流 vs UB/Vector 向量流），支持 Atlas A2 / A3 / 300I Duo / 950DT·950PR 与工作台 3D 装机联动 |

### 01 · 源码钉点知识库、导览星图与 2D/3D 交互实验室

> **12 个主题目录 · 213 篇正式词条（157 概念/特性 + 54 参数 + 2 来源基线）· `Spine-40` 八幕 40 篇零逆序顺读主干 · 1,071 条因果边**

按一条推理请求的真实生命期组织顺读主干（[从第 01 篇开始阅读](https://bailancaptain.github.io/infra-lab/#/wiki/request-overview)）：

```text
Tokenization → QKV / GQA / MLA → PagedAttention Block Table
  → 达芬奇 Cube / Vector 流水线 → HCCL 集合通信 → PD 分离 → 7 级冷启动显存画像
```

- **双版本源码钉点**：默认基线为 `releases/v0.34.0`（`vllm-ascend@4fdaeb39` + `vllm@62d4bc3c`），滚动对照为 `main`（`vllm-ascend@d9945916` + `vllm@65ada0c4`）。从 `v0.34.0` 起，运行时无条件使用 Model Runner V2（MRV2）。`wiki/versions.json` 管理版本，稀疏切片记录差异，`pnpm wiki:rebase-pins` 支持 AST 变基。右侧 `WikiPanel` 可高亮源码行并提交勘误。
- **旧链接与实测数据**：旧版链接和工作台输入会自动转到 `v0.34.0` 并提示原版本。基线指南的现用 ID 为 `v034-release-baseline`。RFork、GLM-5.3-Flash 与 910B3 实测各有独立的[证据范围](docs/wiki-writing-standard.md)。
- **692 套矢量机制图 + 45 张剖面插画 + 9 座 2D 沙盘 + 16 处页内场景**：全量矢量图通过 Chromium 昼夜双主题（Porcelain + Basalt）像素对比度与几何双门禁（零越界、零碰撞）；涵盖旗舰异构三轴总论（[`layer-execution-and-kv-ownership`](wiki/concepts/layer-execution-and-kv-ownership.md)）、HBM / TP 参数卡尺、6 模式 `FormulaRuler`、9 座 SHA-256 指纹锁定 2D 交互沙盘（含 Prefix Caching `256 → 257` 块边界悬崖与 Agent 多轮前缀树 `APC vs Radix` 沙盘），以及 14 篇共 16 处 `wiki-scene`（**9 处 WebGL 3D + 7 处精密 2D DOM/SVG**，支持 `Ctrl+\` / `⌘\` 停靠至右侧分屏对照阅读）。
- **交互式知识导览星图（[`/#/wiki?view=graph`](https://bailancaptain.github.io/infra-lab/#/wiki?view=graph)）**：围绕 `213` 篇词条提供三视角导览——**星系全景**、**`Spine-40` 八幕 40 篇顺读主干**（111 条内部 `builds-on` 零逆序）与 **调参影响半径**（54 篇参数页与 8 篇相关专题），支持日间瓷白（Porcelain）与夜间玄武岩（Basalt）双主题无缝切换。

<p align="center">
  <img src="docs/assets/preview-reader.webp" alt="源码实证阅读器：正文机制推导、互动显存卡尺与右侧源码钉点" width="100%" />
</p>

<p align="center">
  <img src="docs/assets/preview-galaxy.webp" alt="交互式知识导览星图：星系全景、Spine-40 主干与 1,071 条因果拓扑" width="100%" />
</p>

### 02 · 溪谷推理工坊（[`/#/journey`](https://bailancaptain.github.io/infra-lab/#/journey)）

把枯燥的推理架构图变成一座可漫步、可停驻读数的立体溪谷园区：

- **全书 213 篇实体映射**：主线按 `Spine-40` 八幕 40 章顺流展开，覆盖 40 座主院落、117 座延伸专题讲台（`M1`–`M117`）、54 枚铜轮参数阀与 2 座档案屏（`A1`–`A2`），任意站内搜索或正文链接均可直达对应装置位置（`?chapter=` / `?node=`），并可将当前工况参数一键带入推理工作台验算。
- **并排实验、专题与原版矢量动画**：支持同场景并排对比基线与优化机制、Porcelain 晴昼 / Basalt 月夜无缝切换、L0–L3 自适应 WebGL / Canvas2D 渲染降级，以及按需展开的 2D 矢量机制动画。

<p align="center">
  <img src="docs/assets/preview-journey.webp" alt="溪谷推理工坊：八幕 40 章实体院落、活水景观与交互读数漫游" width="100%" />
</p>

### 03 · 统一两幕推理工作台 Inference Workbench v4（[`/#/tools`](https://bailancaptain.github.io/infra-lab/#/tools)）

围绕「**先确定物理部署，再推演运行与性能**」与四类事实分离原则（模型结构 / 量化权重 / 软件版本支持 / 实测性能边界）统一组织，与独立模型目录（`/#/model?catalog=1`）及 5 级硬件透视（`/#/hardware`）双向传递部署状态：

| 工作台幕 / 联动入口 | 解决的工程问题 |
| --- | --- |
| **01 物理部署（`stage=deploy`）** | 逐 rank 权重、激活、预留与 KV 显存核算（覆盖 Atlas A2 / A3 / 310P / 950DT·950PR 及 `HiF8` / `MXFP8` / `MXFP4` 微块精度与超节点分析卡），支持单机混部与 PD 分离排布、910B3 实测异常档案与 `<5 MB` 轨迹摘要导入、A/B 方案对比、出版级 SVG/2× PNG 与单文件离线 HTML 工程评审报告导出，以及一键送入 `experiences/hardware` 3D 硬件装机视图 |
| **02 运行与性能（`stage=live`）** | 围绕当前部署方案联动步级请求调度总谱回放、单层 Live 算子 Roofline 散点带 + 独立 HCCL 集合通信带宽带、SLO 约束离散 Pareto 前沿（Chip/Die/Cluster + A→B 位移矢量）、T4 参数拐点探针、吞吐与尾延迟扫描曲线及多源离线压测对账（AISBench / `vllm bench serve` / `msServiceProfiler` / Prometheus `/metrics`） |

<p align="center">
  <img src="docs/assets/demo-workbench.webp" alt="推理工作台 v4 动态演示：01 物理部署拓扑与 02 运行与性能实测曲线联动" width="100%" />
</p>

<details>
<summary>展开查看高清静图：推理工作台 01 物理部署与单 Die 显存核算（1440×900）</summary>

<p align="center">
  <img src="docs/assets/preview-workbench.webp" alt="推理工作台物理部署拓扑、3D Atlas A3 双 Die 装机与 HBM 容量核算" width="100%" />
</p>

</details>

### 04 · 模型结构目录、3D 模型内部舞台与 5 级物理硬件透视

- **独立模型结构目录（[`/#/model?catalog=1`](https://bailancaptain.github.io/infra-lab/#/model?catalog=1)）与 3D 计算舞台（[`/#/model`](https://bailancaptain.github.io/infra-lab/#/model)）**：基于统一层图呈现 18 款精选模型（10 款教学与标定标尺 + 8 款 2026 Q4 开源旗舰 HF 真实快照）的真实层号、二维架构图、张量 3D 视图与 Rank 物理归属；独立 3D 逐层计算舞台支持 `Qwen3-8B`、`Qwen3-30B-A3B` 与 `GLM-5.3-Flash` 连续前向播放。
- **昇腾 5 级物理硬件钻取透视（[`/#/hardware`](https://bailancaptain.github.io/infra-lab/#/hardware)）**：基于 Draco 压缩（`-91%` 体积）程序化三维模型，从 **机柜 → 整机 → 模组/主板 → 芯片封装 → 昇腾 Die 内部（Cube/FixPipe vs UB/Vector）** 五级钻取，涵盖 Atlas 800T A2、Atlas 800I A3、Atlas 800 (300I Duo)、昇腾 950DT（含 950PR 工作台部署分析映射）及 NVIDIA DGX H100/B200/GB200 对照。

<p align="center">
  <img src="docs/assets/preview-model.webp" alt="模型结构目录：Qwen3-30B-A3B 三维等轴结构与 MoE 128 专家物理放置" width="100%" />
</p>

<p align="center">
  <img src="docs/assets/demo-hardware.webp" alt="昇腾 5 级物理硬件钻取动态演示：Rank 0 权重切分卡、整机展开与封装晶粒 AI Core 视图" width="100%" />
</p>

---

## 零克隆 AI Agent 集成（`@infra-lab/mcp` 与便携技能）

无需克隆本仓库，也无需安装 React、Three.js 或 Playwright，即可在 **Claude Code**、**Codex CLI**、**Cursor** 与 **Antigravity** 中直接调用 `infra-lab` 的 213 篇源码钉点知识库、18 款模型确定性昇腾算账引擎，以及离线 CLI（`summarize-trace` / `doctor --stdin --json` / `compare-versions`）。

### 1. 零克隆独立只读 MCP 服务（`npx -y @infra-lab/mcp`）

`@infra-lab/mcp` 零第三方运行时依赖（`"dependencies": {}`），内置预合成知识快照、分片索引、英文摘要元数据（`asciiAliases` / `enSummary`）及 **7 个只读工具**（3 个知识库检索 + 4 个与前端 `/#/tools` 同源的确定性昇腾仿真工具）：

| 工具名 | 类别 | 核心能力与输入输出 |
| --- | --- | --- |
| `wiki_search` | 知识检索 | 中/英文混合检索 213 篇词条、CLI 参数、环境变量与错误码，返回排序 ID、`asciiAliases`、`enSummary`、路径、证据等级与已核对版本 |
| `wiki_get_page` | 知识检索 | 按规范 ID 或历史别名读取完整预合成 Markdown 词条（含 frontmatter `repo@commit:path#Lstart-Lend` 源码钉点及适用词条的活跃双版本切片） |
| `wiki_neighbors` | 知识检索 | 返回词条双向有向因果邻接边（`builds-on` / `variant-of` / `conflicts-with` / `alternative-to`）及工程依据说明 |
| `ascend_plan_deploy` | 昇腾仿真 | 7 级冷启动显存、KV 容量、HCCL 缓冲与 Roofline 算账，支持全量 18 款目录模型或自定义 HF `config.json`（覆盖 `a2-64g` / `a2-32g` / `a3-die64g` / `310p-24g` / `950dt-128g` / `950pr-128g`） |
| `ascend_lint_serve_cmd` | 昇腾仿真 | 静态体检单机或 PD 分离（`command` + `decodeCommand`）`vllm serve` 启动脚本，检测硬错误、静默改写、环境变量分类与生效覆盖并附带源码锚点 |
| `ascend_reconcile_startup_log` | 昇腾仿真 | 将实机 `vllm-ascend` 启动日志与理论显存预算逐项对账（权重、非 KV 开销、可用 KV、ACLGraph 录图与 `1-u` 预留），自动脱敏凭据并支持 `targetRank` |
| `ascend_evaluate_workbench` | 昇腾仿真 | 运行与 `/#/tools` 推理工作台同源的完整评估器：支持 `mixed` / `pd` 拓扑，输出逐 rank 显存账本、18 款目录模型的 `ascendSupport()` 双版本官方兼容矩阵（自定义 `config.json` 返回 `null`）与 `deployPackTar` 导出阻塞项 |

**Claude Code（CLI 一键注册或项目级 `.mcp.json`）**：

```bash
claude mcp add infra-lab -- npx -y @infra-lab/mcp
```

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

**Codex CLI（CLI 一键注册）**：

```bash
codex mcp add infra-lab -- npx -y @infra-lab/mcp
```

**Cursor（`.cursor/mcp.json`） / Claude Desktop（`claude_desktop_config.json`）**：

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

> 如已克隆本地仓库并希望实时读取本地编辑中的 `wiki/` 文件，可将命令替换为 `pnpm --dir <本仓库绝对路径> -s wiki:mcp`。

### 2. 一键安装便携技能与多平台插件（`llm-wiki` / `vllm-error-trace`）

```bash
# 通过 @infra-lab/mcp 内置安装器部署至 Claude Code / Codex / Cursor
npx -y @infra-lab/mcp skills install --target claude
npx -y @infra-lab/mcp skills install --target codex
npx -y @infra-lab/mcp skills install --target cursor

# 通过 agentskills.io / Vercel Skills CLI 安装排障与查库技能
npx skills add BailanCaptain/infra-lab --skill vllm-error-trace
npx skills add BailanCaptain/infra-lab --skill llm-wiki

# 原生平台插件管理器一键接入
agy plugin install https://github.com/BailanCaptain/infra-lab   # Antigravity
# Claude Code: /plugin marketplace add BailanCaptain/infra-lab  ->  /plugin install infra-lab@infra-lab
# Codex CLI:   codex plugin marketplace add BailanCaptain/infra-lab  ->  codex plugin add infra-lab@infra-lab
# Cursor:      /add-plugin BailanCaptain/infra-lab
```

完整查库规矩与本地排障协议见 [`wiki/AGENTS-GUIDE.md`](wiki/AGENTS-GUIDE.md) 与便携技能 [`skills/vllm-error-trace/SKILL.md`](skills/vllm-error-trace/SKILL.md)（仓内镜像 [`.agents/skills/vllm-error-trace/SKILL.md`](.agents/skills/vllm-error-trace/SKILL.md)）。

---

## 快速开始（跨平台零硬件离线运行）

阅读全部知识页、导览星图、溪谷工坊、2D/3D 场景、推理工作台与 `Ctrl+K` 全文搜索，**不需要 NPU、CANN 驱动、模型权重或外部源码仓**。

**环境要求**：Node.js `22.21+` 或 `24.5+`，pnpm `10.x`（参见 [`package.json`](package.json)）。

```bash
# 1. 启用 pnpm 并安装依赖（Windows / macOS / Linux 通用）
corepack enable
pnpm install --frozen-lockfile

# 2. 直接启动前端开发服务器（无需先跑 pnpm wiki:build 或克隆上游源码仓）
# 浏览器打开 http://127.0.0.1:5173
pnpm dev
```

生产构建产物输出至 `dist/`，可直接托管至 GitHub Pages 或任意静态站点：

```bash
pnpm build
pnpm preview
```

### 静态站 vs 本地增强模式（CLI / 只读 MCP / 本地 AI 问答）

| 能力 | 静态构建（GitHub Pages / `pnpm dev`） | 本地增强（`pnpm dev:all` 或 CLI/MCP） |
| --- | --- | --- |
| 213 篇正文、`Spine-40`、星图、溪谷工坊、2D/3D、工作台、`Ctrl+K` 检索 | ✅ 100% 离线可用 | ✅ 可用 |
| 划词复制引用、源码行号抽屉（`WikiPanel`） | ✅ GitHub Pages 打包内置已引用源码切片；未克隆上游仓的本地 `pnpm dev` / `pnpm build` 提供 177 份归档 `wiki/raw/` 原文与精确行号 GitHub 直链 | ✅ 177 份 `wiki/raw/` 归档立即可读；执行 `pnpm wiki:clone --seeds wiki/seeds/vllm-ascend-code.yaml` 后解锁完整离线仓库源码切片与 `pnpm wiki:audit` |
| 页内 `/` 实时 AI 问答与 Drop 资料投喂审阅 | ❌ 静态站不连后端 | ✅ 仅绑定 `127.0.0.1:8790` + 配置本地/API 模型提供方 |

```bash
# 命令行同源检索 213 篇知识词条，其中含 54 篇正式参数页（235 项全量参数词典由站内 Ctrl+K 与 MCP 体检覆盖）
pnpm -s wiki:find "ACL Graph"

# 启动仓内实时只读 MCP 服务（零克隆方式见上方「零克隆 AI Agent 集成」）
pnpm wiki:mcp

# 同时启动前端 (http://127.0.0.1:5173) 与仅本机可访问的问答/审阅服务 (127.0.0.1:8790)
pnpm dev:all

# 查看工作区知识库状态 / 执行只读静态门禁 + 单元测试
pnpm lab status
pnpm lab verify
```

---

## 目录结构与依赖边界

```text
infra-lab/
├── src/
│   ├── design/            # Porcelain / Basalt 双主题光学令牌、阅读器与溪谷工坊（town/）样式
│   ├── sim/               # 模型规格、235 项参数词典、配置体检、部署与 A3 性能仿真、工坊仿真（零 React 依赖）
│   ├── viz2d/             # 确定性 2D 交互沙盘、工作台图元与溪谷工坊渲染（town/）
│   ├── content/           # 知识库 Schema、目录、Spine-40、全文检索引擎、VisualFact 与工坊站点映射（town/）
│   └── app/               # React 19 页面、阅读器、星图、溪谷工坊（town/）、两幕工作台（tools/workbench/）与模型目录（model/）
├── experiences/           # 独立 Three.js / WebGL 模型计算舞台（qwen-flow / glm-flow）与 5 级硬件探索（hardware）
├── public/                # 静态分发资产（10 套 Draco .glb 硬件模型、城市 .glb、解码器、45 张 .webp 插画）
├── wiki/                  # 213 篇 Markdown 词条、692 套图定义、versions.json、稀疏版本切片与 HANDBOOK
├── packages/mcp/          # 零克隆、零运行时依赖独立 @infra-lab/mcp 服务包（含便携技能安装器）
├── skills/                # 跨平台便携 Agent 技能（llm-wiki、vllm-error-trace，配套多平台插件清单）
├── server/                # 可选本地 loopback-only (127.0.0.1) 问答与审阅服务
├── scripts/               # 统一 CLI（lab.ts）、图编译、几何校验、行号审计、媒体录制与 MCP
├── tests/                 # Playwright 端到端测试套件（含快速 PR 预览冒烟 preview-smoke.spec.ts）
├── .agents/skills/        # 仓内 Agent 技能（含 vllm-error-trace 排障工作流）
└── docs/                  # 架构说明（ARCHITECTURE.md）、设计/写作/2D/3D 标准与实测基准
```

源码严格遵守单向依赖边界（由 `pnpm check:deps` 强校验）：

```text
design ← sim ← viz2d ← content ← app
```

完整架构说明见 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)。

---

## 验证与常见问题（FAQ）

```bash
pnpm lab verify             # 只读全量静态门禁（check:deps / lint / wiki:diagrams --check / wiki:lint / check:content / typecheck）+ 单元测试
pnpm test:integration       # 知识库与构建集成测试
pnpm wiki:gaps --check      # 扫描概念引用缺口
pnpm build                  # 生产构建（输出至 dist/）
pnpm wiki:svg-geometry      # Chromium 真实渲染矢量图几何校验（需先安装 Chromium 与中文字体）
pnpm test:e2e:preview tests/preview-smoke.spec.ts  # 跨平台基于 dist/ 预览服务的快速端到端冒烟验收
pnpm media:readme --dry-run                        # 预览 2x Retina README 展示媒体录制计划（加 --preset hero 预览双主题套图）
```

<details>
<summary>常见问题排查（Corepack / 127.0.0.1 / 上游源码克隆 / Chromium 与 CJK 字体 / 静态站问答）</summary>

- **浏览器打不开 `localhost:5173`**：部分 Windows 环境会将 `localhost` 解析到 IPv6 `::1`，请直接访问 **`http://127.0.0.1:5173`**。
- **何时需要运行 `pnpm wiki:build`**：仅在修改了 `wiki/` 下的页面、图或目录后再运行；`pnpm lab check` 与 `pnpm lab verify` 均为只读校验，不会自动改写 `registry.json` 或 `wiki/index.md`。
- **何时需要克隆上游源码仓（`pnpm wiki:clone`）**：日常阅读、工作台与构建均无需克隆（默认使用 177 份 `wiki/raw/` 归档与精确行号 GitHub 直链）；仅在需要本地离线查看全部上游仓库源码切片、执行全量 `pnpm wiki:audit` 或核验上游新 commit 时，再按需执行 `pnpm wiki:clone --seeds wiki/seeds/vllm-ascend-code.yaml`。
- **`pnpm wiki:svg-geometry` 或 `pnpm test:e2e:preview` 提示缺少浏览器或中文度量偏差**：运行 `npx playwright install chromium` 安装 Chromium；Linux 环境需安装 Noto CJK 字体（例如 Debian/Ubuntu：`sudo apt-get install -y fonts-noto-cjk`）。
- **静态页面上 `/` AI 问答不可用**：静态托管站（如 GitHub Pages）不连接后端，请使用离线 `Ctrl+K` 检索与划词复制；如需实时 AI 问答，请在本地运行 `pnpm dev:all` 并按页面设置接入模型提供方。

</details>

---

## 路线图、参与贡献与开源协议

- **性能优化架构与实测基准（v0.2）**：大 JSON 按需水合、10 套硬件 GLB 16/14-bit Draco `-91%` 压缩、两级分片检索 Worker、2D 沙盘懒加载与本地 `server/` 异步增量缓存架构及 `dist/` 实测对账见 [`docs/ROADMAP-PERF.md`](docs/ROADMAP-PERF.md)。
- **安全与信任边界**：漏洞上报方式与本地 `127.0.0.1` 服务安全边界见 [`SECURITY.md`](SECURITY.md)。
- **参与贡献**：外部贡献者 5 分钟快速贡献 Wiki 见 **[`docs/CONTRIBUTE-WIKI.md`](docs/CONTRIBUTE-WIKI.md)**；完整工程贡献流程与 PR 门禁见 **[`CONTRIBUTING.md`](CONTRIBUTING.md)**。

<details>
<summary>公开规范与工程文档索引</summary>

| 文档 | 说明 |
| --- | --- |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | 总体架构、六大模块入口、统一两幕推理工作台与模块依赖边界 |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | 贡献流程、PR 必跑门禁与提 Issue 规范 |
| [`SECURITY.md`](SECURITY.md) | 安全响应流程与本地服务信任边界 |
| [`docs/DESIGN.md`](docs/DESIGN.md) | Porcelain / Basalt 双主题视觉设计规范与矩阵色板 |
| [`docs/wiki-writing-standard.md`](docs/wiki-writing-standard.md) | 知识库写作、双版本基线与 2D 矢量图规范 |
| [`docs/2d-teaching-standard.md`](docs/2d-teaching-standard.md) | 页内 2D 交互沙盘工程标准 |
| [`docs/3d-teaching-standard.md`](docs/3d-teaching-standard.md) | 教学 3D 与交互机制图验收标准 |
| [`docs/ROADMAP-PERF.md`](docs/ROADMAP-PERF.md) | v0.2 性能优化架构与实测基准 |
| [`wiki/HANDBOOK.md`](wiki/HANDBOOK.md) | 知识库 Schema、切片规则与维护协议 |
| [`wiki/AGENTS-GUIDE.md`](wiki/AGENTS-GUIDE.md) | 外部 Agent 只读查库指南（直读 / `wiki:find` / MCP） |
| [`docs/wiki-assets-and-attribution.md`](docs/wiki-assets-and-attribution.md) | 许可证边界、图形插画与上游 Apache-2.0 署名归属 |

</details>

- 站内引用的 `vLLM` 与 `vLLM-Ascend` 源码片段以及 `public/draco/` 解码器遵循各自上游 **Apache-2.0** 协议，详见 [`docs/wiki-assets-and-attribution.md`](docs/wiki-assets-and-attribution.md)。
- 本项目自有代码与原创内容基于 **[MIT 许可证](LICENSE)** 开源。
