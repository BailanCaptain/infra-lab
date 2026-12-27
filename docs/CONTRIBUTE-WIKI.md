# 贡献 Wiki 知识页（5 分钟快速通道）

欢迎为《大模型推理之旅》补充机制解析、昇腾实测发现、参数边界或勘误。本仓库采用**双层贡献通道**：外部人类贡献者无需维护 4 版本 YAML 切片、无需提交 Drop 回执，也不必学习内部自动化脚本——只要写清楚一个真实技术问题并附上可核验的一手出处，5 分钟即可提交高质量 PR。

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
  - "vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1-L40"
verified:
  - releases/v0.30.0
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

### 3. 无需编写 4 版本切片或 Drop 回执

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

1. **稀疏增量版本切片（`wiki/slices/<id>.yaml`）**：全站活跃四版本窗口、例外基线与退市版本统一登记于 [versions.json](../wiki/versions.json)。编写版本矩阵时推荐使用稀疏增量写法——每行只写 `baseline` 与真正发生变化的 `deltas`，省略未变列（渲染时自动前向继承 `同 <版本>` 且不重复证据角标，彻底告别手写 `"同左"` 填充）：

```yaml
matrix:
  - aspect: "默认执行器"
    baseline: "MRv1 默认 [C1]"
    deltas:
      releases/v0.34.0: "仅留 MRv2 [C2]"
```

2. **AST 符号锚定源码 pin 变基**：升级基线 commit 时运行 `pnpm wiki:rebase-pins --report` 预演分类（`unchanged | moved-unique | changed-body | ambiguous | deleted`），确认后用 `--apply` 仅自动重写无争议位移，保留 `changed-body` / `ambiguous` / `deleted` 供人工复核。
3. **原生矢量图门禁**：新增 `wiki/diagrams/<id>.{svg,yaml}`（`mode: "native-svg"`）须使用全站暖纸矿物色板（见 [DESIGN.md](DESIGN.md)）、字号 `>= 12px`，并通过 `pnpm wiki:diagrams --check` 与 `pnpm wiki:svg-geometry` 无越界、零碰撞几何检查。
4. **完整写作与交互标准**：查阅 [wiki-writing-standard.md](wiki-writing-standard.md)。
