# 知识库图形、来源与授权归属

本记录说明仓库内代码、知识库图形、立体剖面插画、交互场景、第三方解码器与固定源码摘录的来源及授权边界。

## 许可证与第三方上游声明

- **本项目自有代码与原创内容**：采用根目录 [LICENSE](../LICENSE)（**`MIT`**）。
- **第三方 Draco 解码器（`Apache-2.0`）**：`public/draco/` 内嵌的 Google Draco 几何解码器保留其原始 **Apache-2.0** 许可证与版权声明（见 `public/draco/LICENSE`）。
- **上游 `vLLM` / `vLLM-Ascend` 源码摘录（`Apache-2.0`）**：`wiki/raw/sha256-*.md` 及知识页 `## 对照源码` 所引用的 `vllm-project/vllm` 与 `vllm-project/vllm-ascend` 代码片段与文档摘录仅用于技术教学、版本核验与离线证据溯源，其版权与原始 **Apache-2.0** 许可证归属各自上游项目与贡献者（独立于本项目 MIT 许可）。每条摘录均固定标注上游 `commit` 与行号锚点，供读者直接前往上游核对。

## 仓内视觉与内容资产清单

| 资产类别 | 生成与组织方式 | 仓内位置 / 授权条件 |
|---|---|---|
| 知识库 2D 矢量图（`692` 套） | 包含 `layout: figure` 规格渲染图与 `mode: "native-svg"` 手写原生暖矿物色矢量图，全部由本站根据固定模型配置、源码逻辑与手算推导绘制 | `wiki/diagrams/*.yaml` 与同名 `*.svg` 入库（MIT）；不外链第三方页面截图 |
| 立体剖面与趣味场景插画（`45` 张 `PLATE`） | 为核心全景页、架构页与抽象工程机制页制作的透明去底紧裁 `.webp` 立体拆解剖面与微缩场景底图（含首站整书三层全景图及 2026 Q4 增补的三轴解耦 / 前缀树块池 / 950PR·DT 超节点 / 逐层双缓冲 / 异步 RL 换权环 / Wide-EP 通信域剖面），外层中文引线与源码 `pins` 由伴生 `native-svg` 矢量承载 | `public/wiki-illustrations/*.webp`（共 `45` 张）及对应 `wiki/diagrams/*plate*.svg`（MIT） |
| 推理工作台、模型目录、溪谷工坊、MCP 包与教学交互组件 | 本地 React/TypeScript 实现的 9 座 SHA-256 锁定 2D 交互沙盘、16 处 `wiki-scene`（9 处 WebGL 3D + 7 处精密 2D DOM/SVG）、`#/tools` 统一两幕推理工作台（`01 物理部署 · 02 运行与性能`）、`#/model?catalog=1` 独立模型结构目录、`#/journey` 溪谷推理工坊与零克隆独立 `@infra-lab/mcp` 包 | `src/content/wiki/`、`src/app/tools/workbench/`、`src/app/model/`、`src/{app,content,sim,viz2d,design}/town/`、`src/sim/`、`experiences/`、`packages/mcp/`（MIT）；离线自包含，无外部运行时请求 |
| 首页城市与硬件 3D 资产 | 首页服务器城市模型、硬件 5 级钻取探索 `.glb` 资产与 Draco 解码器 | `public/models/`、`assets/city/`（贴图与建模说明）、`public/experiences/`（MIT）；`public/draco/` 遵循 `public/draco/LICENSE`（**Apache-2.0**） |
| 论文与官方模型材料 | 正文引用公开论文、官方文档与模型结构配置（`Qwen3-8B`、`Qwen3-30B-A3B`、`GLM-5.3-Flash`、`DeepSeek-V4.1-Flash`），固定出处记录在 `sources` | 仅引用机制、公式与公开配置数值，未打包分发任何模型权重 |
| `vLLM` / `vLLM-Ascend` 源码摘录与快照 | 固定 `commit/path#L起-L止` 的源码证据与不可变 `raw` 摘录 | `wiki/raw/sha256-*.md`；严格保留上游 **Apache-2.0** 许可与版权归属 |
| Ascend 910B3 实机量测基线 | 本项目在同机 `1×` 与 `8× Ascend 910B3`（`CANN 9.3.0`、`releases/v0.34.0` `vllm-ascend@4fdaeb39` / `vllm@62d4bc3c`）环境采集的一手真机基线数据及早期历史对照档案 | `wiki/sources/ascend-910b3-measured-baseline.md`、`docs/benchmarks/2026-12-30-ascend-910b3-v034-measured-evidence.md`（及历史归档 `docs/benchmarks/2026-11-23-ascend-910b3-measured-evidence.md`） |

## 新资料入库规范

新增图形、插画或外部材料时，先在对应页面 `sources` 或本记录明确来源、固定版本与使用方式：

1. **优先自绘**：机制流程图、张量分片图与比例账单图一律按 [docs/wiki-writing-standard.md](wiki-writing-standard.md) 与 [docs/DESIGN.md](DESIGN.md) 色系自绘，不直接复制未确认再发行许可的外部图片包。
2. **保留上游署名与许可**：原样引用的开源代码片段或第三方运行时解码器须保留各自许可证声明（如上游 Apache-2.0）与 `commit`/行号锚点。
3. **事实同步**：新证据导致机制结论或数值推导变化时，同步更新正文、YAML `pins`、SVG 图与受影响依赖页。
