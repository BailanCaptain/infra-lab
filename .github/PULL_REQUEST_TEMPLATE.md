## 改动说明

- **Why**：为什么需要这项改动？
- **What**：具体修改了哪些页面、规则或组件？

## 关联 Issue（可选）

Closes #

## 自检清单

- [ ] 已运行 `pnpm lab verify`（含全量静态门禁 `check:deps` / `biome lint` / `wiki:diagrams --check` / `wiki:lint` / `check:content` / `typecheck` 及 Vitest `test:unit`）
- [ ] 已运行 `pnpm test:integration` 与 `pnpm wiki:gaps --check`
- [ ] 已运行 `pnpm build` 确认生产构建通过
- [ ] 若修改了 `wiki/concepts/*.md` 或 `wiki/params/*.md`：已执行 `pnpm wiki:build` 且遵循 [docs/wiki-writing-standard.md](../docs/wiki-writing-standard.md)（`## 对照源码` 之上零机器角标，未手改参数页自动生成区）
- [ ] 若修改了 `wiki/diagrams/*`：已执行 `pnpm wiki:svg-geometry` 零越界/零碰撞通过
- [ ] 若修改了前端 UI/UX：已在桌面端与手机窄屏（375px）及昼夜双主题下实际浏览器操作验证
