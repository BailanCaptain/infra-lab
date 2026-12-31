# 硬件 3D 的建模依据与复核方法

**复核日期 2026-12-31。** 硬件页「华为 ASCEND」有三个机型入口和三个超节点入口。机型与组网共用相符的部件。下表列出各入口的装配关系，兼容旧方案的 GLB 另计。

| ASCEND 入口 | `model` | 计算侧 | 互联侧 |
| --- | --- | --- | --- |
| Atlas 800T A2 | `atlas-800t-a2` | 42U 示例柜，4U 整机，8 个 NPU 模组 | 机内 HCCS |
| Atlas 800I A3 | `atlas-800i-a3` | 42U 示例柜，10U 整机，8 个 NPU 模组 | 服务器前置灵衢总线板 |
| 昇腾 950 | `ascend-950dt` | 从 01 单柜打开，与 Atlas 950 共用 44OU 液冷计算柜及 1OU 刀片 | 计算柜后插灵衢互联刀片 |
| Atlas 800I A3 · 384 组网 | `atlas-800i-a3-384` | 16 柜 × 3 台 × 8 模组 = 384 个模组 | 4 个 42U 示例柜，每柜 14 台 LingQu 630 V1 |
| Atlas 900 A3 SuperPoD | `atlas-900-a3` | 12 柜 × 4 个 8U 节点 × 8 模组 = 384 个模组 | 4 个 47U 总线设备柜，每柜 14 台 LingQu 630 V1 |
| Atlas 950 SuperPoD | `atlas-950` | 16 柜 × 8 块 NPU 刀片 × 8 颗 950DT = 1,024 颗 | 4 个 44OU 灵衢互联柜，每柜 4 台 LingQu 550L Box |

**证据分三层。** 规格表和正文用于核对部件数量、尺寸与连接关系。结构图和照片用于判断朝向、间距和示例排位。看不到的内部坐标、走线、管形和拆解轨迹按教学示意绘制。逻辑框图能说明一个光口接几颗芯片，不能给出它们在 PCB 上的坐标。本文尺寸统一按高 × 宽 × 深记录。未使用厂商 CAD、实机扫描或逐件测量。

两份 A3 技术白皮书的官网页面此次只能核对书名和版次。其图表编号沿用原建模记录，LingQu 630 V1 的内部部件、交换逻辑和冗余配置另按 800I A3 用户指南复核。950 机柜规格取自昇腾官网，柜内图表编号对应下文标明的白皮书公开副本。

## 怎样读这套图

1. **看装配关系**时，先选机型，进入整机层并切换正反面。内部层可将展开距离调到 0。单独选中风扇、电源或网络接口等部件时，镜头会先对准它朝向机箱外的一面，点「部件内侧」可翻面。默认展开和单独查看部件会移开遮挡物，平移、旋转或抬起部件。这些动作只帮助观察。
2. **看部署方案**时，A3 两个 NPU 抽屉会分组展开。Rank 柱和通信曲线表示软件映射。卡号、逻辑设备号、进程内编号和 Rank 需要分别核对。回到单个抽屉可看装配姿态。
3. **看封装与流向**时，图中小块表示功能区域。未公开的显存堆叠数、封装走线、触点针脚定义、冷板水路、机内线束和散热器细节均作简化。动画仅解释数据搬运步骤。安装、布线、检修、选型和 NUMA 绑核应核对具体机型的文档、配置与现场拓扑。

## 华为整机和板卡

### Atlas 800T A2 训练服务器

- **4U 机身**为高 175、宽 447、深 790 mm。前面板上排左右各 5 个竖向盘位，中央 3 个风扇，下排 5 个风扇。示例选 4 SATA + 6 NVMe。背面右上 4 个电源，下方 B1 至 B4 各为双口接口卡。管理口左侧未选装灵活 IO 卡。后部六片挡板中当前配置仅 Slot 1、2 支持 PCIe 标卡。
- **俯视时让后置网口朝上。** CPU 主板后排从左至右为 2、1，前排为 3、4。下层 NPU 载板按图 4-19 的丝印与图 4-20 的接口方向对齐后，后排为 8、7、6、5，前排为 4、3、2、1。NPU 朝向由图推定，尚无实机复核。物理号 1–8 与表 4-12 的默认逻辑号 0–7 对应。部署方案可选择 32 GB，默认展示 64 GB。
- 依据为[技术白皮书第 16 版，2026-05-12](https://e.huawei.com/cn/documents/products/computing/b0b253c4d5da4e05ba80a39e3dc65fd2)图 4-17、4-19 至 4-21、表 4-12 和物理规格表。对照[产品规格](https://e.huawei.com/cn/products/computing/ascend/atlas-800t-a2)、[图库](https://info.support.huawei.com/computing/tools/gallery/enterprise/ascend-computing/detail?currentProduct=149&lang=zh)和[用户指南第 20 版，2025-11-17](https://serverflow.ru/upload/iblock/3bf/q2u89s80gevj3m17qvilz9qxunjf4x9e/%D0%A0%D1%83%D0%BA%D0%BE%D0%B2%D0%BE%D0%B4%D1%81%D1%82%D0%B2%D0%BE%20%D0%BF%D0%BE%D0%BB%D1%8C%D0%B7%D0%BE%D0%B2%D0%B0%D1%82%D0%B5%D0%BB%D1%8F%20Huawei%20Atlas%20800T%20A2.pdf#page=12)图 2-1、2-3、2-4、2-6、2-9 至 2-12、表 2-9。

### Atlas 800I A3 超节点服务器

- **10U 单机**为高 442、宽 447 mm。前后面板间距 900 mm，含突出件的最大深度为 920 mm。背面上方 6 个双输入电源，下方为 A2、K、A1 三个抽屉，每屉 5 个风扇。两个 NPU 抽屉各有 4 个模组、一套液冷辅助风冷系统（LAAC）及 2 块上下共用的冷板。3.2 TB/s 是单模组的带宽上限。
- **前面板**有三块灵衢总线板和一块混合板。前三块共 6 颗总线交换芯片，混合板下半部 1 颗，上半部独立的 4 颗 CDR。共 56 个灵衢口和 8 个 RoCE 口。右侧 IO 框有 10 个盘位、管理接口和 3 个转接模组。转接板共六个连接位置，当前仅支持 Slot 1–5。Riser 3 仅 Slot 5 可用，支持双槽卡。下部灵活 IO 位置为假面板。
- 依据为[超节点技术白皮书第 07 版，2026-05-12](https://e.huawei.com/cn/documents/products/computing/5f99170196404c5f90a7d0638c613652)图 6-16 至 6-18、图 6-28 至 6-30、第 6.6.2 和 6.7.2 节、图 6-44 至 6-47、表 7-1 和 7-3。对照[产品规格](https://e.huawei.com/cn/products/computing/ascend/atlas-800i-a3)和[超节点用户指南第 09 版，2025-12-01](https://serverflow.ru/upload/iblock/367/c91r0w4fbqsri6ux0q5y09ylypwymssp/%D0%A0%D1%83%D0%BA%D0%BE%D0%B2%D0%BE%D0%B4%D1%81%D1%82%D0%B2%D0%BE%20%D0%BF%D0%BE%D0%BB%D1%8C%D0%B7%D0%BE%D0%B2%D0%B0%D1%82%D0%B5%D0%BB%D1%8F%20Huawei%20Atlas%20800I%20A3.pdf#page=19)第 2、3 章。本文两本华为用户指南采用公开镜像，优先查阅官网同型号白皮书。

#### 抽屉与设备号

按白皮书表 6-3 和[指南图 2-16 与表 2-3](https://serverflow.ru/upload/iblock/367/c91r0w4fbqsri6ux0q5y09ylypwymssp/%D0%A0%D1%83%D0%BA%D0%BE%D0%B2%D0%BE%D0%B4%D1%81%D1%82%D0%B2%D0%BE%20%D0%BF%D0%BE%D0%BB%D1%8C%D0%B7%D0%BE%D0%B2%D0%B0%D1%82%D0%B5%D0%BB%D1%8F%20Huawei%20Atlas%20800I%20A3.pdf#page=36)记录宿主机默认逻辑编号。观察者站在机箱背面，左侧是 Slot 3、4，右侧是 Slot 1、2。点选任一 LAAC，可单独拆开一对共用冷板的模组，或切到「仅冷板」。

| 抽屉 | Slot 1 右上 | Slot 2 右下 | Slot 3 左上 | Slot 4 左下 |
| --- | --- | --- | --- | --- |
| 上层 A2 | ACU1 · 0、1 | ACU2 · 2、3 | ACU5 · 8、9 | ACU6 · 10、11 |
| 下层 A1 | ACU3 · 4、5 | ACU4 · 6、7 | ACU7 · 12、13 | ACU8 · 14、15 |

A2 在此处指抽屉编号。K 抽屉上层为 CPU 1、2，下层为 CPU 3、4。白皮书表 7-1 和[指南表 3-1](https://serverflow.ru/upload/iblock/367/c91r0w4fbqsri6ux0q5y09ylypwymssp/%D0%A0%D1%83%D0%BA%D0%BE%D0%B2%D0%BE%D0%B4%D1%81%D1%82%D0%B2%D0%BE%20%D0%BF%D0%BE%D0%BB%D1%8C%D0%B7%D0%BE%D0%B2%D0%B0%D1%82%D0%B5%D0%BB%D1%8F%20Huawei%20Atlas%20800I%20A3.pdf#page=68)列出全机 64 个 DIMM 槽，每板 32 槽。[整机产品页](https://e.huawei.com/cn/products/computing/ascend/atlas-800i-a3)列出 32 槽。模型按带有结构图的两份资料绘制 64 槽，每板示意装入 16 根内存。插槽数与已装内存条数分开计算，交付配置需按批次另核。

### 昇腾超节点

从整排看，哪些柜提供计算，哪些柜把不同计算柜接起来？从柜内看，选中的设备占几个槽位，光口朝向哪边，内部几颗芯片共同服务一个端口？计算侧还能沿抽屉或刀片找到与目标模组共用冷板的另一颗芯片。展开距离只用于观察，回到原柜位可核对装配关系。

1. **交换路径**为 00 整排 → 01 单柜 → 02 交换机 → 03 交换内部。三款组网都可从中间四柜任选一个总线设备柜或灵衢互联柜，按柜内编号选设备，抽出后看正反面，再展开内部。A3 的 48 个业务口在正面，950 的 128 个业务口在背面。管理交换机和计算柜内的互联刀片另计。
2. **计算路径**从计算柜进入，点柜面或「柜内定位」选设备。950 按逻辑节点同时标出 CPU、NPU 和共享 IO 刀片。可切换要抽出的 CPU / NPU 刀片或再点柜面上的目标刀片。例如逻辑节点 5 的 CPU 在 28 OU，NPU 在 23 OU，节点 5–8 共用 27 OU 的 IO 转换刀片。展开 CPU 刀片可看两颗鲲鹏封装。要看 950DT 晶粒，选配对的 NPU 刀片。
3. 点「展开内部」，点部件、带箭头的标注或左上角的编号选择器进入特写。点「共用冷板」核对两个模组，点模组再进入「封装晶粒」。顶部路径可直接回到原整机、原柜位或整排。900 A3 和 950 回到整排后，点「查看计算柜」能回到刚才的柜位和设备，再次抽出时保留芯片编号。直接选另一柜则按新柜定位。关闭系统动效时跳过抽出动画。

#### 按位置复核

独立硬件页的 `rack` 在所选柜型内计数，柜号、柜内设备序号 `device` 和模组号 `module` 从 1 算起。带柜号时，`level` 从单柜的 0 起算，1 表示抽出的设备，2 表示设备内部。它比界面上含整排的步骤编号小 1。

- **交换设备**用 `/#/hardware?vendor=ascend&model=atlas-950&rackView=fabric&rack=4&device=4&level=2` 核对末柜末台。换成 `atlas-900-a3` 或 `atlas-800i-a3-384` 时，末台为 `device=14`。
- **计算设备**用 `/#/hardware?vendor=ascend&model=atlas-950&rack=16&device=5&module=8&level=4` 核对末柜逻辑节点 5 的末号封装。950 CPU 分支用 `blade=cpu&processor=1&level=3`，处理器标识为 CPU0 和 CPU1。800I A3 计算柜的 `device` 为 1–3，光纤平面 `plane` 为 1–7。

#### Atlas 900 A3 SuperPoD

- 按[华为产品规格](https://e.huawei.com/cn/products/computing/ascend/atlas-900-a3-superpod)与[同型号技术白皮书第 07 版，2026-06-12](https://e.huawei.com/cn/documents/products/computing/c6e81925d3cf4673a44a687d03a0d6d7)图 1-1、4-1、4-2、5-1 和 5-2 绘制。单柜 47U，高 2,250、宽 600、深 1,150 mm，不含可选柜门。两侧各 6 个液冷计算柜，中间 4 个风冷总线设备柜。机房通道、运输间隙和实际柜号以现场为准。
- 计算节点位于 5–12、15–22、23–30、33–40 U，31U 放可选 GE 交换机，42–47 U 为两个电源框。表 6-15 的单节点尺寸为 352.8 × 536 × 900 mm。图 6-6、6-13 的 15 个风扇分三排，正面为方形护网，另有 10 个盘位和两个 Riser 区。按图 6-10、6-11 及表 6-4，从背面看，左侧 6 对供回水口，右侧 4 个电源接口。中间四列总线板上排为 PIC2、4、6、8，下排为 PIC1、3、5、7。右上 PIC8 的 8 口为参数面，其余 7 组共 56 口接灵衢。此处不使用 800I A3 的 10U 机框。
- **8U 计算节点**按第 6 章图 6-2 至 6-4、6-13、6-14、6-18、6-23、6-24 和表 6-8、6-13 绘制。上层 A2 和中层 A1 分别为两个 NPU 抽屉，下方 K 为 CPU 抽屉。K 内有两块基础板，合计 4 颗鲲鹏 920、64 个内存位置，按本版配置安装 32 根。前部示例含 8 个 NVMe 和 2 个 SATA 盘位，选用 Riser 卡 2-2 时支持槽 1、2、3、5、6。内置 8 个 4056 风扇与前面板的 15 个 8080 风扇分开计数，实机装配可能不同。PSU1–7 的功能按第 6.4.6 节标记，含缓启板。
- **编号与冷板**按图 6-39 至 6-43、表 6-12 绘制。站在本机前面板一侧，右上、右下、左上、左下依次为 Slot 1、2、3、4，A2 对应 ACU1、2、5、6，A1 对应 ACU3、4、7、8。每个模组对应两个逻辑设备，如 A1 Slot 4 的 ACU8 对应 14 和 15。每个 NPU 抽屉有两对供回水口，两个模组的封装盖相对、共用一块冷板。K 另有两对供回水口。
- **复用边界**沿用原 A3 模组、两块基础板、处理器和内存的几何。前后朝向和抽屉层序按 900 A3 改装，使用机柜供回水接口与液冷块。10U 服务器的后置风扇、前置总线板、空气散热器和 LAAC 不能整套套用。相同部件的教学网格无法证明两个产品的部件实物可互换。双设备计算区表示逻辑关系，不推定实际晶粒形状。
- **总线设备柜**采用图 5-2 的 1U 理线框配置。每柜 14 台 LingQu 630 V1、7 个理线框和 1 个电源框。2U 设备自下而上起于 10、13、15、18、20、23、25、28、30、33、35、38、40、43 U。3U 位置装可选 GE 交换机。两种柜的管理交换机按图 4-15 和第 5.3.5 节选用 [S5736-S48T4XC](https://info.support.huawei.com/info-finder/vue/tool/en/enterprise/hardwarecenter?keyword=98011026)，正面有 48 个电口和 4 个 SFP+ 口。下钻对象为承载灵衢业务的 2U 设备。

#### Atlas 950 SuperPoD

- 采用[昇腾官网的 1,024 卡配置](https://www.hiascend.com/hardware/cluster?tag=900ai)，与[华为云 A5 超节点说明](https://support.huaweicloud.com/resmgmt-modelarts/resmgmt-a5_0002.html)、[华为实机发布](https://www.huawei.com/cn/news/2026/7/atlas-950-superpod)交叉核对。16 个计算柜和 4 个灵衢互联柜均为 44OU 液冷柜，高 2,250、宽 600、深 1,400 mm。模型两侧各放 8 个计算柜，中间放 4 个互联柜。[Open Compute Project 对 OpenU 的定义](https://www.opencompute.org/news/introducing-the-open-rack/)是每 OU 48 mm。官网液冷版每颗 950DT 为 96 GB，带宽最高 4 TB/s。下述白皮书表 8-7 另列 144 GB 上限，整排采用官网配置。
- 柜内依据为[《Atlas 950 SuperPoD 超节点技术白皮书》第 01 版，2026-08-10 的第三方公开副本](https://www.scribd.com/document/1094064499/Atlas-950-SuperPoD-%E8%B6%85%E8%8A%82%E7%82%B9-%E6%8A%80%E6%9C%AF%E7%99%BD%E7%9A%AE%E4%B9%A6-1-pdf)。按图 4-11、4-12 和表 4-6、4-20，CPU 刀片占 14–17 和 28–31 OU，NPU 刀片占 18–21 和 23–26 OU，IO 转换刀片位于 13、27 OU。每柜 3 个电源框。第 7 至 9 章给出三种刀片的前面板至 Phoenix 连接器深度 780 mm，至供电连接器深度 965 mm。CPU 和 NPU 刀片均绘出两种深度，IO 转换刀片仅作柜内定位。
- **两种独立刀片**按第 7、8 章与[昇腾官网对刀片、冷板的介绍](https://www.hiascend.com/activities/dynamic-news/20260918-2)交叉核对。两者各占 1 OU，机身高 46.5、宽 530 mm。背面各有 4 个 Phoenix、1 个 SHLM、1 对供回水接口和 1 个供电鸭嘴接头。柜内与抽出后使用相同面板和安装基准。
- **CPU 刀片**按第 7.1、7.3 节、表 7-8 和 7-11 采用 2 颗鲲鹏 950，各 12 通道、每通道 1 个内存槽。示例选配 24 根 RDIMM、4 块 2.5 英寸 NVMe，2 组 Riser 提供至多 4 个 PCIe 5.0 x16 槽位。1 套液冷组件覆盖处理器、内存及电源板，6 个 4056 风扇辅助散热。复用通用处理器封装网格，特写止于外观，CPU0 和 CPU1 的左右方位为示意。
- **NPU 刀片**按第 8.1、8.3 节及表 8-7 绘制 4 组双模组。每组 2 颗 950DT 共用液冷散热器，BMC 和 UBM 所在的管理板有 2 个辅助风扇。封装按下文架构白皮书图 3-1，包含 2 颗计算晶粒、2 颗通信晶粒和 4 个高速内存模块。NPU1–8 对应 Slot ID 0–7。公开副本无法清楚核对图 8-11 的空间排位，组内编号顺序、相邻关系、接口间距及水路为示意。

##### 950 的柜内互联与跨柜互联

1. **计算柜背面看竖插刀片。** 按图 4-12、表 4-20 和第 10 章，每柜 4 块后插灵衢互联刀片，与前插计算刀片正交。表 10-8、图 10-13 给出单片 1,018 × 79.3 × 370 mm，不含局部突出件。站在柜后看到刀片自身的前面板，表 10-1 列 8 个 PIC 子卡，每个 4 个 800G OSFP-RHS 光口。朝柜内的一面按图 10-9、表 10-3 有 18 个 Phoenix、1 个 SHLM 和 1 个电源连接器。表 10-7 列两层 PCB，每层 10 颗互联芯片，三层冷板。此处用柜内位置和端口说明正交关系，刀片内部规格仅供辨别设备。
2. **互联柜正面看横装设备。** 图 5-11、表 5-6、5-15 及第 5.2.1 节列出顶部 1 个 2OU 电源框、6 个电源模块、RM310 和 4 台灵衢互联设备。第 11 章推荐型号为 LingQu 550L Box。表 11-11、图 11-22 给出机身 238 × 530 × 1,085 mm，不含挂耳与把手。5OU 的安装高度为 5 × 48 = 240 mm。表 5-6 中的 5OU 标注指假面板。模型把 4 台设备分别放在 11–15、16–20、21–25、26–30 OU，绝对排位按示例处理。
3. **设备正反面。** 图 11-2、11-9、11-14、表 11-5 和第 11.6.3、11.6.4 节对应主控、风扇及后部接口。正面左侧是独立主控 MPU310，中间两排共 6 个风扇（5+1 冗余），右侧是电源按钮。背面 128 个 800G OSFP-RHS 光口按 16 列 × 8 行绘制，白皮书规定先从上到下，再从左到右编号。背视左侧为一对液冷快接，右侧为鸭嘴供电连接器。面板朝向与阵列参照[现场照片](https://m.21jingji.com/article/20260903/herald/c0eabc1cee227ce333bea2c755e554f1.html)和[结构及前后视图](https://www.oreacoo.com/article/508/)，孔距、线束与柜内管线有简化。
4. **交换内部。** 图 11-3 和表 11-10 区分管理 CPU 与 2 颗互联芯片。每颗芯片有 128 条 400G 链路，合计 51.2 Tbit/s。每个外部光口各取两颗芯片的一条链路，合计 800G。按图 5-8 和第 11.4 节，冷却液依次流过光模块、主芯片和电源砖的冷板。光模块上面液冷、下面风冷。风从风扇侧进入，从端口侧排出。芯片位置、封装丝印与基板细节、冷板形状和板内信号路径为示意。
5. **两端口数可互相校验。** 第 5.2.3 节与图 5-9 的 1,024 卡示例有 8 个平面，每块后插刀片提供两个平面接口，每个平面接两台跨柜设备。计算侧 16 柜 × 4 片 × 32 口 = 2,048 口，互联侧 4 柜 × 4 台 × 128 口 = 2,048 口。两端数量相等只能核对规模，具体配对还需现场跳纤表。

#### Atlas 800I A3 的 384 光互联示例

在「超节点」下选择「800I A3 · 384 组网」。按[白皮书图 1-3、2-1、4-2 和 5-2](https://e.huawei.com/cn/documents/products/computing/5f99170196404c5f90a7d0638c613652)，48 台服务器 × 每台 8 个物理 NPU 模组，共 384 个。56 台灵衢总线设备分为 7 个平面，每个平面 8 台，每台设备提供 48 个连接位置。每台服务器有 56 个灵衢口，整组共 48 × 56 = 2,688 条连接。每台另有 8 个 RoCE 口，属于独立参数面。

整排与单柜均从 `cabinet-42u.glb` 和 `atlas-800i-a3.glb` 读取几何、材质、安装高度与前面板基准。点选一台服务器和一个平面，画面只显示相应的 8 条连线。再点同一台可看整机。返回超节点后恢复原先的服务器和平面。图中将服务器装入 16 个 42U 教学机柜，每柜 3 台。中间 4 柜各装 14 台总线设备，自 1U 起每台占 2U，上方留 1U 理线。同一平面的 8 台设备每柜取 2 台。柜数、分组、线缆路径和端口配对均为教学示意。

#### 两款 A3 共用的 LingQu 630 V1

1. **机身与面板。** 900 A3 白皮书图 7-6、7-7 及表 7-11 对应 2U 机身，尺寸为 88.1 × 442 × 600 mm。800I A3 白皮书图 1-3、4-2 对应端口与散热部件。正面 48 个 QSFP-DD 业务口按上方一排、下方两排绘制，每排 16 口。背面 4 个风扇并排，一侧上下叠放 2 个电源，另一侧为管理板。孔距与安装间隙按图估计。
2. **物理结构。** [《Atlas 800I A3 超节点用户指南》第 09 版公开镜像](https://serverflow.ru/upload/iblock/367/c91r0w4fbqsri6ux0q5y09ylypwymssp/%D0%A0%D1%83%D0%BA%D0%BE%D0%B2%D0%BE%D0%B4%D1%81%D1%82%D0%B2%D0%BE%20%D0%BF%D0%BE%D0%BB%D1%8C%D0%B7%D0%BE%D0%B2%D0%B0%D1%82%D0%B5%D0%BB%D1%8F%20Huawei%20Atlas%20800I%20A3.pdf#page=15)图 1-6 标出 QSFP-DD 接口板、理线架、导风板、CPU 扣卡与底板、机箱、管理板、风扇、电源、电源转接板、铜排、散热器和业务交换板。第 1.3 节列出风扇 3+1、电源 1+1 冗余。进风侧取决于风扇和电源的风道配置。模型将细小装配件合并，部件轮廓与坐标为示意。
3. **交换逻辑。** 同一指南的图 1-8 将管理 CPU 经两路 PCIe ×1 分别接到 2 颗交换芯片。两颗芯片各向每个 QSFP-DD 口提供 200G，组成 48 个 400G 口。按单向标称速率相加，48 × 400 Gbit/s = 19.2 Tbit/s。图 1-4 的 384 卡组网可从两端复算，48 台服务器 × 56 口 = 56 台总线设备 × 48 口 = 2,688 条连接。服务器另有的 8 个 RoCE 口不计入其中。
4. **封装与风冷示意。** 特写中的 ASIC A、ASIC B 用于区分两颗芯片，封装丝印和基板细节为教学示意。散热器以金属底座示意热量从芯片传到平行鳍片的路径。现有资料未提供原厂材料表，无法确认底座的具体材质。

### 旧部署链接兼容

Atlas 800 推理服务器（型号 3000）与 Atlas 300I Duo 已从 ASCEND 目录移除。保留 `atlas-800-3000` 的旧链接、部署映射和原 GLB，下列资料供回归这些存量方案时核对。

- **机箱**按[型号 3000 技术白皮书第 17 版，2025-04-07](https://e.huawei.com/cn/documents/products/computing/df6c7e7a3cf4417dae9d750300d1b20a)图 5-1、5-10、5-11、5-22、5-24、5-33 和第 5.8 节绘制，对照[整机产品页](https://e.huawei.com/cn/products/computing/ascend/atlas-800-inference-3000)。2U 机身为高 86.1、宽 447、深 790 mm。本例前面为三排四列共 12 个 3.5 英寸盘位，后视右下为两个电源，转接板下方为两个灵活 IO 位置。
- **四卡示例**按[昇腾的调度说明](https://www.hiascend.com/doc_center/source/en/mindcluster/730/clustersched/schedulingug/dl_affinity_0009.html)和[转接卡兼容性案例第 3.1 节](https://www.hiascend.com/developer/techArticles/20261109-7?envFlag=1)核验。采用 02580179 时，Duo 分别位于 Slot 1、2、4、5，3、6、7、8 留空。每卡有 2 个 AI 处理器。该示例只对应所列选件，不能外推到所有转接板或推断实际链路协商宽度。
- **板卡**按[300I Duo 技术白皮书第 12 版，2025-04-25](https://e.huawei.com/cn/material/server/85fa6a5485964ea7881b479874e7f779)表 3-1、[产品规格](https://e.huawei.com/cn/products/computing/ascend/atlas-300i-duo)及[外观图](https://www.hiascend.com/doc_center/source/zh/Atlas%20300I%20Duo%20Inference%20Card/Atlas%20300I%20Duo%20Inference%20Card/apn_002.html)绘制。长度 266.7、高度 111.15、厚度 18.46 mm，另计安装挡板。全高单槽，整卡有 48 GB 和 96 GB 两档。颗粒位置、走线和插座内部为示意。

### 昇腾 950DT 和 950PR

[《昇腾 950 NPU 架构白皮书》](https://public-download.obs.cn-east-2.myhuaweicloud.com/ascend/%E6%98%87%E8%85%BE950%20NPU%E6%9E%B6%E6%9E%84%E7%99%BD%E7%9A%AE%E4%B9%A6.pdf#page=12)第 12–15 页图 3-1 前的说明和表 3-1 是封装和参数依据。另对照[昇腾处理器产品页](https://www.hiascend.com/zh/hardware/processor)。两款均含 2 颗计算晶粒和 2 颗通信晶粒。图中将架构图旋转 90°。18 个复用端口属于单芯片，不能据此推算刀片或整柜的外接光口数。

「昇腾 950」从 `ascend-950dt` 的 01 单柜进入，与 `atlas-950` 使用同一套计算柜、刀片和双模组冷板。工作台的 `950pr-128g` 与兼容链接 `ascend-950pr` 只切换芯片级封装、参数和数据流。PR 借用的板、刀片、散热与柜体均为教学示意，不能据此判定 Atlas 950 SuperPoD 支持 PR 配置。选择 20 柜组网后按 950DT 口径展示。

**部署映射。** 单节点 8 个 Rank 按 Slot ID 0–7 对应到模组。展开时移开共用冷板，显存柱和通信弧线跟随各封装盖中心。多节点演示按每柜 8 个逻辑节点顺序定位，超出 16 个计算柜时循环使用代表柜位。跨节点连线以刀片尾部的 Phoenix 接头为起点。该映射用于演示工作台方案，并不推断现场绑卡顺序或实际跳纤。柱高采用方案传入的显存预算，产品参数仍按下表列示。

| 型号 | 高速内存模块 | 白皮书容量与带宽 | 本页口径 |
| --- | ---: | --- | --- |
| 950DT | 4 | 144 或 96 GB，最高 4 TB/s | Atlas 950 液冷版用 96 GB，旧方案中的 128 GiB 仅为部署预算 |
| 950PR | 8 | 128 GB 对应 1.6 TB/s，112 GB 对应 1.4 TB/s | 选择 128 GB 示例，约 119.21 GiB |

## NVIDIA 整机和板卡

### DGX H100 与 DGX B200

对照 2026-10-17 版两本用户指南的第 1 章、机械规格表、正反面、主板和 GPU 托盘图。图中卸下前部装饰面罩。两机最大宽度 482.3 mm、最大外深 897.1 mm。机箱两侧挂耳和把手计入外形。背面右侧转接架上的两个 M.2 启动盘与前置 8 块 U.2 数据盘分开。两机的计算网络均通过 4 个双路 OSFP 连接 8 个单口 ConnectX-7，存储与管理网络另计。

- **DGX H100** 取[DGX H100/H200 指南](https://docs.nvidia.com/dgx/dgxh100-user-guide/introduction-to-dgxh100.html)中的 H100 配置。8U，高 14 英寸（355.6 mm，指南取整为 356 mm），4 列 × 3 排风扇、8 个 SXM5 模组、4 颗 NVSwitch。按[Hopper 架构说明](https://developer.nvidia.com/blog/nvidia-hopper-architecture-in-depth/)区分完整 GH100 与 80 GB H100 SXM5。后者启用 5 个 HBM3 堆栈，画面合并为两侧读取区域。
- **DGX B200** 依据[B200 指南](https://docs.nvidia.com/dgx/dgxb200-user-guide/introduction-to-dgxb200.html)和[DGX B200 规格](https://www.nvidia.com/en-gb/data-center/dgx-b200/)。10U，高 444 mm，5 列 × 4 排风扇，8 个 GPU 合计 1,440 GB，2 颗 NVSwitch，另有 2 个 BlueField-3。按[Blackwell 架构](https://www.nvidia.com/en-us/data-center/technologies/blackwell-architecture/)区分单个封装内的双晶粒互联和 GPU 之间的 NVLink。

### DGX GB200 NVL72

每个 1U 计算托盘含两组 Grace Blackwell，共 2 CPU、4 GPU、4 块 E1.S 数据盘、1 个内部 M.2 启动盘、4 路 400G 计算网络和 2 个 BlueField-3。CPU 和 GPU 采用液冷，网卡区域保留风冷。后部有直流接口和液冷快接。托盘深度、板上精确坐标、支路形状和接头按示意绘制。

依据[DGX GB 机架系统用户指南](https://docs.nvidia.com/dgx/dgxgb200-user-guide/hardware.html)（2026-09-17）硬件章节中 GB200 的图 1、3、5、7、9、11、13、15，另对照[DGX SuperPOD GB200 参考架构](https://docs.nvidia.com/dgx-superpod/reference-architecture-scalable-infrastructure-gb200/latest/dgx-superpod-components.html)。只采用 DGX GB200 配置，GB300 和第三方方案要另核。

### H100 NVL PCIe

依据[H100 NVL GPU Product Brief，PB-11773-001 第 01 版，2024-03](https://www.nvidia.com/content/dam/en-zz/Solutions/Data-Center/h100/PB-11773-001_v01.pdf#page=16)表 1、2、6 和图 3–8。单卡 94 GB。双槽卡两两相邻，每对使用 3 只独立的两槽 NVLink 桥。按图 5 校准 266.7 mm 长度、111.15 mm 全高（含桥接边）和键槽方向。单独绘制卡尾 16 触点辅助供电座。PCIe ×16 的 164 个触点和 1 mm 节距参照 [Samtec PCI Express Edge Card Sockets 第 1 页，DigiKey 存档](https://mm.digikey.com/Volume0/opasdata/d220001/medias/docus/6129/pcie.pdf#page=1)。仅用于核对通用接口，未认定本机采用该料号。两对板卡装在示意 4U 机箱内，主机、转接板布局及其他选件均不对应指定整机。

## 机柜

- 四根立柱采用[IBM 机架孔距说明，图 3-21 和 3-22](https://www.redbooks.ibm.com/redpapers/pdfs/redp5684.pdf#page=147)。每 U 为 44.45 mm，三孔中心距依次为 15.875、15.875、12.7 mm。孔位用凹色标记表示。通用 42U 机柜中的服务器数量与部分电源、网络走线仅供对比尺度。
- GB200 采用 [NVIDIA Mission Control 表 4 的 48U 示例](https://docs.nvidia.com/mission-control/docs/rack-bring-up-install/config-for-provisioning/manual-addition-gb200-rack-entries)。自下向上，U6–9、U39–42 为电源架，U11–18、U28–37 是 18 个计算托盘，U19–27 是 9 个交换托盘，U44–45 为机顶管理网络。其他厂商可以采用不同排位。

## 如何更新与检查

在仓库根目录运行以下命令。模型生成依赖 Python 和 NumPy。压缩、前端与图版渲染使用仓库的 pnpm 依赖。浏览器测试和图版渲染需要本机安装 Playwright Chromium。

```sh
python tools/hardware-glb/build_all.py
pnpm glb:compress
pnpm exec vitest run scripts/hardware-layout.test.ts scripts/experiences.test.ts
node tools/hardware-glb/render_plates.mjs --preview
```

- `tools/hardware-glb/` 下的 `atlas.py`、`nvidia.py` 与 `rack.py` 定义机型和机柜。`assembly.py` 和 `parts_lib.py` 定义通用部件。1 个单位按 100 mm 绘制，Y 轴向上，Z 轴正向朝机箱正面。优先校准外形尺寸、数量与归属，局部比例为可读性调整。
- 局部验证可用 `python tools/hardware-glb/build_all.py --out-dir .tmp/hw-models atlas-800i-a3` 和 `pnpm glb:compress --dir=.tmp/hw-models`。生成器先检查所选模型，再替换目录内的同名文件。
- `experiences/hardware/assembly-layout.js` 读取 GLB 层级、局部旋转、机柜安装位置与接口坐标。`model-catalog.js` 合并当前机型和部署容量，为侧栏、晶粒标注和数据流提供同一口径。更换设备或卡型后需检查返回时是否残留上一方案的标注。
- 更新 Wiki 的两张剖视图时，先看 `.tmp/hardware-plates/` 预览，再运行 `node tools/hardware-glb/render_plates.mjs`，一起校对配套 SVG 的引线落点和 YAML 说明。执行 `pnpm wiki:svg-geometry hardware-plate-cutaway-specimen hardware-plate-slot-die-cutaway`。在浏览器打开 `/#/wiki/hardware-devices` 和 `/#/wiki/tensor-parallel#scene-parallel-mechanism-5`，确认图版、链接、拆出的 A2 模组和播放。
- 在硬件页检查两种机柜、正反面、收拢与展开、分层选择和三段数据流。在工作台检查 A2 32 GB、A3 16 个设备、Duo 双芯、950DT 与 950PR 分型及容量口径、多节点及 P/D 分池。回归命令为 `pnpm exec playwright test tests/hardware-loading.spec.ts tests/hardware-continuity.spec.ts tests/tools-and-3d-handoff.spec.ts`。

### 复核时的判定方法

1. 分别量机身与含把手、挂耳的外包络。Duo 和 H100 NVL 按图纸核对板卡本体，另计安装挡板。用图片推定的方向和厂商给出的尺寸分开记录。
2. 从实际发布的 Draco GLB 读取位姿、材质与三角面。检查转接板和网卡、液管和散热片、尾板和格栅等非配合件。板边触点与插座、快接和管头等设计接合要单独判断。
3. 逐机检查收拢、中间行程与展开，确认先退卡再分层、标签跟随实物、冷板与上下模组配对、切换机型无残留。分别播放解码、L2 和互联三条流向，核对标签、读取位置与卡型。抽样动画与几何回归不能证明机械公差或所有连续姿态下都无干涉。
4. 超节点按 `superpod-catalog.js` 的柜位生成。`cabinet-bank.js` 提供柜内尺寸和面板，`pod-computer.js` 组装计算节点或刀片，`pod-fabric.js` 组装交换设备。`scripts/hardware-layout.test.ts` 把出柜后的网格放回对应柜位，比较面板的位置、尺寸、材料和模组引用，另测冷板、封装接触和出柜轨迹。`tests/hardware-loading.spec.ts` 用末柜、非首设备和末号模组跑往返，检查切换产品、CPU / NPU 刀片与独立机型时的编号和规格。
5. 在浏览器逐一打开三款超节点的第 4 个互联柜。800I A3 柜内第 14 台起于 40U，900 A3 第 14 台起于 43U，950 第 4 台起于 26OU。核对抽出前后同一台的正反面和槽位，展开时辨认双芯、主控、散热、供电与端口板，返回后核对柜号与设备号。内部线束合并展示，不能用可见线数推算物理通道数。
6. 从昇腾 950 单柜和 Atlas 950 整排进入相同逻辑节点，比较刀片与冷板。再以 `950pr-128g` 打开部署，核对 8 个内存模块、128 GB 和 1.6 TB/s，以及板柜示意说明。切回 Atlas 950 后核对 4 个内存模块、96 GB 和 4 TB/s。
