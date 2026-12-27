# Project Agent Rules (infra-lab)

## 强制前置文档（按需读取）

- **总体架构与边界**：改动路由、工作台、分层模块或检索链路前，先读 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。
- **视觉与主题规范**：改动界面配色、字阶、昼夜双主题（Porcelain / Basalt）或交互布局前，先读 [docs/DESIGN.md](docs/DESIGN.md)。
- **Wiki 页面**：写或改 wiki 页面前，先读 [docs/wiki-writing-standard.md](docs/wiki-writing-standard.md)；与其他文档冲突时以它为准（用户另有指示除外）。
- **教学 2D 交互沙盘**：新建或修改页内 2D 交互沙盘前，先读 [docs/2d-teaching-standard.md](docs/2d-teaching-standard.md)。
- **教学 3D 与交互机制图**：新建、修改或验收教学 3D 或迁移为 2D DOM/SVG 的 `wiki-scene` 时，先读 [docs/3d-teaching-standard.md](docs/3d-teaching-standard.md)。保留已认可的整体布局，按该标准实际播放验收；测试通过不能替代视觉验收。
- **vLLM / vLLM-Ascend / 昇腾推理问答**：涉及机制、参数含义与版本差异时，先查本仓库知识库再作答，不要凭记忆回答。三种查法（直接读文件 / `pnpm wiki:find` / MCP）与读页规矩见 [wiki/AGENTS-GUIDE.md](wiki/AGENTS-GUIDE.md)。

## 实现、验证与审查约定

- **先复现再修根因**：Bug 修复优先用失败测试或稳定复现定位根因，不用屏蔽错误或弱化断言凑通过；若同一方向修补超过 3 轮仍未收敛，暂停并重审根因与方案。
- **完成前验证**：运行与改动直接相关的测试、类型检查、Lint 或构建（如只读门禁 `pnpm lab verify`、`pnpm test:integration`、`pnpm build`；无法运行时说明原因）；前端/UX 改动必须在浏览器中实际打开并操作验收。
- **Review 纪律**：基于实际代码、diff 与可复现依据指出严重级别（P1/P2/P3）、位置与影响；当前任务确认的 P1/P2 问题原则上当轮解决。

## 交付方式

- 简单问答或小改动直接给出结论与依据；较大改动或审查再简明列出 Why / What / Evidence 与重要取舍（如有未决问题再补充）。
