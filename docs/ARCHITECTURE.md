# infra-lab 总体架构说明

`infra-lab` 是一个面向大模型推理工程（以 `vLLM` / `vLLM-Ascend` 与昇腾硬件为主线）的交互式可视化知识库与推理工程工作台。本文档记录当前正式运行的架构边界、路由入口、知识库与工作台设计，以及核心数据流。

## 1. 产品形态与路由入口

| 路由 | 页面入口 | 核心职责 |
|---|---|---|
| `/` · `/#/home` | `src/app/pages/IntroPage.tsx` | 3D 算力城市开场页，直达知识库、推理工作台与 3D 探索（`/#/archive/home` 保留历史兼容） |
| `/#/wiki` · `/#/wiki/:id` | `src/app/pages/WikiPage.tsx` | 12 主题目录 `206` 篇正式知识页、`Spine-40` 八幕 40 篇零逆序顺读主干、1,031 条因果关系图谱、页内 2D/3D 交互场景、页边注与 `WikiPanel` 证据/问答侧栏 |
| `/#/journey` | `src/app/pages/JourneyPage.tsx` → `experiences/pixel-journey/` | 双层等距像素工坊。操控技师沿楼梯漫步，鼠标点击工位、章节或专题后在原场景播放。主线八幕联动 40 篇顺读文章，原屏提供并排对比。楼下四台设备按需加载调参实验，独立保留主线进度 |
| `/#/tools` | `src/app/pages/ToolsPage.tsx` → `StandaloneDiagnosticShell.tsx` / `Studio.tsx` | **F006 推理工作台（Inference Studio）**：以选定模型、权重、软硬件与负载为中心，聚合「部署拓扑 · 模型结构 · 性能分析 · 配置检查」四视图（独立诊断深链 `?tab=doctor\|troubleshoot\|knobs\|wargame` 先行挂载轻量 `StandaloneDiagnosticShell`，按需原地升级完整工作台） |
| `/#/model` | `src/app/pages/ExperiencePage.tsx` / `Studio(modelOnly)` | 3D 模型内部计算舞台（`Qwen3-8B` / `Qwen3-30B-A3B` / `GLM-5.3-Flash`）与结构目录入口 |
| `/#/hardware` | `src/app/pages/ExperiencePage.tsx` | 5 级物理硬件钻取探索（数据中心 → 机柜 → 服务器 → 模组/主板 → 昇腾 NPU / AI Core） |

顶部导航（`src/app/SiteNav.tsx`）统一提供「首页 · 知识库 · 工坊 · 模型 · 硬件 · 工作台」六入口，支持日间瓷白（Porcelain）与夜间玄武岩（Basalt）双主题切换。

## 2. 技术栈与严格单向依赖边界

- **前端与仿真**：Vite 8 + React 19 + TypeScript + Tailwind CSS v4 + Zustand + Three.js + KaTeX。
- **单向分层依赖**（由 `scripts/check-deps.ts` / `pnpm check:deps` 强校验，越层即失败）：

```text
design  ←  sim  ←  viz2d  ←  content  ←  app
```

| 层级 | 目录 | 职责与约束 |
|---|---|---|
| `design` | `src/design/` | 全站光学与主题令牌（`tokens.css`、`font-families.css`、`reader-palette.css`、`wiki.css`、`tools.css`），禁止依赖 React / Zustand |
| `sim` | `src/sim/` | 纯 TypeScript 模型规格（`modelspec/`）、版本支持矩阵、部署与 KV 准入核算、Atlas A3 性能回放与规模推算（`pareto/a3/`）、参数目录与冲突引擎（`knobs/`）、排障与实战演练（`troubleshoot/`），禁止依赖 React / Zustand |
| `viz2d` | `src/viz2d/` | 确定性 2D 教学交互画布与图元渲染组件 |
| `content` | `src/content/` | 知识库元数据、目录（`toc.ts`）、顺读主干（`reading-paths.ts`）、证据校验（`evidence-schema.ts`）、全文检索引擎（`retrieve.ts`）、`VisualFact` 守恒定义与章节映射 |
| `app` | `src/app/` | 页面路由、阅读器、交互场景引擎（`wiki/scene-engine/`、`wiki/scenes-2d/`）、推理工作台（`tools/studio/`）与模型结构视图（`model/`） |

此外，仓库根目录下还有两个活跃运行时资产/体验目录：
- `experiences/`：独立的 Three.js / WebGL 与 2.5D Canvas 交互体验模块（`pixel-journey/`、`hardware/`、`qwen-flow/`、`glm-flow/` 等），由 `JourneyPage.tsx`、`ExperiencePage.tsx` 与 `Studio` 的 `Board.tsx` 按需动态导入。
- `public/`：静态分发资产，包含 `.glb` 3D 模型、Draco 解码器、`.webp` 透明去底教学插画（`public/wiki-illustrations/`）与字体/体验静态资源。

## 3. F006 推理工作台（Inference Studio）架构

`/#/tools` 统一挂载 `src/app/tools/studio/Studio.tsx`，遵循「**先确定部署对象，再设计推理服务**」的四类事实分离原则：

| 工程问题 | 工作台展示依据 | 缺依据时的边界处理 |
|---|---|---|
| 部署哪版模型 | 模型仓库、固定 revision、配置来源与快照日期（`src/sim/modelspec/catalog.ts`） | 标注结构来源，允许估算，区分“结构已核验”与“引擎已支持” |
| 使用哪份权重 | 量化仓库、固定 revision、量化描述与保留高精度模块 | 仅按候选精度试算，不假定公开权重已存在 |
| 哪个版本能运行 | 四套软件环境版本矩阵（`src/sim/modelspec/support/index.ts`）、适配记录与限制 | 规则检查与版本适配结论分开呈现 |
| 能达到什么性能 | 绑定模型、权重、软硬件、拓扑、启动参数与负载口径的实测记录 | 展示可参考记录及差异，缺数据时不伪造预测值 |

### 3.1 四大主视图与嵌入式诊断面板

- **部署拓扑（`Topology.tsx` + `Board.tsx`）**：统一逐 rank 权重、激活、预留与 KV 显存核算（`deployCalculator.ts`、`kvAdmission.ts`），复用 `experiences/hardware/` 3D 硬件视图；支持独立实例与 PD 分离拓扑。
- **模型结构（`src/app/model/ModelStructure.tsx`）**：由统一层图（`src/sim/modelspec/graph.ts`）驱动二维架构图（`Architecture.tsx`）、张量 3D 场景（`ModelScene.tsx`）与分步播放器（`LayerPlayer.tsx`），清晰区分逻辑张量与设备分片。
- **性能分析（`PerformanceView.tsx`）**：分层呈现服务目标（`ServiceGoals.tsx`）、公开实测对照（`ObservedPeers.tsx`、`ReferenceExplorer.tsx`）、PD 跨池传输（`PdTransfer.tsx`）、设备算子计时（`DeviceSteps.tsx`）、混部/分池回放与规模推算（`CapacityReplay.tsx`、`PoolReplay.tsx`、`PoolSizing.tsx`、`CandidateReplayPanel.tsx`）；重型算子与实测 JSON 表通过 `SimJsonLoader`（`src/sim/shared/simJsonLoader.ts`）单副本按需水合，计算密集型搜索、回放与本地测量/轨迹解析统一通过单一 `studio.worker.ts`（动态分包 `studioImportTasks.ts` / `studioComputeTasks.ts` + 控制器级热复用租约池 `studioWorkerClient.ts`）执行。
- **配置检查（`Diagnostics.tsx`）**：围绕当前模型上下文集成启动命令反算（`ScriptImport.tsx`）、启动配置体检（`ConfigDoctor`）、昇腾调优旋钮雷达（`AscendKnobRadar`）、日志排障（`TroubleshootWorkbench`，内置 25 份真实故障样例）与故障实战闯关（`IncidentWarGame`，8 关）；兼容旧工作台深链（`navigation.ts`、`route.ts`）。

## 4. 知识库、双入口阅读与多媒介教学

- **唯一正式正文与双正交入口**：
  - **全景目录（`src/content/wiki/toc.ts`）**：`12` 个主题目录、`206` 篇正式页（`155` 概念/特性页 + `45` 参数页 + `6` 来源/PR 档案），覆盖完整知识检索与速查字典。
  - **八幕 40 篇顺读主干（`src/content/wiki/reading-paths.ts`）**：`Spine-40`（`4+6+2+4+6+7+6+5 = 40` 篇），经 `registry.json` 校验内部 `111` 条 `builds-on` 依赖严格零逆序，配合 `extensionStart` 单一出口衔接工程延伸区。
- **活跃四版本基线窗口**：`releases/v0.30.0`（默认主基线，`c09d3e20` + `vllm@ced6857a`） | `releases/v0.32.0rc`（`8b228fa5`） | `releases/v0.34.0`（`4fdaeb39`） | `main`（`d9945916`），以 `Qwen3-8B`（Dense GQA）与 `Qwen3-30B-A3B`（MoE）为主线教学标尺，第 9 部分 `cases` 承载 `GLM-5.3-Flash` 与 `DeepSeek-V4.1-Flash` 全案。详见 [wiki-writing-standard.md](wiki-writing-standard.md)。
- **四媒介教学体系**：
  - 静态图：`wiki/diagrams/` 下 `696` 套矢量机制图与 `38` 张透明去底 `PLATE` 剖面插画（`public/wiki-illustrations/*.webp`，由 `pnpm wiki:diagrams --check` 与 Chromium `pnpm wiki:svg-geometry` 双门禁守护）。
  - 2D 交互沙盘：8 座 SHA-256 指纹锁定的页内交互沙盘（`docs/2d-teaching-standard.md`）与 6 模式 `FormulaRuler` 交互公式尺。
  - 交互机制场景：14 篇核心页共 16 处 `wiki-scene`（9 处 WebGL 3D + 7 处精密 2D Canvas），共享确定性教学模型并遵守 [3d-teaching-standard.md](3d-teaching-standard.md)。

## 5. LLM-Wiki 检索与本地审阅服务

- **离线静态站 vs 本地增强模式**：
  - 静态构建（如 GitHub Pages）100% 离线运行，提供两级分片全文检索（`Ctrl+K` / `Cmd+K`，由 `src/content/wiki/tiered-index.ts` 产出 `tier0` 锚定轻索引 + 64 桶 FNV-1a 正文分片，在独立 `search.worker.ts` 后台线程执行零主线程阻塞检索）、概念速查、证据抽屉、全功能推理工作台与 2D/3D 交互场景（硬件 `.glb` 采用 Draco 压缩并通过 `src/app/three/gltfLoader.ts` 引用计数共享解码器）；共享检索引擎核心位于 `src/content/wiki/search-core.ts`（由 `retrieve.ts` 统一导出）。
  - 本地运行 `pnpm dev:all` 时启动 `server/`（严格仅绑定 `127.0.0.1`，拒绝非 loopback/跨源请求，基于 `server/workspace-cache.ts` 异步增量缓存、`fs.watch` 实时标脏与 `/api/wiki/pages` 轻目录 `ReaderManifest` + 单页按需 `/api/wiki/pages/:id` 协议），解锁本地 AI 问答（`/`）、材料投喂（Drop）与审阅发布流；命令行与 Agent 侧通过 `pnpm -s wiki:find` 与只读 MCP（`pnpm wiki:mcp`）复用同一检索口径。
- **统一工程命令**：`scripts/lab.ts` 提供 `pnpm lab status`、`pnpm lab check`、`pnpm lab verify` 与 `pnpm lab build` 统一入口。

## 6. 历史课程章号兼容索引

为兼容知识页 frontmatter 中的历史 `chapters` 标签，系统保留 `00` · `01` · `02` · `03` · `04` · `05` · `06` · `07` · `08` · `09` · `10` · `11` · `12` · `13` · `14` · `15` · `16` · `17` · `18` · `19` · `20` · `21` 共 22 个编号（标题映射单一定义于 `src/content/chapters.ts` 与 `src/content/wiki/chapters.ts`）。
