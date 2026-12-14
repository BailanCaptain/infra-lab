<div align="center">

# infra-lab · 《大模型推理之旅》

**把 vLLM 与 vLLM-Ascend 的底层执行链路、显存账本、多卡并行与线上排障，变成可交互、可验算、可逐行对照源码的开源推理实验室。**

*An interactive, zero-hardware open-source lab for LLM inference engineering focused on **vLLM** and **Huawei Ascend (`vllm-ascend`)**.*
*Explore 206 source-pinned wiki entries across four active versions (`v0.30.0` / `v0.32.0rc` / `v0.34.0` / `main`), 696 verified vector diagrams, 2D/3D interactive stages, and an all-in-one Inference Studio workbench directly in your browser.*
*Fully offline-capable as a static web app, with optional local CLI, read-only MCP server, and loopback-only AI Q&A.*

[![License: MIT](https://img.shields.io/badge/License-MIT-black.svg)](LICENSE)
[![CI](https://github.com/BailanCaptain/infra-lab/actions/workflows/ci.yml/badge.svg)](https://github.com/BailanCaptain/infra-lab/actions/workflows/ci.yml)
[![在线体验](https://img.shields.io/badge/在线体验-GitHub_Pages-087f73.svg)](https://bailancaptain.github.io/infra-lab/)
[![Baseline](https://img.shields.io/badge/vllm--ascend-v0.30.0_%7C_v0.32.0rc_%7C_v0.34.0_%7C_main-c78300.svg)](wiki/index.md)
[![Knowledge Base](https://img.shields.io/badge/知识库-206_篇源码词条_%7C_249_项参数-4c65b6.svg)](wiki/index.md)

[在线体验](https://bailancaptain.github.io/infra-lab/) · [全书总目](https://bailancaptain.github.io/infra-lab/#/?section=toc) · [知识星图](https://bailancaptain.github.io/infra-lab/#/wiki?view=graph) · [推理工作台](https://bailancaptain.github.io/infra-lab/#/tools) · [3D 模型舞台](https://bailancaptain.github.io/infra-lab/#/model) · [3D 硬件透视](https://bailancaptain.github.io/infra-lab/#/hardware)

</div>

<p align="center">
  <img src="docs/assets/preview-cover.png" alt="infra-lab 3D 算力之城首页与全书总目" width="100%" />
</p>

---

## 为什么做这个项目

做大模型推理工程（尤其是面向 **vLLM** 与 **昇腾 NPU / vLLM-Ascend**）时，真正卡住进度的往往不是概念本身，而是下面三类具体问题：

- **显存账算不清**：标称 `64 GiB` 的昇腾 910B3，为什么进程可见总显存只有 `60.96 GiB`？为什么 `gpu_memory_utilization = 0.92` 建完 KV 池没有报错，却在 `ACLGraph` 录图阶段触发 `EZ9999` OOM？
- **多卡报错分不清主次**：8 卡推理满屏刷 `HCCL EI0002` 通信超时，究竟是网络故障，还是某一张卡先一步 OOM 或算子挂死拖垮了整个集合通信组？单机 8 卡、16-Die 与 32-Die `2× Atlas A3` 什么时候该切 PD 分离？
- **文档与源码对不上**：CLI 参数、`additional_config` 与环境变量跨版本静默改写或废弃，看二手总结永远差一层真相。

`infra-lab` 不需要本机具备 NPU、CANN 驱动或几十 GB 模型权重——打开浏览器，就能把每一步算清、看透，并逐行对齐到固定 commit 的真实源码。

---

## 核心模块

### 01 · 源码钉点知识库与导览星图

> **12 个主题目录 · 206 篇正式词条（155 概念/特性 + 45 参数 + 6 来源/PR）· `Spine-40` 八幕 40 篇零逆序顺读主干 · 1,031 条因果边**

按一条推理请求的真实生命期组织顺读主干（[从第 01 篇开始阅读](https://bailancaptain.github.io/infra-lab/#/wiki/request-overview)）：

```text
Tokenization → QKV / GQA / MLA → PagedAttention Block Table
  → 达芬奇 Cube / Vector 流水线 → HCCL 集合通信 → PD 分离 → 7 级冷启动显存画像
```

- **四版本源码钉点**：以 `vllm-ascend v0.30.0 (c09d3e20)` 与 `vllm (ced6857a)` 为主基线，统一追踪活跃四版本窗口 **`v0.30.0` / `v0.32.0rc` / `v0.34.0` / `main`** 的演进差异与精确行号；右侧 `WikiPanel` 锚定对应源码证据，点击即可高亮行号核对。
- **离线直达与可选本地问答**：静态站支持全库即时检索（`Ctrl+K` / `Cmd+K`，跨篇章、249 项昇腾参数、故障签名与工作台动作，粘贴含 `--api-key` 等凭据命令时自动脱敏）与划词复制引用；本地启动 `pnpm dev:all` 并配置模型提供方后，可进一步按 `/` 结合当前页源码进行本地 AI 追问。
- **交互式知识导览星图（[`/#/wiki?view=graph`](https://bailancaptain.github.io/infra-lab/#/wiki?view=graph)）**：围绕 `206` 篇词条与 `1,031` 条因果边提供三视角导览——**星系全景**、**`Spine-40` 八幕 40 篇顺读主干**（111 条内部 `builds-on` 零逆序）与 **53 项调参影响半径**，支持日间瓷白（Porcelain）与夜间玄武岩（Basalt）双主题无缝切换。

<p align="center">
  <img src="docs/assets/preview-reader.png" alt="源码实证阅读器：正文机制推导、右侧源码行号核对与页边注" width="100%" />
</p>

<p align="center">
  <img src="docs/assets/preview-galaxy.png" alt="交互式知识导览星图：星系全景、Spine-40 主干与 1,031 条因果拓扑" width="100%" />
</p>

### 02 · F006 推理工作台 Inference Studio（[`/#/tools`](https://bailancaptain.github.io/infra-lab/#/tools)）

围绕「**先确定模型与权重，再设计推理部署**」统一组织，左侧共享模型、量化精度、软硬件与部署参数上下文；支持直接粘贴 `config.json`、`vllm serve` 启动命令、报错堆栈或压测结果自动分流，并内置 **25 份真实故障排障样例**与 **8 关生产故障实战演练**。

| 主视图 | 解决的工程问题 |
| --- | --- |
| **部署拓扑（`topology`）** | 逐 rank 权重、激活、预留与 KV 准入显存核算（覆盖 Atlas A2 / A3 / 310P / 950DT），支持独立实例与 PD 分离排布，直接联动 `experiences/hardware` 3D 硬件显存透视 |
| **模型结构（`model`）** | 基于统一层图展示真实层号、二维架构图、张量 3D 视图与分步播放，清晰区分逻辑张量与设备分片 |
| **性能分析（`performance`）** | 分层呈现服务目标、公开实测对照（A3 / A2 / 910B4 / 950DT）、PD 跨池传输、算子耗时来源、混部/分池回放、规模推算与本地压测导入对账（公开数据误差与边界透明标示） |
| **配置检查（`check`）** | 集成启动命令反算、基于 249 项昇腾参数词典的静态体检与 `v0.30.0 → v0.32.0rc → v0.34.0 → main` 跨版本核查、调优旋钮雷达、25 例多卡因果排障（拆分首错根因与级联超时）与 8 关生产故障实战演练 |

<p align="center">
  <img src="docs/assets/preview-workbench.png" alt="推理工作台与多卡因果排障 / 3D 整机透视" width="100%" />
</p>

<details>
<summary>展开查看：部署与性能对比视图及 1:1 机制矢量图</summary>

<p align="center">
  <img src="docs/assets/preview-pareto.png" alt="昇腾集群部署方案对比与性能分析视图" width="100%" />
</p>

<p align="center">
  <img src="docs/assets/preview-diagram.png" alt="MoE 专家路由与通信机制 1:1 矢量图" width="100%" />
</p>

</details>

### 03 · 2D / 3D 交互推理实验室

- **696 套机制矢量图与 38 张剖面插画**：涵盖注意力计算、KV 块表、MoE 通信、量化布局与芯片存储层级，全量通过 Chromium 真实渲染几何校验（零越界、零碰撞、清晰可读），支持灯箱缩放细读。
- **随文参数卡尺、8 座 2D 沙盘与 6 模式公式尺**：显存与并行核心篇章内嵌交互式 HBM / TP 参数卡尺、8 座 SHA-256 指纹锁定 2D 交互沙盘以及 6 模式 `FormulaRuler`。
- **16 处页内交互场景 + 独立 3D 模型与硬件舞台**：14 篇核心页共 16 处 `wiki-scene`（**9 处 WebGL 3D + 7 处精密 2D Canvas**，支持 `Ctrl+\` / `⌘\` 停靠至右侧分屏对照阅读），配合独立的 [3D 模型逐层计算舞台（`Qwen3-8B` / `Qwen3-30B-A3B` / `GLM-5.3-Flash`）](https://bailancaptain.github.io/infra-lab/#/model) 与 [昇腾五级物理硬件钻取透视](https://bailancaptain.github.io/infra-lab/#/hardware)。

---

## 快速开始（跨平台零硬件离线运行）

阅读全部知识页、导览星图、2D/3D 场景、推理工作台与 `Ctrl+K` 全文搜索，**不需要 NPU、CANN 驱动、模型权重或外部源码仓**。

**环境要求**：Node.js `22.21+` 或 `24.5+`，pnpm `10.x`（参见 [`package.json`](package.json)）。

```bash
# 1. 启用 pnpm 并安装依赖（Windows / macOS / Linux 通用）
corepack enable
pnpm install --frozen-lockfile

# 2. 直接启动前端开发服务器（无需先跑 pnpm wiki:build）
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
| 206 篇正文、`Spine-40`、星图、2D/3D、推理工作台、`Ctrl+K` 检索 | ✅ 100% 离线可用 | ✅ 可用 |
| 划词复制引用、源码行号抽屉 | ✅ 离线可用 | ✅ 可用 |
| 页内 `/` 实时 AI 问答与 Drop 审阅工作流 | ❌ 静态站不连后端 | ✅ 仅绑定 `127.0.0.1:8790` + 配置本地/API 模型提供方 |

```bash
# 命令行同源检索 206 篇词条与昇腾参数
pnpm -s wiki:find "ACL Graph"

# 启动只读 MCP 服务（3 个知识检索工具 + 4 个确定性昇腾仿真工具）
pnpm wiki:mcp

# 同时启动前端 (http://127.0.0.1:5173) 与仅本机可访问的问答/审阅服务 (127.0.0.1:8790)
pnpm dev:all

# 查看工作区知识库状态 / 执行全量静态门禁 + 单元测试
pnpm lab status
pnpm lab verify
```

外部 Agent（Claude Code / Codex / Cursor）接入配置见 [`wiki/AGENTS-GUIDE.md`](wiki/AGENTS-GUIDE.md)；本地排查 vLLM / vLLM-Ascend 报错也可使用仓内技能 [`.agents/skills/vllm-error-trace/`](.agents/skills/vllm-error-trace/SKILL.md)。

---

## 目录结构与依赖边界

```text
infra-lab/
├── src/
│   ├── design/            # Porcelain / Basalt 双主题光学令牌与样式
│   ├── sim/               # 模型规格、249 项参数词典、部署与 A3 性能仿真、排障与闯关（零 React 依赖）
│   ├── viz2d/             # 确定性 2D 交互沙盘与图元渲染
│   ├── content/           # 知识库 Schema、目录、Spine-40、全文检索引擎与 VisualFact
│   └── app/               # React 19 页面、阅读器、星图、F006 推理工作台（tools/studio/）与 3D 场景
├── experiences/           # 独立 Three.js / WebGL 模型计算舞台与 5 级硬件探索模块
├── public/                # 静态分发资产（.glb 模型、Draco 解码器、.webp 剖面插画与字体）
├── wiki/                  # 206 篇 Markdown 词条、696 套图定义、版本 slices/seeds 与 HANDBOOK
├── server/                # 可选本地 loopback-only (127.0.0.1) 问答与审阅服务
├── scripts/               # 统一 CLI（lab.ts）、图编译、几何校验、行号审计与 MCP
├── tests/                 # Playwright 端到端测试套件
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
pnpm lab verify             # 静态全检（check:deps / lint / wiki:diagrams / wiki:lint / check:content / typecheck）+ 单元测试
pnpm test:integration       # 知识库与构建集成测试
pnpm wiki:gaps --check      # 扫描概念引用缺口
pnpm build                  # 生产构建（输出至 dist/）
pnpm wiki:svg-geometry      # Chromium 真实渲染矢量图几何校验（需先安装 Chromium 与中文字体）
pnpm test:e2e:preview       # 跨平台基于 dist/ 预览服务的 Playwright 端到端验收
```

<details>
<summary>常见问题排查（Corepack / 127.0.0.1 / Chromium 与 CJK 字体 / 静态站与本地问答）</summary>

- **浏览器打不开 `localhost:5173`**：部分 Windows 环境会将 `localhost` 解析到 IPv6 `::1`，请直接访问 **`http://127.0.0.1:5173`**。
- **何时需要运行 `pnpm wiki:build`**：仅在修改了 `wiki/` 下的页面、图或目录后再运行；单纯克隆后体验网站直接运行 `pnpm dev` 即可，避免脏化已入库的生成索引。
- **`pnpm wiki:svg-geometry` 或 `pnpm test:e2e:preview` 提示缺少浏览器或中文度量偏差**：运行 `npx playwright install chromium` 安装 Chromium；Linux 环境需安装 Noto CJK 字体（例如 Debian/Ubuntu：`sudo apt-get install -y fonts-noto-cjk`）。
- **静态页面上 `/` AI 问答不可用**：静态托管站（如 GitHub Pages）不连接后端，请使用离线 `Ctrl+K` 检索与划词复制；如需实时 AI 问答，请在本地运行 `pnpm dev:all` 并按页面设置接入模型提供方。

</details>

---

## 路线图、参与贡献与开源协议

- **性能优化架构与实测基准（v0.2）**：Studio Worker 去重与大 JSON 按需水合、硬件 GLB 16/14-bit Draco `-91%` 压缩、两级分片检索 Worker、2D 沙盘懒加载与本地 `server/` 异步增量缓存架构及 `dist/` 实测对账见 [`docs/ROADMAP-PERF.md`](docs/ROADMAP-PERF.md)。
- **安全与信任边界**：漏洞上报方式与本地 `127.0.0.1` 服务安全边界见 [`SECURITY.md`](SECURITY.md)。
- **参与贡献**：欢迎提交勘误、补充新版本/新卡型规则或完善源码词条，贡献流程与 PR 门禁见 **[`CONTRIBUTING.md`](CONTRIBUTING.md)**。

<details>
<summary>公开规范与工程文档索引</summary>

| 文档 | 说明 |
| --- | --- |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | 总体架构、F006 推理工作台与模块依赖边界 |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | 贡献流程、PR 必跑门禁与提 Issue 规范 |
| [`SECURITY.md`](SECURITY.md) | 安全响应流程与本地服务信任边界 |
| [`docs/DESIGN.md`](docs/DESIGN.md) | Porcelain / Basalt 双主题视觉设计规范与矩阵色板 |
| [`docs/wiki-writing-standard.md`](docs/wiki-writing-standard.md) | 知识库写作、四版本基线与 2D 矢量图规范 |
| [`docs/2d-teaching-standard.md`](docs/2d-teaching-standard.md) | 页内 2D 交互沙盘工程标准 |
| [`docs/3d-teaching-standard.md`](docs/3d-teaching-standard.md) | 教学 3D 与交互机制图验收标准 |
| [`docs/ROADMAP-PERF.md`](docs/ROADMAP-PERF.md) | v0.2 性能优化架构与实测基准 |
| [`wiki/HANDBOOK.md`](wiki/HANDBOOK.md) | 知识库 Schema、切片规则与维护协议 |
| [`wiki/AGENTS-GUIDE.md`](wiki/AGENTS-GUIDE.md) | 外部 Agent 只读查库指南（直读 / `wiki:find` / MCP） |
| [`docs/wiki-assets-and-attribution.md`](docs/wiki-assets-and-attribution.md) | 许可证边界、图形插画与上游 Apache-2.0 署名归属 |

</details>

- 站内引用的 `vLLM` 与 `vLLM-Ascend` 源码片段以及 `public/draco/` 解码器遵循各自上游 **Apache-2.0** 协议，详见 [`docs/wiki-assets-and-attribution.md`](docs/wiki-assets-and-attribution.md)。
- 本项目自有代码与原创内容基于 **[MIT 许可证](LICENSE)** 开源。
