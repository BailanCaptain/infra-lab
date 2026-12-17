# 工坊像素图集

在仓库根目录使用项目要求的 Node.js 和带 libwebp 编码器的 FFmpeg 运行下列命令。常规前端构建直接使用已生成的文件，无须安装 FFmpeg。

```sh
node tools/workshop-art/build.mjs
```

- `raster.mjs` 在原生像素网格上画直线、平面、体块和阴影。投影与设备占地来自 `experiences/pixel-journey/modules/workshop-layout.js`。原生像素点 `(x, y)` 映射到世界坐标 `(2x, 2(y + 16))`。
- `stairs.mjs` 分开绘制梯段、平台与前景栏杆。改动梯段时，同步核对 `campus-map.js` 的行走路径与 `campus-props.js` 的人物遮挡顺序。
- `engineer.mjs` 用五张 19 × 20 的头部像素图和镜像生成八个朝向。每个朝向在两套光照下各有 20 帧，每帧 42 × 60，脚底锚点是 `(21, 53)`。改眼睛时同步调整该朝向的 `eyes`，眨眼只覆盖每只眼睛的 2 × 3 像素。
- `details.mjs` 将外套和花箱画在栏杆的遮挡层，`gallery.mjs` 用同一面墙的投影绘制挂钟与排风扇。
- `glaze.mjs` 和 `materials.mjs` 离线绘制地砖接缝、反射、投影和金属明暗。`engraving.mjs` 在设备、楼梯、卷盘等精灵上按双倍密度刻画细节。仪器和动态光点共用 `workshop-layout.js` 里的校准波形 `referenceWave`、排障曲线 `scopeTrace` 和检修灯坐标 `probeLamp`。
- `palette.mjs` 合并近似的不透明颜色，保留轮廓和遮挡所需的透明度。调整色阶时同时查看日光和夜景里的仪表、扶手与人物剪影。
- `build.mjs` 将两种主题的图层裁成共用坐标的矩形。脚本生成 `experiences/pixel-journey/art/*.webp`、`experiences/pixel-journey/modules/workshop-sprites.js` 和 `public/experiences/pixel-journey/technician.png`。楼下的机身、检修台和走纸机外壳只放在主图集里。进入探索区时再加载楼梯横梁、终端显示和走纸帧，体积较小的楼下图集也要保持按需加载。

图集坐标写作 `[sx, sy, w, h, x, y, density = 1]`。源矩形从 `(sx, sy)` 开始，宽高为 `w × density` 和 `h × density`。贴图与人物遮挡共用原生坐标上的 `(x, y, w, h)`。两种主题的图集都要能放入 2048 × 2048 的纹理。主图小于 300 KiB，楼下细节小于 16 KiB。

改图后，用 `pnpm exec vitest run src/app/pages/JourneyPage.test.ts` 检查资源预算和路径，再运行 `pnpm exec playwright test tests/pixel-journey.spec.ts`。在 `/#/journey` 切换昼夜和跟随视角，实际走过两段楼梯，检查拐角、栏杆与楼下通道。按 2560 × 1271 的浏览器内容区播放第 03 章，分别检查末尾循环、按 Esc 和点击「继续漫步」。退场时留意窗框、仪表和播放器两侧的像素边缘。
