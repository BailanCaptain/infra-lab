# 贡献 Wiki 知识页（5 分钟快速通道）

欢迎为《大模型推理之旅》补充机制解析、昇腾实测发现、参数边界或勘误。本仓库采用**双层贡献通道**：外部人类贡献者无需维护双版本 YAML 切片、无需提交 Drop 回执，也不必学习内部自动化脚本——只要写清楚一个真实技术问题并附上可核验的一手出处，5 分钟即可提交高质量 PR。

---

## 第一层：外部贡献者 5 分钟快速通道（默认推荐）

无论是修正一句话、补充一条报错边界，还是新增一篇机制/排障页，只需 4 步：

### 1. 写或改一份标准 Markdown

- 概念/机制页放在 `wiki/concepts/<id>.md`（小写英文连字符文件名，与 frontmatter `id` 一致）。
- 仅需极简 frontmatter 与至少 **1 条真实一手来源**（钉住 commit 的源码、官方文档 `docs.vllm.ai` / `hiascend.com` 或 `arxiv.org` 论文）：

```yaml
---
id: my-topic
title: 一句话直击核心的标题
type: concept
origin: direct
summary: 一句话白话说明本页解决什么问题与核心结论。
aliases: []
chapters: ["14"]
order: 50
sources:
  - "vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1775-L1805"
verified:
  - releases/v0.34.0
evidence: C
relations:
  - to: expert-parallel
    kind: builds-on
    note: 说明读者为什么需要关联阅读那一页
updated: "2026-12-27"
---
```

### 2. 守住 3 条写作底线（反八股、无模板负担）

- **不写死章节模板**：按问题本质组织，先建立直觉再给最小可手算例子；不要在首段加粗重抄 `summary`。
- **正文零机器角标**：适用条件与硬件/版本边界直接用自然语言写在结论旁；`[C1]`、`[S2]` 等来源角标统一留在文末 `## 对照源码` 小节。
- **零灰底 `calc` 围栏与 ASCII 箭头树**：数值与公式用 Markdown 表格 + 标准 KaTeX（`$...$` / `$$...$$`）。

### 3. 无需编写双版本切片或 Drop 回执

- **无跨版本差异的页面不需要创建 `wiki/slices/<id>.yaml`**。
- 若你提交的新页面尚未放进主目录，可在 frontmatter 声明 `toc: { part: ..., section: ... }`，或在 PR 说明中告诉维护者归入哪个章节，由维护者协助在 `src/content/wiki/toc.ts` 编排。
- 不需要克隆 `vllm` / `vllm-ascend` 本地仓库，也不需要运行付费 Drop 管线。

### 4. 本地一行验证后提 PR

```bash
pnpm wiki:build && pnpm lab check
```

> 注：`pnpm lab check`（别名 `pnpm check`）执行内容一致性、Wiki Lint、图规格校验、依赖边界与类型检查，**不包含** Vitest 单元测试；如改动了脚本或代码，另行运行 `pnpm test:unit`。

---

## 第二层：核心维护者进阶通道（多版本与矢量配图）

仅当页面存在真实的跨版本演进分叉、需要升级全站版本钉点，或需手绘 `native-svg` 机制图时才进入此层：

全站共 213 篇正式页（157 篇概念与特性页、54 篇参数页、2 篇来源基线），配套 692 套矢量机制图、44 张剖面插画与 9 座 2D 交互沙盘。活跃双版本窗口以 `releases/v0.34.0`（`vllm-ascend@4fdaeb39` + `vllm@62d4bc3c`）为基线，以 `main`（`vllm-ascend@d9945916` + `vllm@65ada0c4`）为滚动对照，见 [versions.json](../wiki/versions.json)。`v0.34.0` 起无条件使用 Model Runner V2（MRV2），两版一致的执行路径无需单独建切片。

- **例外 A** 的 RFork 专题跟随 `main@d9945916`，保留核验快照 `9228f19e`。
- **例外 B** 的 GLM-5.3-Flash 绑定算例沿用 `vllm-ascend@db701c1f` 与 `vllm@0fc695fc`。
- **Ascend 910B3 真机实测并轨（原例外 C 已退役）**：[910B3 实测来源页](../wiki/sources/ascend-910b3-measured-baseline.md)及 6 张配套实测图表已完成 `releases/v0.34.0`（`CANN 9.3.0`、`vllm-ascend@4fdaeb39`、`vllm@62d4bc3c`）同机复测并纳入现役版本校验（`verified: [releases/v0.34.0]`），不再享有退市版本豁免。

1. **稀疏增量版本切片（`wiki/slices/<id>.yaml`）** 每行以 `baseline` 记录基线行为，只有 `main` 发生变化时才写 `deltas`。省略的列自动继承前值。以下片段以流式后处理为例，角标按切片内的来源顺序编号。

```yaml
matrix:
  - aspect: "流式 /derender 后处理"
    baseline: "逐片段解析思考内容和工具调用 [C1]"
    deltas:
      main: "增加思考 token 明细统计 [C2]"
sources:
  - "vllm@62d4bc3c:vllm/renderers/online_derenderer.py#L634-L698"
  - "vllm@65ada0c4:vllm/renderers/online_derenderer.py#L125-L175"
```

2. **AST 符号锚定源码 pin 变基**：升级基线 commit 时运行 `pnpm wiki:rebase-pins --repo vllm-ascend --from-sha 4fdaeb39 --to-sha d9945916 --report` 预演分类（`unchanged | moved-unique | changed-body | ambiguous | deleted`），确认后配合 `--exclude <manifest.json>` 受保护文件清单执行 `--apply`，仅自动重写无争议位移，保留 `changed-body` / `ambiguous` / `deleted` 供人工复核。
3. **原生矢量图门禁**：新增 `wiki/diagrams/<id>.{svg,yaml}`（`mode: "native-svg"`）须使用全站暖纸矿物色板（见 [DESIGN.md](DESIGN.md)）、字号 `>= 12px`，并通过 `pnpm wiki:diagrams --check` 与 `pnpm wiki:svg-geometry` 无越界、零碰撞几何检查。
4. **完整写作与交互标准**：查阅 [wiki-writing-standard.md](wiki-writing-standard.md)。
