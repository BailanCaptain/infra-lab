---
name: infra-lab
description: 大模型推理可视化实验室（vLLM-Ascend 主线）的设计真相源。frontmatter 是机器可读 token，正文是应用规则。改视觉先改 src/design/tokens.css 与本文件，禁止在组件里造色。
mode: dual-theme (porcelain-light / basalt-dark)
visual-density: 5
motion-intensity: 3
colors:
  porcelain:
    canvas: "#f7f6f2"
    surface: "#fcfbf9"
    surface-elevated: "#ffffff"
    surface-sunken: "#efece6"
    line: "#e2e0da"
    ink: "#111315"
    ink-muted: "#4e555e"
    ink-faint: "#848c96"
  basalt:
    sunken: "#0b0d11"
    canvas: "#0f1117"
    sidebar: "#12151c"
    surface: "#161a23"
    surface-elevated: "#1c212c"
    surface-floating: "#222836"
    ink: "#e6e8ec"
  accent-playhead: "#e04f26"
  token: "#0b877d"
  weight: "#c07a10"
  kv: "#3658d8"
  comm: "#8f3ab8"
  control: "#4e555e"
  danger: "#c92a2a"
  tp: "#3658d8"
  pp: "#c07a10"
  dp: "#0b877d"
  ep: "#8f3ab8"
  cp: "#0d7a8c"
  pcp: "#e04f26"
  dcp: "#b83a8a"
typography:
  display: { fontFamily: "Inter 800 / Noto Sans SC 900", letterSpacing: "-0.04em" }
  body: { fontFamily: "Inter / Noto Sans SC", fontSize: 16px, lineHeight: 26px }
  prose: { fontFamily: "Inter / Noto Sans SC", fontSize: 18px, lineHeight: 32px }
  label: { fontFamily: "Inter / Noto Sans SC", fontSize: 14px, lineHeight: 22px, fontWeight: 500 }
  caption: { fontSize: 13px, lineHeight: 20px }
  micro: { fontSize: 12px, lineHeight: 18px, fontWeight: 500 }
  mono: { fontFamily: "JetBrains Mono / Consolas，中文回退 Noto Sans SC", fontSize: 15px }
rounded:
  sm: 4px
  md: 8px
  lg: 12px
  field: 8px
  card: 12px
  panel: 12px
  floating: 12px
---

# infra-lab 设计真相源

本文件的 YAML frontmatter 是机器可读视觉令牌，与 `src/design/tokens.css` 保持单一真相源一致；组件只使用语义 token，禁止散落裸色值或高饱和冷调霓虹色。

## 1. 整体气质与双主题色彩语义（Porcelain 日间 / Basalt 夜间）

- **双主题光学基座（Silicon Monograph）**：
  - **Porcelain 日间瓷白（默认）**：画布 `#f7f6f2`、阅读纸面 `#fcfbf9`、浮起卡片 `#ffffff`、下沉槽位 `#efece6`、暖灰分隔线 `#e2e0da`，主墨色 `#111315`、次级文字 `#4e555e`。
  - **Basalt 夜间玄武岩（`[data-theme="basalt"]`）**：四层阳极玄武岩深浅阶梯（Sunken `#0b0d11` < Canvas `#0f1117` < Sidebar `#12151c` < Surface `#161a23` < Elevated `#1c212c` < Floating `#222836`），主文字 `#e6e8ec`。
- **消色差主界面与信号朱红**：主界面导航、按钮与卡片 chrome 遵循克制消色差层级（见 `src/design/reader-palette.css` 与 `src/design/knowledge-reader.css`）；信号朱红 `#e04f26`（夜间 `#ff6842`）严格保留给播放头、时间轴拖块与故障告警灯。
- **对象身份色（正文、工作台、2D SVG 与 3D 统一）**：
  - Token / 输出 / 通过态：青 `#0b877d`（静态 Edition-A SVG 兼容 `#087f73` / 浅底 `#ddf4ef`）
  - 权重 / 计算单元：琥珀 `#c07a10`（静态 SVG 兼容 `#c78300` / 浅底 `#fff4cf`）
  - KV Cache / 显存层级：钴蓝 `#3658d8`（静态 SVG 兼容 `#4c65b6` / 浅底 `#e8edff`）
  - 集合通信 / 跨卡传输：梅紫 `#8f3ab8`（静态 SVG 兼容 `#9a4b86` / 浅底 `#f7e7f2`）
  - 控制面 / 调度：石墨灰 `#4e555e`（静态 SVG 兼容 `#66716d`）
  - 错误 / 禁配 / 退化瓶颈：警示红 `#c92a2a`（静态 SVG 兼容 `#b54237` / 浅底 `#fff0e9`）
- **并行维度与证据等级色**：TP 蓝、PP 琥珀、DP 青、EP 紫、CP 青蓝、PCP 朱红、DCP 品红；证据等级 `[S]` 青、`[C]` 蓝、`[D]` 深青、`[A]`/`[I]` 琥珀、`[M]` 紫、`[!]` 红。

### 1.1 矩阵四维正交视觉编码（昼夜双主题 WCAG 校验）

涉及数值矩阵与张量分片的 2D/3D 教学场景严格分离「色相定计算角色、符号定正负、框线定完成度、槽位编号定硬件归属」，废除卡号染满张量、负数变灰与明度三义过载（主数字对比度日间 `#111315` $\ge 15.75:1$，夜间 `#E6E8EC` $\ge 10.61:1$）：

| 计算角色 | Porcelain 日间（边缘墨色 / 固定格底） | Basalt 夜间（边缘墨色 / 固定格底） | 边界与排版语法 |
|---|---|---|---|
| **输入激活 `X`** | `#A63860` / `#F8E8EE` | `#FF98BD` / `#37212D` | 左侧输入括号 + 闭合实框 `1.5px` |
| **常驻权重 `W`** | `#965600` / `#FBF0D9` | `#F4BA55` / `#342916` | 顶部权重轴 + 固定端标 |
| **局部贡献 `Pᵣ`** | `#596577` / `#F0F1F3` | `#B7C2D2` / `#232A35` | 分段内框（`4px` 实段 / `3px` 间隔），降低多卡彩块面积 |
| **归约输出 `Y`** | `#08786F` / `#DDF3ED` | `#38D6C4` / `#103731` | 连续闭合外框 `1.5px` |
| **历史缓存 `KV`** | `#3658D8` / `#EBEEF9` | `#8EA9FF` / `#161E38` | 成对 K/V 槽阵与位置号 |

动态色独立于矩阵角色：通信路径 `#8036A7` / `#CD9AF4`，当前播放焦点 `#C04420` / `#FF936E`（`2px` 轮廓），普通结构线 `#B9BEC5` / `#485364`，未写入槽边界 `#777F89` / `#8895A8`。负值统一使用 `U+2212` `−` 号，已算出的 `0` 明确显示，未写入槽用开放四角接收槽，最终字号严禁小于 `12 CSS px`。

### 1.2 工坊像素场景与推演

工坊建筑使用 `--workshop-*` 材质色阶，从暗面到高光排列。等距场景按统一像素网格采样，工位编号和文字在屏幕空间独立排版。桌面端漫步时展示完整双层工坊，走到设备前镜头推进，推演屏从设备上方展开。漫步和播放始终使用同一张实时地图和同一套角色精灵，禁止替换成近景背景图。屏下保留当前设备与角色。Porcelain 使用木框、暖白屏和深青标记，Basalt 使用金属框、深蓝屏和薄荷色标记。画布、字幕和章节面板随站点主题一起切换，不能重置推演进度。路线固定在左下角，右下角或 Esc 返回原视角。推演使用单行短字幕，章节面板保留技术详解和正文链接。放大仅作用于推演画布，支持拖动查看细节。

桌面左栏默认展开，可收起。目录按八幕组织 40 章，使用对应设备缩图，当前章、思考题和正文链接同步更新。章号与推演步骤分开呈现。选择章节时定位到关联步骤，同段共享的章节保留读者的选择。按 2560 × 1440 设计时，侧栏宽 400px，幕标题 30px，单行字幕 24px，步骤 19px，操作文字 17px，机制图约 1846px 宽。缩放窗口时优先保证机制图完整和屏下工位可见。

工坊的昼夜场景共用 1536 × 1024 世界坐标。窗影、金属反射和建筑遮光保存在按主题加载的 WebP 美术层，机床、信号、角色、路线和交互标记由运行时分别绘制。镜头移动只改变同一组图层的视角。楼梯与楼下通道各有自己的通行高度，在楼下探索时仅移开遮挡视线的楼板。楼下的请求终端、配线架、硬件检修台和性能机柜共用八幕的推演屏、画布、步骤、字幕、进度条与详解。走近设备，角色留在原处观看。楼下的选学内容独立计时，回到主线后保留原章与播放位置，不改变八幕与 40 章的顺序或到访计数。压测动画必须标示教学样本，按请求时间计算在途、排队、运行、延迟与吞吐。

全览保持工位编号清晰，只有当前或悬停的编号展开名称。暂停且镜头停稳后停止绘制，切换主题、调整大小、拖动进度条时按需刷新。切到其他标签页时挂起工坊，回来后从离开的位置继续。减少动态效果模式下关闭装饰动画和镜头缓动。

## 2. 阅读字阶与响应式版式

- **字体栈**：正文与界面统一 `Inter` + `Noto Sans SC`（声明于 `src/design/font-families.css`），代码、形状与可核对数值统一 `JetBrains Mono`（`tabular-nums`）。
- **阅读字阶**：长文阅读与问答 `18px / 32px`（`prose`），导语/表格/输入框 `16px`，目录主项 `16px`、文章链接 `15px`、分组说明 `14px`，辅助说明 `13px`，次要短编号 `12px`（`micro`）。
- **阅读主站布局与交互破栏断点（`src/design/wiki.css`）**：
  - 常规桌面正文最大宽度 `--wiki-measure: 1200px`，右侧本页目录宽 `220px`（间距 `32px`）；打开右侧 `WikiPanel` 证据/问答侧栏时推挤正文并支持拖拽调宽。
  - **交互场景破栏与五档容器断点**：正文大型交互场景（`wiki-scene`）放宽至桌面目标 `1080px`（宽屏上限 `1160px`）；当主阅读可用区 `<1348px` 时自动收纳右侧 `.wiki-margin-rail`，同步恢复页首目录弹层与行内页边注；场景容器按 `>=960 / 860-959 / 720-859 / 520-719 / <520` 五档自适应重排。
  - 窄屏与移动端（`390px`）自动收起侧栏，宽表格、超宽代码块与单行长公式在自身容器内横向滚动，严禁撑出整页横向滚动条。

## 3. 双层 2D 教学图、推理工作台与 3D 场景规范

- **`PLATE` 立体拆解剖面与趣味微缩场景图（`public/wiki-illustrations/*.webp` + `native-svg`）**：透明去底紧裁 `.webp` 插画直接浮于 `.wiki-diagram` 纸面上（夜间玄武岩底无白边光晕），外层采用高清矢量圆点引线与开放式中文编号直标，位图内部禁止塞中文小字。
- **`FIG` 因景制宜机制矢量图（`layout: figure` 或 `mode: native-svg`）**：常规画布宽度推荐 `760–900px`（硬上限 `<= 900px`），系统架构蓝图（T1）与双栏协议时序图（T2）的 `native-svg` 按需开放宽图档 **`<= 1160px`**（与 [wiki-writing-standard.md](wiki-writing-standard.md) 保持一致）；分栏标题 `16px`、主标签 `14–15px`、辅助说明/等宽标识 `>=12px`（由 `pnpm wiki:svg-geometry` 守护）；严禁外层大底框或套框卡片八股。
- **推理工作台（`/#/tools`，`src/app/tools/studio/` + `src/design/tools.css`）**：统一围绕选定模型、量化权重、软硬件与负载组织「部署拓扑 · 模型结构 · 性能分析 · 配置检查」四视图，内嵌启动配置体检、昇腾旋钮雷达、日志排障与故障实战闯关，共享统一圆角阶梯（`4px / 8px / 12px`）、1px 细线与轻量层次。
- **首页城市、8 座 2D 交互沙盘与 14 篇共 16 处 `wiki-scene`**：首页城市模型保持 `DPR <= 1.25`、按需绘制与悬停暂停优化；8 座 SHA-256 指纹锁定 2D 交互沙盘遵守 [教学 2D 交互组件标准](2d-teaching-standard.md)；14 篇共 16 处 `wiki-scene`（9 处 WebGL 3D + 7 处精密 2D Canvas）及模型/硬件 3D 探索遵守 [教学 3D 与交互机制图标准](3d-teaching-standard.md)。
