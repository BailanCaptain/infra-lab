## 改动说明

- **Why**：为什么需要这项改动？
- **What**：具体修改了哪些页面、规则或组件？

## 关联 Issue（可选）

Closes #

## 自检清单

- [ ] 已运行 `pnpm lab verify`（只读全量静态门禁 `check:deps` / `biome lint` / `wiki:diagrams --check` / `wiki:lint` / `check:content` / `typecheck` 及 Vitest `test:unit`；不自动改写 `registry.json` / `wiki/index.md`）
- [ ] 已运行 `pnpm test:integration` 与 `pnpm wiki:gaps --check`
- [ ] 已运行 `pnpm build` 并通过 `CHECK_BUILT_BUNDLES=1` 产物门禁与 `pnpm test:e2e:preview tests/preview-smoke.spec.ts`
- [ ] 若修改了 `wiki/concepts/*.md` 或 `wiki/params/*.md`：已执行 `pnpm wiki:build` 且遵循 [docs/wiki-writing-standard.md](../docs/wiki-writing-standard.md)（`## 对照源码` 之上零机器角标，未手改参数页自动生成区）
- [ ] 若修改了 `wiki/diagrams/*`：已执行 `pnpm wiki:svg-geometry` 零越界/零碰撞通过
- [ ] 若修改了前端 UI/UX：已在桌面端（`1280px` / `1440px`）及昼夜双主题下实际浏览器操作验证
