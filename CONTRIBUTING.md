# 参与贡献（Contributing to infra-lab）

感谢你对 **infra-lab** 的关注！无论是指出一条过时的参数默认值、补充一条 `vllm-ascend` 排障规则、修复前端交互体验，还是完善概念页与图示，都非常欢迎通过 Issue 或 Pull Request 参与共建。

---

## 一、快速准备本地环境

环境要求：**Node.js 22.21+ 或 24.5+**、**pnpm 10.x**（无需昇腾 NPU、驱动或模型权重）。

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

开发服务器启动后，在浏览器打开 **`http://127.0.0.1:5173`**（仅在修改 `wiki/` 下的词条、图或目录后再执行 `pnpm wiki:build`）。

---

## 二、几类常见贡献的规范与门禁

### 1. 修改或新增知识库页面（`wiki/concepts/*.md` / `wiki/params/*.md` / `wiki/sources/*.md`）
- **外部贡献者 5 分钟快速通道**：首次提 PR 请先读 **[docs/CONTRIBUTE-WIKI.md](docs/CONTRIBUTE-WIKI.md)**——只需标准 Markdown + 至少 1 条一手来源 + `pnpm wiki:build && pnpm lab check`，无需维护双版本切片 YAML 或 Drop 回执。
- 完整写作与视觉规范见 [docs/wiki-writing-standard.md](docs/wiki-writing-standard.md) 与 [wiki/HANDBOOK.md](wiki/HANDBOOK.md)；全站活跃双版本窗口、例外基线与退市版本统一登记于 `wiki/versions.json`，升级上游源码 pin 可运行 `pnpm wiki:rebase-pins --repo vllm-ascend --from-sha 4fdaeb39 --to-sha d9945916 --report`。
- **版本基线与事实保真**：
  - 213 篇正式页（157 篇概念与特性页、54 篇参数页、2 篇来源基线）采用双版本窗口。默认基线为 `releases/v0.34.0`（`vllm-ascend@4fdaeb39` + `vllm@62d4bc3c`），滚动对照为 `main`（`vllm-ascend@d9945916` + `vllm@65ada0c4`）。请分别注明各版本的默认值和模型算例的适用条件。
  - 引用 RFork、GLM-5.3-Flash 或 910B3 实测时，遵循写作标准中的例外 A、B、C，保留原始来源与核验范围。
  - 所有 `[C#]/[S#]/[M#]` 等机器证据角标和源码行号统一放在文末默认折叠的 `## 对照源码` 小节内（参数页允许在 `## 事实表` 保留紧凑标识），正文保持自然语言交代成立条件。
  - 修改参数页 `wiki/params/*.md` 时，不要手工编辑 `## 参数定义（自动生成）` 与 `## 版本谱系` 自动生成区块。
- 修改后请执行：
  ```bash
  pnpm wiki:build
  pnpm wiki:lint
  pnpm wiki:gaps --check
  ```

### 2. 修改或新增 2D 矢量图（`wiki/diagrams/`）
- 配色遵循 [docs/DESIGN.md](docs/DESIGN.md) 与 `src/design/tokens.css` 语义色系，字号不低于 `12px`；常规画布宽 `<= 900px`（T1/T2 宽图 `<= 1160px`）。
- 修改后必须运行规格校验与 Chromium 真实渲染几何校验（首次运行需执行 `npx playwright install chromium`，Linux 另需安装 `fonts-noto-cjk`）：
  ```bash
  pnpm wiki:diagrams --check
  pnpm wiki:svg-geometry
  ```

### 3. 修改仿真规则引擎、推理工作台或 2D/3D 场景（`src/sim/`、`src/app/`、`experiences/`）
- 先阅读 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)，遵守严格单向依赖边界：`design ← sim ← viz2d ← content ← app`（由 `pnpm check:deps` 守护）。
- 修改页内 2D 交互沙盘或教学 3D 场景前，先阅读 [docs/2d-teaching-standard.md](docs/2d-teaching-standard.md) 与 [docs/3d-teaching-standard.md](docs/3d-teaching-standard.md)。
- 修复 Bug 建议先补充可复现的 Vitest 单元测试（红），再修复通过（绿）。
- 涉及 `src/sim/knobs/` 或 `src/sim/doctor/` 规则改动时，需确保跨引擎一致性守卫 `src/sim/knobs/knobDoctorConsistency.test.ts` 通过。
- 涉及前端 UI/交互改动时，请在桌面端（如 `1280×800` / `1440×900` 及分屏面板开启态）以及日间/夜间双主题下实测确认无溢出、无控制台报错。

---

## 三、提交 Pull Request 前的必跑检查

> **命令说明**：`pnpm check`（等价于 `pnpm lab check`）与 `pnpm lab verify` 均为**严格只读**静态校验，不会自动改写 `registry.json` 或 `wiki/index.md`（若修改了 `wiki/` 词条，需先手动执行 `pnpm wiki:build`）。其中 `pnpm check` 仅执行静态门禁（`check:deps`、`check:content`、`biome lint`、`wiki:diagrams --check`、`wiki:lint`、`typecheck`），**不包含 Vitest 测试**；提交 PR 前请运行 `pnpm lab verify`（静态全检 + `test:unit`）以及 `pnpm test:integration`。

```bash
pnpm lab verify            # 全量静态门禁 + Vitest 单元测试（unit）
pnpm test:integration      # Vitest 知识库、独立 MCP 包与构建集成测试
pnpm wiki:gaps --check     # 概念引用缺口检查
pnpm mcp:build             # 构建零克隆独立 @infra-lab/mcp 包（packages/mcp/dist/）
pnpm build                 # 生产构建
```

如果改动涉及前端页面、推理工作台或 3D 交互，请先完成 `pnpm build`，再运行跨平台 Playwright 预览验收（Windows / macOS / Linux 通用）：

```bash
pnpm test:e2e:preview tests/preview-smoke.spec.ts tests/intro.spec.ts tests/site-shell.spec.ts tests/workbench-contracts.spec.ts tests/workbench-v2-deployment.spec.ts tests/workbench-v2-navigation.spec.ts tests/workbench-v2-experiment.spec.ts tests/anomaly-lab.spec.ts tests/pixel-journey.spec.ts tests/interactive-sandboxes.spec.ts tests/wiki-plates-and-params.spec.ts tests/model-structure.spec.ts tests/hardware-loading.spec.ts tests/wiki-search.spec.ts tests/tools-and-3d-handoff.spec.ts tests/wiki-3d-scenes-audit.spec.ts
```

代码格式使用 Biome 统一检查，可直接运行 `pnpm format` 自动格式化。安全漏洞请勿直接提公开 Issue，参见 [SECURITY.md](SECURITY.md)。

---

## 四、开源协议

向本仓库提交的所有贡献默认遵循项目根目录的 **[MIT 许可证](LICENSE)**；引用的上游 `vLLM` / `vLLM-Ascend` 源码片段保留其原始 Apache-2.0 版权与署名归属（参见 [docs/wiki-assets-and-attribution.md](docs/wiki-assets-and-attribution.md)）。
