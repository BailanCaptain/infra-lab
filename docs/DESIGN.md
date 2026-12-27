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
  prose: { fontFamily: "Inter / Noto Sans SC", fontSize: "16.5px (desktop) / 18.5px (>=1720px) / 19.5px (>=2200px) / 15.5px (split-docked)", lineHeight: "1.78 / 1.8 / 1.82" }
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

### 1.2 溪谷推理工坊

工坊面向桌面端（`>= 1024px`），占据站点顶栏以下的可用空间；Porcelain 晴昼与 Basalt 月夜切换统一由站点顶栏 `SiteNav` 控制（正式入口 `/#/journey` 不重复放置昼夜切换胶囊，避免顶栏叠床架屋）。打开「导览」或按 `M` 可选择八幕 40 章、四门专题、四个挑战或全部 203 个知识节点（左下导览卡在 `1280–1440px+` 桌面保持标题与 `oneLineInsight` 全文无省略展示，并按英雄距离动态切换 `开启本站 #XX` / `前往下一站 #XX →`）。左侧目录、右侧详解与关卡面板互斥。展开后先划出面板宽度，再按剩余画面重算投影中心、拾取与引线。保持主要装置、角色和当前读数可见。

#### 画面与动作

- 以林间溪流连接北林源流、西岸、东坡和南湾。任意验收窗口中，植被与活水合计至少 48%。用浅蜂蜜木、青石和黄铜区分走道、驳岸和机械部件。第 18 院独占沉降晶格池，其余院落用各自的装置解释机制。
- 先用岸线、地势和机械轮廓区分区域。北林用溪谷落差和观星台，西岸用船闸、回水湾和读书露台，东坡用铜砖铺地、空中吊运和桁架桥，南湾用潮沟、灯塔、石堤和栈桥。保留能看清水流去向的林间空隙，树冠需避开读者视线。铭牌沿支路和停驻点布置，正面朝向来路。
- Porcelain 用暖阳、春绿和清透水光。Basalt 在同一机位上换成银蓝月光、暖色提灯与萤火。静止切换主题时，同一物体的屏幕位置保持不变。
- 地面、桥面和水花以 38 纹素/米为基准，人物和精细道具使用 76 纹素/米。两者的网格边长保持 2∶1。保留角色自身的一纹素轮廓与接地阴影，按真实深度遮挡。停步使用站姿，行走按实际距离依次播放左脚着地、右膝抬起、右脚着地、左膝抬起。仅左右侧身互为镜像。
- 按 1、2、3 在鸟瞰、漫游、驻足之间切换。滚轮以指针为中心缩放。WASD、方向键或单击可行走地面控制移动。沿桥通行时保留栏杆、桥灯与桥头柱的净空。巡游者沿同一通行网格绕行。

#### 教学与操作

- 章号对应正文，步号对应幕内时间。一幕可有多个章节共用一步。推演在原景上用 SVG 引线指向装置，中文及数值用 DOM 排版，最小 12 CSS px。矩阵沿用 §1.1 的五种语义，数值、地址与形状使用 JetBrains Mono 等宽数字和数学负号 `−`。短字幕保持单行。技术细节、思考题和正文链接放入侧栏。
- 从漫游左下角或推演时间轴打开「原版动画」。动画在景物下方单独占位，镜头按余下高度重新取景。原图按显示尺寸重绘，变换后的文字至少 12 CSS px。主线可选幕、选步、从头播放或八幕连播。四门专题中原图随旋钮同步，原有十二组对照附带原版图解。
- 鼠标停留 100 ms 出现读数，按住 Shift 展开依据。单击钉住，Esc 或单击空白处解除。P 控制暂停，拖动进度条回看任意时刻，展开详解时暂停，收起后恢复原播放状态。
- C 在同一场景中并排比较两个条件，左侧为基线，右侧为当前机制。可按毫秒或输出词序对齐。没有输出词的实验显示事件序号。再次按 C 或 Esc 回到原章、原进度和播放状态。四门专题分别保存参数和时间。压测按请求实际到达、开始与完成时刻计算，无完成样本时不显示虚构分位数。
- 四个挑战由仿真回执驱动主画面、读数与追踪窗。F 切换右上角 288 × 162 CSS px 下游视图，单击小窗交换观察位置。调参后只接受最新一次回执。
- 收起关卡侧栏后仍能在装置旁调整预算、接通外池、改变前缀长度或增开码头。回看关键事件时定格装置与追踪窗。结束挑战后回到进入前的播放位置。
- 活跃期间硬件 WebGL 档位随显示刷新：`L0` 独显保持完整规格（`2048²` 阴影、12-tap SSAO、16-tap 景深、`HalfFloat` HDR），`L1/L2` 核显按档缩放阴影与景深以避免误触 `gpuFuse`。瞬态 WebGL 槽位回收（`evict()`）保留冻结画面并在交互或切回可见时自动恢复原档位，仅在真实上下文丢失或初始化失败时降级至 `L3`。停步、镜头停稳且没有推演播放时，最迟 8 秒停绘。暂停、页面隐藏时停止持续刷新。调整尺寸、切换主题或回拨可触发一次重绘。减少动态效果时取消装饰动画和镜头缓动。L3 保留同一路网、读数和控制。

## 2. 阅读字阶与响应式版式

- **字体栈**：正文与界面统一 `Inter` + `Noto Sans SC`（声明于 `src/design/font-families.css`），代码、形状与可核对数值统一 `JetBrains Mono`（`tabular-nums`）。
- **阅读字阶**：长文正文默认 `16.5px / 1.78`（`>=1720px` 宽屏升至 `18.5px / 1.8`，`>=2200px` 超宽屏升至 `19.5px / 1.82`，右侧分屏停靠场景时的左栏压缩正文为 `15.5px / 1.78`，见 `src/design/knowledge-reader.css`；通用 `--text-prose` 令牌保持 `18px / 32px`），导语/表格/输入框 `16px`，目录主项 `16px`、文章链接 `15px`、分组说明 `14px`，辅助说明 `13px`，次要短编号 `12px`（`micro`）。
- **阅读主站布局与交互破栏断点（`src/design/wiki.css`）**：
  - 常规桌面正文度量分三档：`--wiki-prose-measure: 680px`（长文行宽）、`--wiki-measure: 752px`（常规静态图与表格，`>=1720px` 为 `864px`，`>=2200px` 为 `972px`）、`--wiki-article-measure: 1080px`（交互场景破栏宽度，`>=1720px` 为 `1160px`，`>=2200px` 为 `1280px`）；右侧本页目录与证据轨宽 `240px`（间距 `28px`，`>=1720px` 为 `280px / 36px`）；打开右侧 `WikiPanel` 证据/问答侧栏时推挤正文并支持拖拽调宽。
  - **交互场景破栏与五档容器断点**：正文大型交互场景（`wiki-scene`）放宽至桌面目标 `1080px`（宽屏上限 `1160px`）；当主阅读可用区 `<1348px` 时自动收纳右侧 `.wiki-margin-rail`，同步恢复页首目录弹层与行内页边注；场景容器按 `>=960 / 860-959 / 720-859 / 520-719 / <520` 五档自适应重排。
  - 面向桌面端（`>= 1024px` 视口及桌面分屏停靠场景）；宽表格、超宽代码块与单行长公式在自身容器内横向滚动，严禁撑出整页横向滚动条。

## 3. 双层 2D 教学图、推理工作台与 3D 场景规范

- **`PLATE` 立体拆解剖面与趣味微缩场景图（`public/wiki-illustrations/*.webp` + `native-svg`）**：透明去底紧裁 `.webp` 插画直接浮于 `.wiki-diagram` 纸面上（夜间玄武岩底无白边光晕），外层采用高清矢量圆点引线与开放式中文编号直标，位图内部禁止塞中文小字。
- **`FIG` 因景制宜机制矢量图（`layout: figure` 或 `mode: native-svg`）**：常规画布宽度推荐 `760–900px`（硬上限 `<= 900px`），系统架构蓝图（T1）与双栏协议时序图（T2）的 `native-svg` 按需开放宽图档 **`<= 1160px`**（与 [wiki-writing-standard.md](wiki-writing-standard.md) 保持一致）；分栏标题 `16px`、主标签 `14–15px`、辅助说明/等宽标识 `>=12px`（由 `pnpm wiki:svg-geometry` 守护）；严禁外层大底框或套框卡片八股。
- **统一两幕推理工作台（`/#/tools`，`src/app/tools/workbench/` + `src/design/workbench-v25.css` + `src/design/tools.css`）**：围绕选定模型、量化权重、软硬件与负载统一组织「01 物理部署 · 02 运行与性能」两幕工作台，内嵌启动命令导入/反算、A/B 方案对照与设置抽屉（独立模型结构目录位于 `/#/model?catalog=1`），共享统一圆角阶梯（`4px / 8px / 12px`）、1px 细线与轻量层次。
- **首页城市、8 座 2D 交互沙盘与 14 篇共 16 处 `wiki-scene`**：首页城市模型在 `L0` 硬件 GPU 上保持清晰 `DPR <= 2`（由 `gpuFuse` 按档位降至 `L1: 1.5` / `L2: 1`），配合按需绘制与悬停暂停优化；8 座 SHA-256 指纹锁定 2D 交互沙盘遵守 [教学 2D 交互组件标准](2d-teaching-standard.md)；14 篇共 16 处 `wiki-scene`（9 处 WebGL 3D + 7 处精密 2D DOM/SVG）及模型/硬件 3D 探索遵守 [教学 3D 与交互机制图标准](3d-teaching-standard.md)。
