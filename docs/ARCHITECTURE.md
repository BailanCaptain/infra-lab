# infra-lab 总体架构说明

`infra-lab` 是一个面向大模型推理工程（以 `vLLM` / `vLLM-Ascend` 与昇腾硬件为主线）的交互式可视化知识库与推理工程工作台。本文档记录当前正式运行的架构边界、路由入口、知识库与工作台设计，以及核心数据流。

## 1. 产品形态与路由入口

| 路由 | 页面入口 | 核心职责 |
|---|---|---|
| `/` · `/#/home` | `src/app/pages/HomePage.tsx` | 3D 算力城市开场页，直达知识库、推理工作台与 3D 探索（`/#/archive/home` 保留历史兼容） |
| `/#/wiki` · `/#/wiki/:id` | `src/app/pages/WikiPage.tsx` | 12 主题目录 `213` 篇正式知识页、`Spine-40` 八幕 40 篇零逆序顺读主干、因果关系图谱、页内 2D/3D 交互场景、页边注、`WikiPanel` 证据/问答侧栏与一键源码勘误入口 |
| `/#/journey` | `src/app/pages/JourneyPage.tsx` → `src/app/town/WaterTown.tsx` | 溪谷推理工坊（桌面端 `>= 1024px`）。`3·2·3` 八幕聚落 40 章对应一幕一零切镜主动画 + 可选 2D 矢量画卷、并排对照、四门专题与 38 位原位像素 RPG 匠人互动；全部 213 篇知识页收纳于 8 座行会藏书亭 |
| `/#/tools` | `src/app/pages/ToolsPage.tsx` → `src/app/tools/workbench/InferenceWorkbench.tsx` | **统一两幕推理工作台（Inference Workbench）**：围绕选定模型、权重、软硬件与负载聚合「01 物理部署 · 02 运行与性能」两幕；含跨舞台因果高亮、`Qwen3-VL` ViT + EC-Cache 开关、`T4` 参数拐点探针与多源离线压测对账（AISBench / `vllm bench serve` / `msServiceProfiler` / Prometheus） |
| `/#/model` | `src/app/pages/ExperiencePage.tsx` → `ModelCatalogExplorer.tsx` | 独立模型结构目录（`?catalog=1`）与 3D 模型内部计算舞台（`Qwen3-8B` / `Qwen3-30B-A3B` / `GLM-5.3-Flash`） |
| `/#/hardware` | `src/app/pages/ExperiencePage.tsx` | 5 级物理硬件钻取探索（机柜 → 整机 → 模组/主板 → 芯片封装 → 昇腾 Die 内部 Cube/FixPipe 与 UB/Vector 数据流） |

顶部导航（`src/app/SiteNav.tsx`）统一提供「首页 · 知识库 · 工坊 · 模型 · 硬件 · 工作台」六入口，支持日间瓷白（Porcelain）与夜间玄武岩（Basalt）双主题切换。

### 1.1 溪谷推理工坊

正式入口 `/#/journey` 和仅开发可见的 `/#/dev/water-town` 挂载同一组件。用 `?chapter=18` 或 `?chapter=paged-attention` 定位主线，用 `?node=paged-attention` 打开实物读数或藏书亭正文入口。另有 `?index`、`?act=5&step=2`、`?lesson=network`、`?map=1`、`?free=1`，以及保留历史兼容的 `?game=1..4`（直达 `#19/#20/#21/#35` 对应原位像素 RPG 匠人站）。工坊内的站内搜索直接定位，其他页面可用 Shift + Enter 跳到同一位置，正文提供返回对应节点的链接。

- `src/sim/town/` 定义 `3·2·3` 八幕聚落（`enclaves.ts`）、地形与通行网格（`world.ts`、`navigation.ts`）、渡轮航线（`waypoints.ts`）、38 位匠人微机关状态机（`rpgStation.ts`）、柴犬陪伴步态（`shibaCompanion.ts`）、顺序解锁状态（`progression.ts`）与教学样本（`samples.ts`、`demonstration.ts`）。早期独立的 4 关 Web Worker 仿真（`simulation.worker.ts`）与 `F` 键 `288×162` 追踪小窗已退役并收编为原位像素 RPG 互动。
- `src/viz2d/town/` 从同一份状态构建正交三维场景和按需懒加载的 L3 俯视图。`atlas.ts` 单遍缓存像素化瓦片供反照率与浮雕复用；`webgl.ts` 保持 `L0` 独显全规格（`2048²` 阴影、12-tap SSAO、16-tap 景深、`HalfFloat` HDR）并为 `L1/L2` 核显按档缩放阴影与景深；`stage.ts` 与 `mount.ts` 将瞬态 WebGL 槽位回收（`evict()`）与真实上下文丢失（`fallback(true)`）解耦，在用户再次交互或切回前台时自动恢复原档位 WebGL。
- `src/content/town/` 把 40 个主院、117 座延伸专题讲台（`M1`–`M117`）、54 枚铜轮参数阀和 2 座档案屏（`A1`–`A2`）映射到全部 213 篇知识页并归档至 8 座分区行会藏书亭（`guildPavilions.ts`）。冷启动仅加载轻量的 `npcAnchors.ts`，完整 38 位匠人对话/微机关数据（`npcDialogue.ts`）与 `RpgDialogueHud.tsx` 按互动或真休眠预取按需载入；工作台移交（`handoff.ts`）通过零依赖叶模块 `src/sim/modelspec/demoPresets.ts` 解耦 `sim-modelspec` 大块。
- `src/app/town/` 通过外部高频状态槽 `liveStore.ts`（`useSyncExternalStore` + GPU `translate3d` 命令式 DOM 句柄 + `boot/active/idle` 时钟态）将每帧漫游/镜头/渡轮位置与根组件 React 状态解耦，零强制回流（`ResizeObserver` 缓存卡片高度）；HUD 去重后由顶栏 `SiteNav` 统一承担 `/#/journey` 昼夜切换，保留右下镜组与左下展开无截断的动态导览卡（临近主线站显示 `开启本站`，远离显示 `前往下一站`）。进度持久化使用 `infra-lab:water-town:v2`（首次进入合并旧 `infra-lab:visited-acts:v5` 到访幕号，深链退出与重载时将出生章安全钳制在已解锁幕内）。
- `/#/journey?act=1&film=1&play=1` 从第一幕展开同步 2D 矢量画卷。仅在展开画卷或对照图解时 `Film.tsx` 才懒加载 `viz2d/town/cinema.ts`，再按幕按需拆分加载 `sky-cinema-1to4.js` / `sky-cinema-5to8.js`、专题绘制器与对照图解。它们与三维装置共用幕内时钟和实验样本，所有字形强制 `>= 12 CSS px` 并统一数学负号 `−`。美术编译与验收见 [水镇实施记录](water-town-plan.md)。

## 2. 技术栈与严格单向依赖边界

- **前端与仿真**：Vite 8 + React 19 + TypeScript + Tailwind CSS v4 + Zustand + Three.js + KaTeX。
- **单向分层依赖**（由 `scripts/check-deps.ts` / `pnpm check:deps` 强校验，越层即失败）：

```text
design  ←  sim  ←  viz2d  ←  content  ←  app
```

| 层级 | 目录 | 职责与约束 |
|---|---|---|
| `design` | `src/design/` | 全站光学与主题令牌（`tokens.css`、`font-families.css`、`reader-palette.css`、`wiki.css`、`tools.css`），禁止依赖 React / Zustand |
| `sim` | `src/sim/` | 纯 TypeScript 模型规格（`modelspec/`）、版本支持矩阵、部署与 KV 准入核算、Atlas A3 性能回放与规模推算（`pareto/a3/`）、参数目录与冲突引擎（`knobs/`），禁止依赖 React / Zustand |
| `viz2d` | `src/viz2d/` | 确定性 2D 教学交互画布与图元渲染组件 |
| `content` | `src/content/` | 知识库元数据、目录（`toc.ts`）、顺读主干（`reading-paths.ts`）、证据校验（`evidence-schema.ts`）、全文检索引擎（`retrieve.ts`）、`VisualFact` 守恒定义与章节映射 |
| `app` | `src/app/` | 页面路由、阅读器、交互场景引擎（`wiki/scene-engine/`、`wiki/scenes-2d/`）、统一两幕推理工作台（`tools/workbench/`）与独立模型结构目录（`model/`） |

此外，仓库根目录下还有两个活跃运行时资产/体验目录：
- `experiences/` 包含独立的 Three.js 和 Canvas 体验，如 `hardware/`、`qwen-flow/` 和 `glm-flow/`。`ExperiencePage.tsx` 负责按需加载，并与推理工作台的 3D 硬件装机视图联动。溪谷推理工坊（`/#/journey`）已完全收编在 `src/{sim,viz2d,content,app,design}/town/`（含内聚的 `src/viz2d/town/films/` 2D 矢量机制动画模块），不再依赖旧 `pixel-journey/` 目录。
- `public/`：静态分发资产，包含 `.glb` 3D 模型、Draco 解码器、`.webp` 透明去底教学插画（`public/wiki-illustrations/`）与字体/体验静态资源。

## 3. 统一两幕推理工作台（Inference Workbench）与独立模型目录架构

`/#/tools` 统一挂载 `src/app/tools/workbench/InferenceWorkbench.tsx`，遵循「**先确定部署对象，再设计推理服务**」的四类事实分离原则：

| 工程问题 | 工作台展示依据 | 缺依据时的边界处理 |
|---|---|---|
| 部署哪版模型 | 模型仓库、固定 revision、配置来源与快照日期（`src/sim/modelspec/catalog.ts`） | 标注结构来源，允许估算，区分“结构已核验”与“引擎已支持” |
| 使用哪份权重 | 量化仓库、固定 revision、量化描述与保留高精度模块 | 仅按候选精度试算，不假定公开权重已存在 |
| 哪个版本能运行 | 两套软件环境版本矩阵（`v0.34.0` 与 `main`，见 `src/sim/modelspec/support/index.ts`）、适配记录与限制 | 规则检查与版本适配结论分开呈现 |
| 能达到什么性能 | 绑定模型、权重、软硬件、拓扑、启动参数与负载口径的实测记录 | 展示可参考记录及差异，缺数据时不伪造预测值 |

### 3.1 两幕工作台与跨模块联动

- **01 物理部署（`v2/deploy/DeploymentStage.tsx` + `v25/shell/SettingsDrawer.tsx`）**：统一逐 rank 权重、激活、预留与 KV 显存核算（模块化的 `src/sim/modelspec/deploy/`、`precisions.ts`、`deployCards.ts` 与 `kvAdmission.ts`），支持 `Qwen3-VL` 可选视觉编码器（`ViT + EC-Cache`）、独立实例与 PD 分离拓扑、自定义 `config.json` 与 `vllm serve` 启动脚本导入/反算、跨舞台连续因果高亮（`weight | kv | activation | reserve`）、A/B 方案对照，以及一键跳转模块化 `experiences/hardware` 3D 硬件装机视图（共享 `src/app/three/createMonographStage.ts`）。
- **02 运行与性能（`v2/runtime/RuntimeStage.tsx` + `v25/perf/`）**：围绕同一份物理部署与负载配置，联动步级请求调度回放（模块化的 `src/sim/pareto/a3/trace/`）、公开实测对照、PD 跨池传输、`T4-parametric-envelope` 参数拐点探针（`sensitivityExplorers.ts`：128-token Prefix Cache 与 MTP 接受率拐点）、吞吐与尾延迟扫描曲线及多源离线压测对账（`telemetryAdapters.ts`：AISBench / `vllm bench serve` / `msServiceProfiler` / Prometheus `/metrics`）；重型算子与实测 JSON 表通过 `SimJsonLoader`（`src/sim/shared/simJsonLoader.ts`）单副本按需水合，URL 深链与实验字段由零 Zod 的 `experimentFieldRegistry.ts` 与 `v25/shell/urlCodecV25.ts` 统一编解码。
- **独立模型结构目录（`/#/model?catalog=1`，`src/app/model/ModelCatalogExplorer.tsx`）**：由统一层图（`src/sim/modelspec/graph.ts`）驱动二维架构图（`Architecture.tsx`）、张量 3D 场景（`ModelScene.tsx`）、分步播放器（`LayerPlayer.tsx`）与 Rank 定位器，并与 `/#/tools`、`/#/hardware` 双向传递部署参数。

## 4. 知识库、双入口阅读与多媒介教学

- **唯一正式正文与双正交入口**：
  - **全景目录（`src/content/wiki/toc.ts`）**：`12` 个主题目录、`213` 篇正式页（`157` 概念/特性页 + `54` 参数页 + `2` 来源基线），覆盖完整知识检索与速查字典。
  - **八幕 40 篇顺读主干（`src/content/wiki/reading-paths.ts`）**：`Spine-40`（`4+6+2+4+6+7+6+5 = 40` 篇），经 `registry.json` 校验内部 `111` 条 `builds-on` 依赖严格零逆序，配合 `extensionStart` 单一出口衔接工程延伸区。
- **活跃双版本基线窗口**（`wiki/versions.json`）以 `releases/v0.34.0`（`vllm-ascend@4fdaeb39` + `vllm@62d4bc3c`）为默认基线，以 `main`（`vllm-ascend@d9945916` + `vllm@65ada0c4`）为滚动对照。`v0.34.0` 起无条件使用 Model Runner V2（MRV2）。版本差异采用稀疏增量切片（`wiki/slices/<id>.yaml`），源码锚点支持 Python AST 变基（`pnpm wiki:rebase-pins`）。
- **旧入口兼容（P0-A）**：已退役的 `releases/v0.30.0`（`c09d3e20` / `ced6857a`）和 `releases/v0.32.0rc`（`8b228fa5` / `5df63a72`）在旧 URL 和工作台输入中自动转至 `v0.34.0`，并提示原始版本。旧指南 `v030-release-baseline` 重定向到 `v034-release-baseline`，退役参数页 `profiling-chunk-config` 重定向到 `dynamic-chunked-pp`。
- **参数与证据范围**：统一昇腾目录含 235 项参数（`UNIFIED_CATALOG_PARAM_COUNT = 235`），其中 54 项有正式参数页。主线教学采用 `Qwen3-8B`（Dense GQA）与 `Qwen3-30B-A3B`（MoE），第 9 部分 `cases` 承载 `GLM-5.3-Flash` 与 `DeepSeek-V4.1-Flash` 全案。RFork、GLM-5.3-Flash 和 910B3 实测分别遵循[写作标准](wiki-writing-standard.md)中的例外 A、B、C，维护流程见 [CONTRIBUTE-WIKI.md](CONTRIBUTE-WIKI.md)。
- **四媒介教学体系**：
  - 静态图：`wiki/diagrams/` 下 `691` 套矢量机制图与 `44` 张透明去底 `PLATE` 剖面插画（`public/wiki-illustrations/*.webp`，由 `pnpm wiki:diagrams --check` 与昼夜双主题像素对比度 + 几何门禁 `pnpm wiki:svg-geometry` 双重守护）。
  - 2D 交互沙盘：9 座 SHA-256 指纹锁定的页内交互沙盘（`docs/2d-teaching-standard.md`）与 6 模式 `FormulaRuler` 交互公式尺。
  - 交互机制场景：14 篇核心页共 16 处 `wiki-scene`（9 处 WebGL 3D + 7 处精密 2D DOM/SVG），共享确定性教学模型并遵守 [3d-teaching-standard.md](3d-teaching-standard.md)。

## 5. LLM-Wiki 检索与本地审阅服务

- **离线静态站 vs 本地增强模式**：
  - 静态构建（如 GitHub Pages）100% 离线运行，提供两级分片全文检索（`Ctrl+K` / `Cmd+K`，由 `src/content/wiki/tiered-index.ts` 产出 `tier0` 锚定轻索引 + 64 桶 FNV-1a 正文分片，在独立 `search.worker.ts` 后台线程执行零主线程阻塞检索）、概念速查、证据抽屉、全功能推理工作台与 2D/3D 交互场景（硬件 `.glb` 采用 Draco 压缩并通过 `src/app/three/gltfLoader.ts` 引用计数共享解码器）；共享检索引擎核心位于 `src/content/wiki/search-core.ts`（由 `retrieve.ts` 统一导出）。
  - 本地运行 `pnpm dev:all` 时启动 `server/`（严格仅绑定 `127.0.0.1`：写接口要求同源 + `x-wiki-review: 1`，敏感本地接口 `raw` / `status` / `reviews` / `drops` / `evidence` 经 `checkLocalReader` 强制校验回环 `Host` 与非跨站 `Sec-Fetch-Site`/`Origin`，只读目录与正文快照 `/api/wiki/{health,pages}` 供本地前端读取；底层基于 `server/workspace-cache.ts` 异步增量缓存、`fs.watch` 实时标脏与 `/api/wiki/pages` 轻目录 `ReaderManifest` + 单页按需 `/api/wiki/pages/:id` 协议），解锁本地 AI 问答（`/`）、材料投喂（Drop）与审阅发布流；命令行与 Agent 侧通过 `pnpm -s wiki:find`、仓内只读 MCP（`pnpm wiki:mcp`）以及零克隆零运行时依赖独立包 **`@infra-lab/mcp`**（`packages/mcp/`，`pnpm mcp:build` 打包预合成快照、64 桶分级检索索引、18 模型工作台引擎与便携技能安装器）复用同一检索与计算口径。
- **统一工程命令**：`scripts/lab.ts` 提供 `pnpm lab status`、`pnpm lab check`、`pnpm lab verify` 与 `pnpm lab build` 统一入口。

## 6. 历史课程章号兼容索引

为兼容知识页 frontmatter 中的历史 `chapters` 标签，系统保留 `00` · `01` · `02` · `03` · `04` · `05` · `06` · `07` · `08` · `09` · `10` · `11` · `12` · `13` · `14` · `15` · `16` · `17` · `18` · `19` · `20` · `21` 共 22 个编号（标题映射单一定义于 `src/content/chapters.ts` 与 `src/content/wiki/chapters.ts`）。
