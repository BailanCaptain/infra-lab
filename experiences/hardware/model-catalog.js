// Geometry, port anchors, inventory and primary reference live in the GLB.
// The rack population (slots) is an example. Keep the active budget local
// to the diagram, so switching cards or PD pools never edits the catalog.
// Points on the plated edges in parts_lib.py. The same coordinates
// anchor the callouts and the interconnect animation.
export const PCIE_CONTACT = [-.577, .048, -.457];
export const NVL_CONTACTS = [-.96, -.40, .16].map(z => [.4515, .048, z]);

export const MODELS = {
  "atlas-800t-a2": {
    vendor: "ascend",
    short: "Atlas 800T A2",
    whitepaper: "https://e.huawei.com/cn/documents/products/computing/b0b253c4d5da4e05ba80a39e3dc65fd2",
    name: "华为 Atlas 800T A2",
    tag: "4U · 8 个 NPU 模组",
    badge: "4U 训练 / 大模型推理",
    slots: 8,
    chip: "NPU",
    moduleNav: "NPU 模组",
    accelSummary: "8 个昇腾 NPU 模组",
    accelNodeLabel: "昇腾 NPU 模组 ×8",
    interconnectShort: "HCCS 全互联 · 单芯片最高 392 GB/s",
    netShort: "后置参数面接口",
    netSub: "4 张双口卡 · 8 × 200GE",
    psuSub: "每个电源 2.6 kW",
    serverDesc:
      "正面上排中央有 3 个风扇，两侧各有 5 个竖置盘位。下排还有 5 个风扇。转到背面，右上方是 4 个电源，下方是 4 张双口接口卡。",
    insideDesc:
      "上层主板装有 4 颗鲲鹏 920，下层载板装有 8 个 NPU 模组。前框容纳风扇和硬盘，后部连接扩展卡与电源。",
    dieTitle: "昇腾 910B 系列模组封装示意",
    describe(plan) {
      const small = plan?.cardId === "a2-32g";
      const memory = small ? "32 GB" : "64 GB";
      return {
        memory,
        dieShort: `计算晶粒与 HBM 区域 · ${memory}`,
        serverFacts: [
          ["加速模组", "8 × NPU"],
          ["单卡显存", `${memory} HBM${small ? "（方案）" : ""}`],
          ["单芯片互联", "最高 392 GB/s HCCS"],
          ["主机处理器", "4 × 鲲鹏 920"],
          ["前置盘位", "4 SATA + 6 NVMe"],
          ["参数面网络", "8 × 200GE RoCE"],
        ],
        dieDesc: `中央是计算晶粒，内部 AI Core 分为矩阵通路（L1 → L0A/L0B → Cube → L0C → FixPipe）与向量通路（UB → Vector → UB）；两侧示意存放权重和 KV 的 HBM 区域，单模组按 ${memory} 展示。色块数量不能用来推算 HBM 堆叠数。`,
        dieCallouts: [
          {
            title: "昇腾计算晶粒",
            sub: "AI Core：Cube 矩阵通路 (L0A/B→L0C) 与 Vector 向量通路 (UB) + L2",
            pos: [0, 0.13, -0.02],
            side: [-1, -1],
          },
          {
            title: "HBM 高带宽显存区",
            sub: `单模组 ${memory} · 权重与 KV`,
            pos: [0.155, 0.124, -0.102],
            side: [1, -1],
          },
          { title: "供电与滤波", sub: "电感与电容的布局示意", pos: [-0.36, 0.1, 0.12], side: [-1, 1] },
          { title: "板间连接区", sub: "连接载板 · 机内 HCCS 全互联", pos: [0.255, 0.13, 0.62], side: [1, 1] },
        ],
        boundary:
          "整机参照 800T A2 技术白皮书第 16 版和用户指南第 20 版。载板方向按网卡端和丝印推定，物理编号从 1 开始。" +
          (small ? "32 GB 来自当前部署方案，指南表 3-1 列出的是另一档容量。" : "") +
          "模组走线、芯片分区和显存布局为教学示意。",
      };
    },
    wiki: [
      ["hardware-devices", "NPU、板卡与机柜"],
      ["memory-hierarchy-and-data-movement", "五级存储与数据搬运"],
      ["cluster-infrastructure-and-storage", "机柜、网络与共享存储"],
      ["ai-core", "AI Core 计算与搬运"],
    ],
  },
  "atlas-800i-a3": {
    vendor: "ascend",
    short: "Atlas 800I A3",
    whitepaper: "https://e.huawei.com/cn/documents/products/computing/5f99170196404c5f90a7d0638c613652",
    name: "华为 Atlas 800I A3",
    tag: "10U · 三抽屉 · LAAC",
    badge: "10U 超节点推理服务器",
    slots: 3,
    chip: "NPU",
    moduleNav: "NPU 模组",
    accelSummary: "两个 NPU 抽屉，各 4 个模组",
    accelNodeLabel: "A3 模组 ×8 · 16 个逻辑设备",
    interconnectShort: "模组间灵衢（UB）互联 · 双向 784 GB/s",
    netShort: "前置 64 个 400G 光口",
    netSub: "56 灵衢（UB）+ 8 RoCE",
    psuSub: "每个电源有两个输入口",
    coolingLabel: "抽屉内的 LAAC",
    dieShort: "双设备与显存分区 · 每模组 128 GB",
    serverDesc:
      "正面左侧四列共 64 个光口，第四列上半部是 8 个 RoCE 口。右侧是 IO 框和 10 个盘位。背面顶端为 6 个双输入电源，下方三排风扇分别属于三个抽屉。",
    insideDesc:
      "从上到下是 A2、K、A1 抽屉。上下两屉各有 4 个 NPU 模组，每对共用一块冷板。中间 K 抽屉叠放两块 CPU 基础板，每板有 32 个内存槽，图中各装 16 根。",
    serverFacts: [
      ["加速模组", "8 × 128 GB"],
      ["单模组带宽", "最高 3.2 TB/s"],
      ["逻辑设备", "每模组 2 个"],
      ["前置光口", "64 × 400 Gb/s"],
      ["后置风扇", "3 × 5 个"],
      ["抽屉散热", "液冷辅助风冷"],
    ],
    dieTitle: "Atlas A3 双设备模组封装示意",
    dieDesc:
      "每个模组对应两个逻辑设备，本例各按 64 GB 计，两侧显存合计 128 GB（带宽上限 2 × 1600 GB/s）。每颗设备内 AI Core 分别经 L1→L0A/L0B→Cube→L0C→FixPipe 矩阵通路与 UB→Vector→UB 向量通路执行；返回抽屉可查看共用冷板。",
    dieCallouts: [
      {
        title: "双计算区示意",
        sub: "双逻辑设备 · AI Core (Cube L0A/B/C + Vector UB) 与 L2",
        pos: [0, 0.13, -0.125],
        side: [-1, -1],
      },
      {
        title: "高带宽显存区",
        sub: "单模组 128 GB · 最高 3.2 TB/s",
        pos: [0.168, 0.124, -0.173],
        side: [1, -1],
      },
      { title: "板上供电与滤波", sub: "示意供电器件与电容分布", pos: [-0.36, 0.1, 0.14], side: [-1, 1] },
      { title: "板间连接器", sub: "分列在背面两侧，接入前部总线板", pos: [0.48, 0.003, 0.288], side: [1, 1] },
    ],
    boundary:
      "按 800I A3 超节点技术白皮书第 07 版表 7-1 和用户指南第 09 版建模。两板共 64 槽，本例装 32 根。管路、走线和封装分区为示意。",
    wiki: [
      ["hardware-devices", "超节点与 MemFabric"],
      ["memory-hierarchy-and-data-movement", "五级存储与数据搬运"],
      ["cluster-infrastructure-and-storage", "机柜、网络与共享存储"],
      ["ai-qos", "A3 灵衢网络与 AI QoS"],
    ],
  },
  "atlas-800-3000": {
    vendor: "ascend",
    short: "Atlas 800 (3000)",
    whitepaper: "https://e.huawei.com/cn/documents/products/computing/df6c7e7a3cf4417dae9d750300d1b20a",
    name: "华为 Atlas 800 (型号 3000)",
    tag: "2U · 4 张 300I Duo",
    badge: "2U 中心推理 · PCIe 选配示例",
    slots: 12,
    chip: "NPU",
    moduleNav: "PCIe 标卡",
    accelSummary: "4 张双芯卡，8 个逻辑设备",
    accelNodeLabel: "Atlas 300I Duo ×4",
    interconnectShort: "每卡采用 PCIe 4.0 ×16 接口",
    netShort: "主机网络与管理",
    netSub: "灵活 IO 电口与光口选配",
    psuSub: "双热插拔电源",
    serverDesc:
      "本例选用 12 个 3.5 英寸 SAS/SATA 盘位，横置为三排。背面示意两组 PCIe 转接槽和双电源。实际盘位、网卡及插槽组合随选件变化。",
    insideDesc:
      "前部盘笼后方是 4 个风扇和双路主板。后部的两个转接框各示意两张单槽 300I Duo 卡，每张卡上有两颗推理芯片。",
    dieTitle: "Atlas 300I Duo 单卡双芯结构示意",
    cardUrl: "https://e.huawei.com/cn/material/server/85fa6a5485964ea7881b479874e7f779",
    describe(plan) {
      const memory = plan ? "48 GB" : "48 / 96 GB";
      return {
        memory,
        dieShort: `双芯与板载 LPDDR4X · ${memory}`,
        serverFacts: [
          ["物理加速卡", "4 × 300I Duo"],
          ["逻辑设备", "8 × NPU"],
          ["单卡内存", memory],
          ["卡侧接口", "PCIe 4.0 ×16"],
          ["主机处理器", "2 × 鲲鹏 920"],
          ["单卡功耗", "150 W"],
        ],
        dieDesc:
          "同一张单槽 PCIe 卡上有两颗推理芯片。周围小块示意板载 LPDDR4X，整卡总带宽为 408 GB/s。" +
          (plan ? "当前方案将一张 48 GB 的卡按两个独立设备预算。" : "整卡有 48 GB 与 96 GB 两种配置。"),
        dieCallouts: [
          {
            title: "PCIe 4.0 ×16 金手指",
            sub: "连接服务器的 PCIe 转接板",
            pos: PCIE_CONTACT,
            side: [-1, -1],
          },
          {
            title: "推理芯片 0",
            sub: "AI Core（Cube L0A/B/C + Vector UB）与编解码单元",
            pos: [0.06, 0.09, -0.48],
            side: [1, -1],
          },
          { title: "推理芯片 1", sub: "同卡的第二个逻辑设备", pos: [0.06, 0.09, 0.36], side: [-1, 1] },
          { title: "板载 LPDDR4X", sub: `整卡 ${memory} · 408 GB/s`, pos: [0.3, 0.071, 0.45], side: [1, 1] },
        ],
        boundary:
          "机箱与槽位见 Atlas 800（型号 3000）白皮书第 17 版图 5-10、5-24。按特定转接卡示例使用 Slot 1、2、4、5。卡内布局为示意。",
      };
    },
    wiki: [
      ["hardware-devices", "物理板卡 vs 可见 Device"],
      ["memory-hierarchy-and-data-movement", "五级存储与数据搬运"],
      ["device-memory", "主机内存与显存"],
      ["ai-core", "AI Core 与计算搬运"],
    ],
  },
  "ascend-950dt": ascend950("950DT"),
  "ascend-950pr": ascend950("950PR"),
  "dgx-h100": {
    vendor: "nvidia",
    short: "DGX H100",
    chipUrl: "https://developer.nvidia.com/blog/nvidia-hopper-architecture-in-depth/",
    name: "NVIDIA DGX H100",
    tag: "8U · 8 × H100 SXM5",
    badge: "8U 风冷 · Hopper",
    slots: 4,
    chip: "GPU",
    moduleNav: "GPU 模组",
    accelSummary: "8 个 H100 模组与 4 颗 NVSwitch",
    accelNodeLabel: "H100 SXM5 模组 ×8",
    interconnectShort: "经 4 颗 NVSwitch 互联 · 单卡 900 GB/s",
    netShort: "4 个双路 OSFP",
    netSub: "8 张单口 ConnectX-7",
    psuSub: "每个电源 3.3 kW",
    serverDesc:
      "正面有三排风扇，每排 4 个。底部控制台左右各有 4 个 U.2 盘位。背面中央的 4 个双路 OSFP 连接 8 张计算网卡，两侧另有存储和管理网络。",
    insideDesc:
      "上层 GPU 托盘有两排 H100 和后方 4 颗 NVSwitch。下层主板托盘包含双路 Xeon、两组计算网卡及两张双口存储网卡。6 个电源位于底部。",
    serverFacts: [
      ["加速模组", "8 × H100 SXM5"],
      ["单卡显存", "80 GB HBM3"],
      ["机内交换", "4 × NVSwitch"],
      ["计算网络", "4 个双路 OSFP"],
      ["逻辑通道", "8 × 400G"],
      ["前置风扇", "3 排 × 4 个"],
    ],
    dieTitle: "NVIDIA H100 SXM5 封装示意",
    dieShort: "GH100 计算晶粒与 80 GB HBM3",
    dieDesc:
      "中央为 GH100 计算晶粒。80 GB HBM3 来自 5 个有效堆栈，图中按两侧合并显示。单卡经 NVLink 接入托盘上的交换芯片。",
    dieCallouts: [
      { title: "GH100 计算晶粒", sub: "Hopper SM、Tensor Core 与 L2", pos: [0, 0.13, -0.02], side: [-1, -1] },
      { title: "HBM3 显存区", sub: "80 GB · 5 个有效堆栈合并示意", pos: [0.165, 0.124, -0.02], side: [1, -1] },
      { title: "供电与滤波", sub: "示意模组上的供电器件", pos: [-0.36, 0.1, 0.15], side: [-1, 1] },
      { title: "SXM5 连接区", sub: "通过载板接入 4 颗 NVSwitch", pos: [0.255, 0.13, 0.795], side: [1, 1] },
    ],
    boundary:
      "面板、主板与 GPU 托盘参照《DGX H100/H200 用户指南》的 H100 配置。散热器、片上网格和显存区域为教学示意。",
    wiki: [
      ["hardware-devices", "设备层级与互联对照"],
      ["memory-hierarchy-and-data-movement", "五级存储与数据搬运"],
      ["cluster-infrastructure-and-storage", "机柜、网络与共享存储"],
    ],
  },
  "dgx-b200": {
    vendor: "nvidia",
    short: "DGX B200",
    name: "NVIDIA DGX B200",
    tag: "10U · 8 × B200 SXM",
    badge: "10U 风冷 · Blackwell",
    slots: 3,
    chip: "GPU",
    moduleNav: "GPU 模组",
    accelSummary: "8 个 B200 模组与 2 颗 NVSwitch",
    accelNodeLabel: "B200 SXM 模组 ×8",
    interconnectShort: "两颗 NVSwitch · NVLink 5",
    netShort: "4 个双路 OSFP",
    netSub: "8 张单口 ConnectX-7",
    psuSub: "每个电源 3.3 kW",
    serverDesc:
      "正面 20 个风扇分四排，每排 5 个。控制台两侧各有 4 个 U.2 盘位。背面中央有 4 个双路 OSFP 计算接口，另有两张 BlueField-3 负责存储与管理网络。",
    insideDesc:
      "上层 GPU 托盘的两排 B200 之间有两颗 NVSwitch。中间主板托盘容纳双路 Xeon、计算网卡和 BlueField-3。底部并排 6 个电源。",
    serverFacts: [
      ["加速模组", "8 × B200 SXM"],
      ["单卡显存", "180 GB HBM3e"],
      ["交换芯片", "2 × NVSwitch (NVLink 5)"],
      ["计算网络", "4 个双路 OSFP"],
      ["逻辑通道", "8 × 400G"],
      ["前置风扇", "4 排 × 5 个"],
    ],
    dieTitle: "NVIDIA Blackwell B200 封装示意",
    dieShort: "双晶粒 GPU 与 180 GB HBM3e",
    dieDesc:
      "两颗计算晶粒通过带宽达 10 TB/s 的片间互联组成一个逻辑 GPU。两侧示意 HBM3e 的分布，单 GPU 容量 180 GB。托盘上的两颗 NVSwitch 负责 GPU 之间的通信。",
    dieCallouts: [
      {
        title: "两颗计算晶粒",
        sub: "软件看到一个 Blackwell GPU",
        pos: [-0.04, 0.13, -0.128],
        side: [-1, -1],
      },
      {
        title: "封装内的片间互联",
        sub: "两颗计算晶粒之间 · 10 TB/s",
        pos: [0.04, 0.13, -0.02],
        side: [1, -1],
      },
      { title: "HBM3e 显存区", sub: "单 GPU 180 GB · 8 TB/s", pos: [-0.172, 0.124, 0.136], side: [-1, 1] },
      { title: "NVLink 5 连接区", sub: "经载板接入两颗 NVSwitch", pos: [0.255, 0.13, 0.795], side: [1, 1] },
    ],
    boundary:
      "面板与托盘参照《DGX B200 用户指南》。封装按 Blackwell 架构示意，散热器细节和板内布线经过简化。",
    chipUrl: "https://www.nvidia.com/en-us/data-center/technologies/blackwell-architecture/",
    wiki: [
      ["hardware-devices", "设备层级与互联对照"],
      ["memory-hierarchy-and-data-movement", "五级存储与数据搬运"],
      ["cluster-infrastructure-and-storage", "机柜、网络与共享存储"],
      ["tensor-parallel", "张量并行基础"],
    ],
  },
  "gb200-nvl72": {
    vendor: "nvidia",
    short: "GB200 NVL72",
    name: "NVIDIA GB200 NVL72 计算托盘",
    tag: "1U · Grace Blackwell",
    badge: "1U 液冷计算托盘 · 外围风冷",
    slots: 18,
    chip: "GPU",
    moduleNav: "液冷 GPU",
    accelSummary: "2 个 Grace CPU、4 个 Blackwell GPU",
    accelNodeLabel: "液冷 Blackwell GPU ×4",
    interconnectShort: "两组 Grace Blackwell · NVLink-C2C",
    netShort: "前置计算接口",
    netSub: "4 × 400G ConnectX-7",
    psuSub: "后部中央直流盲插接口",
    coolingLabel: "冷板与后部快接",
    rackUrl:
      "https://docs.nvidia.com/mission-control/docs/rack-bring-up-install/config-for-provisioning/manual-addition-gb200-rack-entries",
    rackDesc:
      "按 DGX GB200 的 48U 参考排位，9 个 NVLink 交换托盘位于中部，下方 8 个、上方 10 个计算托盘。8 个电源架分两组，背面有直流母排和液冷歧管。",
    rackFacts: [
      ["参考机柜", "48U · 72 个 GPU"],
      ["计算 / 交换", "18 / 9 个托盘"],
      ["集中供电", "8 个电源架"],
    ],
    serverDesc:
      "前面板中央有 4 个 E1.S 盘位，两侧为 4 个 400G 计算接口和两组 BlueField-3 网络接口。背面有 NVLink 连接器、直流母排接口和液冷快接。",
    insideDesc:
      "托盘后部有两组 Grace Blackwell，每组为一颗 Grace CPU 和两颗 GPU。冷板为 CPU 和 GPU 散热，风扇为网卡和存储散热。独立的 M.2 盘用于启动。",
    serverFacts: [
      ["单托盘配置", "2 CPU + 4 GPU"],
      ["计算网络", "4 × 400G CX-7"],
      ["存储与管理", "2 × BlueField-3"],
      ["本地存储", "4 E1.S + 1 M.2"],
      ["取电方式", "机柜直流母排"],
      ["散热分工", "CPU/GPU 液冷 · 网卡/存储风冷"],
    ],
    dieTitle: "GB200 液冷 Blackwell GPU 封装示意",
    dieShort: "双晶粒 GPU 与 HBM3e",
    dieDesc:
      "这里单独展示一颗 Blackwell GPU。两颗计算晶粒组成一个 GPU。NVLink-C2C 连接同组 Grace CPU，另一组 NVLink 接口通往机柜内的交换托盘。",
    dieCallouts: [
      { title: "两颗计算晶粒", sub: "组成同一个 Blackwell GPU", pos: [-0.04, 0.13, -0.128], side: [-1, -1] },
      {
        title: "封装内的片间互联",
        sub: "两颗计算晶粒之间 · 10 TB/s",
        pos: [0.04, 0.13, -0.02],
        side: [1, 1],
      },
      { title: "HBM3e 显存区", sub: "GPU 冷板下方的显存区域", pos: [-0.172, 0.124, 0.136], side: [-1, 1] },
      {
        title: "模组连接区示意",
        sub: "经托盘后部接入机柜 NVLink 域",
        pos: [0.22, 0.11, -0.62],
        side: [1, -1],
      },
    ],
    boundary:
      "采用 NVIDIA DGX GB200 参考设计。托盘深度、板内器件位置、分支软管及晶粒细节按教学比例绘制，其他厂商的 NVL72 方案可能不同。",
    chipUrl: "https://www.nvidia.com/en-us/data-center/gb200-nvl72/",
    wiki: [
      ["hardware-devices", "超节点与单机边界对照"],
      ["memory-hierarchy-and-data-movement", "五级存储与数据搬运"],
      ["cluster-infrastructure-and-storage", "机柜、网络与共享存储"],
      ["expert-parallel", "大规模专家并行 EP"],
    ],
  },
  "h100-nvl-pcie": {
    vendor: "nvidia",
    short: "H100 NVL PCIe",
    name: "NVIDIA H100 NVL PCIe 推理节点",
    tag: "双槽 PCIe · 每对 3 只桥",
    badge: "H100 NVL 双卡 · 4U 机箱示意",
    slots: 8,
    chip: "GPU",
    moduleNav: "PCIe 推理卡",
    accelSummary: "4 张双槽卡，分成两对",
    accelNodeLabel: "H100 NVL 双槽卡 ×4",
    interconnectShort: "每对 3 只 NVLink 桥 · 每只跨两槽",
    netShort: "示例主机网络",
    netSub: "网卡与位置为示意",
    psuSub: "教学机箱供电示例",
    serverDesc:
      "本例把两对 H100 NVL 安装在通用 4U 机箱后部。背面能看到四张卡的双槽挡板。进入内部可看清卡与卡之间的三只短桥。",
    insideDesc:
      "每对由相邻的两张双槽卡组成，上边缘接入 3 只独立的 NVLink 桥，每只跨两个 PCIe 槽位。本例共两对、6 只桥。",
    serverFacts: [
      ["板卡形态", "双槽 PCIe 5.0 ×16"],
      ["单卡显存", "94 GB HBM3"],
      ["单卡带宽", "3,938 GB/s"],
      ["成对显存", "每对 2×94 GB"],
      ["桥接方式", "3 只桥 · 每只跨两槽"],
      ["板端 / 转接线插头", "16-pin 12V-2x6 / 12VHPWR"],
    ],
    dieTitle: "NVIDIA H100 NVL PCIe 板卡示意",
    dieShort: "GH100 与 94 GB HBM3",
    dieDesc:
      "板卡一侧为 PCIe 金手指，对侧有三组 NVLink 触点，尾部有 16 针辅助供电座。相邻两卡通过三只桥提供 600 GB/s 双向互联。两张卡的 94 GB 显存分别预算。",
    dieCallouts: [
      { title: "GH100 计算晶粒", sub: "Hopper 架构的计算与缓存区域", pos: [0, 0.12, -0.1], side: [-1, 1] },
      { title: "HBM3 显存区", sub: "单卡 94 GB · 每对 2×94 GB", pos: [0.155, 0.112, -0.21], side: [1, -1] },
      {
        title: "三组 NVLink 触点",
        sub: "每只桥跨两槽 · 每对 600 GB/s",
        pos: NVL_CONTACTS[1],
        side: [1, 1],
      },
      {
        title: "PCIe 5.0 ×16 金手指",
        sub: "连接主机 · 尾部另有 16 针供电座",
        pos: PCIE_CONTACT,
        side: [-1, -1],
      },
    ],
    boundary:
      "卡型、供电接口和桥接跨度见 NVIDIA 产品资料 PB-11773-001 表 1 和图 3–8。4U 主机、Riser、网卡选件和封装分区为教学示意。",
    wiki: [
      ["hardware-devices", "PCIe 标卡与模组形态对照"],
      ["memory-hierarchy-and-data-movement", "五级存储与数据搬运"],
      ["cluster-infrastructure-and-storage", "机柜、网络与共享存储"],
      ["pipeline-parallel", "流水线并行与跨对通信"],
    ],
  },
};

// The external deployment format still uses the 950DT carrier key for
// both SKUs. Resolve each pool independently, leaving the wire data intact.
export function viewerDeployment(session) {
  if (!session) return null;
  const resolvePool = (pool) =>
    pool.cardId === "950pr-128g" ? { ...pool, targetModel: "ascend-950pr" } : pool;
  // The wire format also copies the single or prefill pool onto the session.
  if (session.mode === "pd") {
    const prefill = resolvePool(session.prefill);
    return { ...session, targetModel: prefill.targetModel, prefill, decode: resolvePool(session.decode) };
  }
  const pool = resolvePool(session.pool);
  return { ...session, targetModel: pool.targetModel, pool };
}

export const is950Model = key => key === "ascend-950dt" || key === "ascend-950pr";

function ascend950(sku) {
  const pr = sku === "950PR";
  const count = pr ? 8 : 4;
  const bandwidth = pr ? "1.6 TB/s" : "4 TB/s";
  return {
    vendor: "ascend",
    short: pr ? "昇腾 950PR" : "昇腾 950",
    name: `昇腾 ${sku} · NPU 计算刀片`,
    tag: "44OU 液冷计算柜 · 1OU 刀片",
    badge: "1OU · 液冷刀片",
    slots: 8,
    chip: "NPU",
    moduleNav: "NPU 模组",
    accelSummary: `4 组双模组 · 8 颗 ${sku}`,
    accelNodeLabel: `昇腾 ${sku} ×8（示例）`,
    interconnectShort: "单芯片支持 18 个可复用 UB 端口",
    netShort: "正交互联",
    netSub: "4 个 Phoenix 接口",
    psuSub: "柜内母排供电",
    serverDesc: "一块 NPU 刀片占 1 OU，四组双模组各共用一块液冷板。",
    insideDesc: `每颗 ${sku} 含 2 个 AI Die、2 个 IO Die 和 ${count} 个高速内存模块。选择任一模组查看封装。`,
    dieTitle: `昇腾 ${sku} 白皮书 UMA 封装示意`,
    describe(plan) {
      const memory = pr ? "128 GB" : "96 GB";
      const legacy = !pr && plan?.cardGiB === 128;
      return {
        memory,
        dieShort: `2 个计算晶粒、2 个通信晶粒、${count} 个内存模块`,
        serverFacts: [
          ["单芯片封装", "2 AI + 2 IO Die"],
          ["高速内存", pr && plan ? "128 GB / 119.21 GiB" : memory],
          ["内存带宽", bandwidth],
          ["片上 L2", "128 MB"],
          ["芯片 UB 接口", "18 个可复用端口"],
          ["UB 峰值", "双向 2016 GB/s"],
        ],
        dieDesc:
          `中央两颗计算晶粒共享统一地址空间。上下各一颗通信晶粒，两侧共 ${count} 个高速内存模块。` +
          "每个 AI 子系统包含 1 个 Cube 和 2 个 Vector，部分中间结果可从 L0C 直接送入 UB。",
        dieCallouts: [
          { title: "计算晶粒 ×2", sub: "CV 融合 AI Core · 共享 128 MB L2", pos: [0, 0.13, -0.102], side: [-1, -1] },
          { title: "通信晶粒 ×2", sub: "芯片级 UB / UBoE / PCIe 复用", pos: [0, 0.124, -0.225], side: [1, -1] },
          { title: `高速内存模块 ×${count}`, sub: `${memory} · ${bandwidth}`, pos: [-0.168, 0.124, pr ? 0.103 : 0.062], side: [-1, 1] },
          { title: "模组连接区示意", sub: "对外连接取决于系统设计", pos: [0.255, 0.13, 0.62], side: [1, 1] },
        ],
        boundary:
          "封装组成与规格见《昇腾 950 NPU 架构白皮书》图 3-1 前的说明和表 3-1。图中将架构图旋转 90°，机箱和板级布局为示意。" +
          (pr ? "此处选用 128 GB 配置。" : "") +
          (legacy ? "旧方案的 128 GiB 是预算值，芯片规格见上表。" : ""),
      };
    },
    wiki: [
      ["ascend-950-architecture", "昇腾 950 计算与搬运"],
      ["memory-hierarchy-and-data-movement", "五级存储与数据搬运"],
      ["ascend-950-execution-interconnect", "STARS 2.0 与 UB 互联"],
      ["low-precision-formats", "MXFP4 与 HiF8 格式"],
    ],
  };
}

export function describeModel(key, inventory, plan) {
  const spec = MODELS[key];
  const active = plan?.targetModel === key ? plan : null;
  const {
    rackUnits: u,
    cpuCount: cpu,
    dimmCount: dimm,
    dimmSlots = dimm,
    fanCount: fan,
    psuCount: psu,
  } = inventory;
  const rackFacts = spec.rackFacts ?? [
    ["展示机柜", "42U"],
    ["展示整机", `${spec.slots} 台 (${u}U)`],
    ["每机" + spec.chip, `${inventory.acceleratorCount} ${spec.moduleNav}`],
  ];
  return { ...spec, ...spec.describe?.(active), rackFacts, u, cpu, dimm, dimmSlots, fan, psu };
}
