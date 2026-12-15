# 硬件 3D 的建模依据与复核方法

**复核日期 2026-12-15。** 硬件页、推理工作台和 Wiki 共用一组程序化教学模型。用 Python 构造零件、层级和安装位置，导出 GLB，在浏览器里用 Three.js 组装、拆解、标注和播放。公开的整机手册用于校对正反面、部件数量、相对位置与归属。芯片白皮书和产品规格只用于核对它们明确描述的层级。未使用厂商 CAD、实机扫描或逐件测量。

## 怎样读这套图

1. **看装配关系**时，先选机型，进入整机层并切换正反面。内部层可将展开距离调到 0。单独选中风扇、电源或网络接口等部件时，镜头会先对准它朝向机箱外的一面，点「部件内侧」可翻面。默认展开和单独查看部件会移开遮挡物，平移、旋转或抬起部件。这些动作只帮助观察。
2. **看部署方案**时，A3 两个 NPU 抽屉会分组展开，300I Duo 的四张板卡会平铺。Rank 柱和通信曲线表示软件映射。卡号、逻辑设备号、进程内编号和 Rank 需要分别核对。回到单个抽屉或转接框可看装配姿态。
3. **看封装与流向**时，图中小块表示功能区域。未公开的显存堆叠数、封装走线、触点针脚定义、冷板水路、机内线束和散热器细节均作简化。动画仅解释数据搬运步骤。安装、布线、检修、选型和 NUMA 绑核应核对具体机型的文档、配置与现场拓扑。

## 整机和板卡

| 模型 | 校准了什么 | 依据与适用范围 |
| --- | --- | --- |
| Atlas 800T A2 | 4U。前面板上排左右各 5 个竖向盘位，中央 3 个风扇，下排 5 个风扇。背面右上 4 个电源，下方 4 张双口接口卡。上层 4 CPU 主板，下层 8 个 NPU 模组。 | [产品规格](https://e.huawei.com/cn/products/computing/ascend/atlas-800t-a2)、[图库](https://info.support.huawei.com/computing/tools/gallery/enterprise/ascend-computing/detail?currentProduct=149&lang=zh)和[用户指南 20 版，2025-11-17](https://serverflow.ru/upload/iblock/3bf/q2u89s80gevj3m17qvilz9qxunjf4x9e/%D0%A0%D1%83%D0%BA%D0%BE%D0%B2%D0%BE%D0%B4%D1%81%D1%82%D0%B2%D0%BE%20%D0%BF%D0%BE%D0%BB%D1%8C%D0%B7%D0%BE%D0%B2%D0%B0%D1%82%D0%B5%D0%BB%D1%8F%20Huawei%20Atlas%20800T%20A2.pdf#page=12)图 2-1、2-3、2-4、2-6、2-9 至 2-12。本例采用 4 SATA + 6 NVMe，管理口左侧未选装灵活 IO 卡。按[表 2-9](https://serverflow.ru/upload/iblock/3bf/q2u89s80gevj3m17qvilz9qxunjf4x9e/%D0%A0%D1%83%D0%BA%D0%BE%D0%B2%D0%BE%D0%B4%D1%81%D1%82%D0%B2%D0%BE%20%D0%BF%D0%BE%D0%BB%D1%8C%D0%B7%D0%BE%D0%B2%D0%B0%D1%82%D0%B5%D0%BB%D1%8F%20Huawei%20Atlas%20800T%20A2.pdf#page=26)，后部两组共六片挡板。每组内侧有两个插槽和三个 Slimline 连接器，当前配置仅有 Slot 1 和 Slot 2 可安装 PCIe 标卡。默认按 64 GB 展示。32 GB 来自所选部署方案，图上的 HBM 色块不能推断物理堆叠数。 |
| Atlas 800I A3 | 10U。正面 4 列共 64 个 400GE 接口，含 56 个灵衢和 8 个 RoCE。后部上方 6 个双输入电源，下方为 A2、K、A1 三个抽屉，每屉 5 个风扇。两个 NPU 抽屉各含 4 个模组和一套液冷辅助风冷系统，每对上下相对的模组共用一块冷板。 | [产品规格](https://e.huawei.com/cn/products/computing/ascend/atlas-800i-a3)和[超节点用户指南 09 版，2025-12-01](https://serverflow.ru/upload/iblock/367/c91r0w4fbqsri6ux0q5y09ylypwymssp/%D0%A0%D1%83%D0%BA%D0%BE%D0%B2%D0%BE%D0%B4%D1%81%D1%82%D0%B2%D0%BE%20%D0%BF%D0%BE%D0%BB%D1%8C%D0%B7%D0%BE%D0%B2%D0%B0%D1%82%D0%B5%D0%BB%D1%8F%20Huawei%20Atlas%20800I%20A3.pdf#page=19)第 2 章、第 3 章表 3-1。3.2 TB/s 是单模组的带宽上限。内存槽差异及编号见下文。 |
| Atlas 800（型号 3000）与 300I Duo | 2U 示例采用 12 个 3.5 英寸 SAS/SATA 盘位。4 张全高单槽 PCIe 板卡各有 2 个逻辑设备。单卡内存有 48 GB 和 96 GB 两档。 | [机箱选件](https://e.huawei.com/cn/products/computing/ascend/atlas-800-inference-3000)、[四卡应用示例第 5 页](https://e.huawei.com/marketingcloud/pep/asset/20000001/Material/0cb99145a0f84407801477c679b4c9fd/M2T1A669N1051790161447014539/_%E7%AE%97%E5%8A%9B%E5%B9%B3%E5%8F%B0%20GTM%20930_%E8%AE%AE%E9%A2%982%20%20%E6%98%87%E8%85%BE%E6%8E%A8%E7%90%86%E8%A7%A3%E5%86%B3%E6%96%B9%E6%A1%88%E4%B8%8A%E5%B8%82_%E7%8E%8B%E5%BA%86%E6%96%87__%E5%B7%B2%E8%84%B1%E6%95%8Fv2_.pdf#page=5)及[板卡规格](https://e.huawei.com/cn/products/computing/ascend/atlas-300i-duo)。盘托的三排四列、左右两组转接板、网卡和板载内存布局均为示意。两个资料中的选项不构成可直接订购的完整配置清单。 |
| 昇腾 950DT | 依据芯片资料绘制 2 颗计算晶粒、2 颗通信晶粒和 4 个高速内存模块。18 个可复用接口属于单芯片。 | [《昇腾 950 NPU 架构白皮书》图 3-1、表 3-1](https://public-download.obs.cn-east-2.myhuaweicloud.com/ascend/%E6%98%87%E8%85%BE950%20NPU%E6%9E%B6%E6%9E%84%E7%99%BD%E7%9A%AE%E4%B9%A6.pdf)。八设备 4U 机箱、载板和散热均为教学载体。机箱不标注 18 个物理光口。旧方案中的 128 GiB 是预算值，白皮书给出的容量档位为 144 GB 和 96 GB。 |
| DGX H100 | 8U，前部 4 列 × 3 排风扇。8 个 SXM GPU、4 颗 NVSwitch，计算网络的 4 个双路 OSFP 联接 8 个单口 ConnectX-7。 | [DGX H100/H200 用户指南](https://docs.nvidia.com/dgx/dgxh100-user-guide/introduction-to-dgxh100.html)的 H100 配置、正反面与托盘图。以拆下装饰面罩后的视角展示，存储及管理网络另计。和 B200 一样，从背面看右侧转接架上层的一对 M.2 启动盘与前置 U.2 数据盘分开。 |
| DGX B200 | 10U，前部 5 列 × 4 排风扇。8 个 GPU、2 颗 NVSwitch，计算网络仍为 4 个双路 OSFP。另有 2 个 BlueField-3。 | [DGX B200 用户指南](https://docs.nvidia.com/dgx/dgxb200-user-guide/introduction-to-dgxb200.html)的前后面板和两种托盘图，以及 [Blackwell 架构](https://www.nvidia.com/en-us/data-center/technologies/blackwell-architecture/)。GPU 封装中间的片间互联与机内 GPU 之间的 NVLink 分开标注。 |
| DGX GB200 NVL72 | 每个 1U 托盘有两组 Grace Blackwell，共 2 CPU、4 GPU。4 个 E1.S 数据盘、1 个内部 M.2 启动盘，4 路 400G 计算网络和 2 个 BlueField-3。后部有直流接口与液冷快接。 | [DGX GB200 硬件指南](https://docs.nvidia.com/dgx/dgxgb200-user-guide/hardware.html)及[参考架构](https://docs.nvidia.com/dgx-superpod/reference-architecture-scalable-infrastructure-gb200/latest/dgx-superpod-components.html)。本例只对应 DGX 方案。托盘深度、板上元件位置、支路与接头形状作了简化。 |
| H100 NVL PCIe | 双槽卡两两相邻，每对使用 3 只独立的 NVLink 桥，每只跨 2 槽。板边金手指、桥接面、卡尾辅助供电座分别建模。 | [产品资料 PB-11773-001，表 1、图 3–8](https://www.nvidia.com/content/dam/en-zz/Solutions/Data-Center/h100/PB-11773-001_v01.pdf#page=13)。两对板卡放在示意 4U 机箱中，机箱和转接布局不对应指定整机。PCIe ×16 的 164 个触点参照[连接器规格](https://www.te.com/en/product-3-1761465-4.html)。 |

华为两本用户指南的 PDF 链接指向公开镜像，页码按 PDF 文件计算。厂商更新资料后需核对文档版本。

### A3 抽屉与设备号

依据[图 2-16 与表 2-3](https://serverflow.ru/upload/iblock/367/c91r0w4fbqsri6ux0q5y09ylypwymssp/%D0%A0%D1%83%D0%BA%D0%BE%D0%B2%D0%BE%D0%B4%D1%81%D1%82%D0%B2%D0%BE%20%D0%BF%D0%BE%D0%BB%D1%8C%D0%B7%D0%BE%D0%B2%D0%B0%D1%82%D0%B5%D0%BB%D1%8F%20Huawei%20Atlas%20800I%20A3.pdf#page=36)，以下采用宿主机默认逻辑编号。表内每格给出 iBMC 模组编号和两个逻辑 ID。观察者站在机箱背面，左侧是 Slot 3、4，右侧是 Slot 1、2。

| 抽屉 | Slot 1 右上 | Slot 2 右下 | Slot 3 左上 | Slot 4 左下 |
| --- | --- | --- | --- | --- |
| 上层 A2 | ACU1 · 0、1 | ACU2 · 2、3 | ACU5 · 8、9 | ACU6 · 10、11 |
| 下层 A1 | ACU3 · 4、5 | ACU4 · 6、7 | ACU7 · 12、13 | ACU8 · 14、15 |

A2 在此处是抽屉编号。中间 K 抽屉内有两块 CPU 基础板。[指南表 3-1](https://serverflow.ru/upload/iblock/367/c91r0w4fbqsri6ux0q5y09ylypwymssp/%D0%A0%D1%83%D0%BA%D0%BE%D0%B2%D0%BE%D0%B4%D1%81%D1%82%D0%B2%D0%BE%20%D0%BF%D0%BE%D0%BB%D1%8C%D0%B7%D0%BE%D0%B2%D0%B0%D1%82%D0%B5%D0%BB%D1%8F%20Huawei%20Atlas%20800I%20A3.pdf#page=68)列出全机 64 槽，每板 32 槽。[公开产品页](https://e.huawei.com/cn/products/computing/ascend/atlas-800i-a3)列出 32 槽。模型按有结构图的指南绘制 64 槽，每板示意装入 16 根内存。**插槽数与已装内存条数分开计算。** 不能据此断定其他批次或实际交付配置的槽数。

## 机柜

- 四根立柱采用[机架孔距规范](https://www.ibm.com/docs/en/systems-hardware/zsystems/3932-AGZ?topic=irssiirtanpf-system-installation-rack-specifications-racks-not-purchased-from)。每 U 为 44.45 mm，三孔中心距依次为 15.875、15.875、12.7 mm。孔位用凹色标记表示。通用 42U 机柜中的服务器数量与部分电源、网络走线仅供对比尺度。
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
- 在硬件页检查两种机柜、正反面、收拢与展开、分层选择和三段数据流。在工作台检查 A2 32 GB、A3 16 个设备、Duo 双芯、950DT 容量口径、多节点及 P/D 分池。回归命令为 `pnpm exec playwright test tests/hardware-loading.spec.ts tests/tools-and-3d-handoff.spec.ts tests/troubleshoot-3d.spec.ts`。
