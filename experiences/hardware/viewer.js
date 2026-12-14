import {hardwareDiagram} from './explain.js';
import {boardPose} from './board-camera.js';
import {
 createDeployMacroController,
 describePdConnector,
 deploymentBands,
 evaluateStageOomState,
 getStageBarForPpStage,
} from './deploy-cluster.js';
import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {createConfiguredGLTFLoader} from '../../src/app/three/gltfLoader.ts';

const NS='http://www.w3.org/2000/svg';

const MODELS={
 'atlas-800t-a2':{
  vendor:'ascend',
  file:'atlas-800t-a2',
  short:'Atlas 800T A2',
  tag:'4U · 8×OAM 模组',
  badge:'4U 训练 / 大模型推理',
  name:'华为 Atlas 800T A2',
  chip:'NPU',
  moduleNav:'NPU 模组',
  u:4,height:1.75,slots:8,cpu:4,dimm:32,fan:8,psu:4,drive:10,
  accelSummary:'每台 8 颗昇腾 NPU 模组',
  accelNodeLabel:'昇腾 NPU 模组 ×8',
  interconnectShort:'7 路 HCCS Full Mesh · 峰值 392 GB/s',
  netShort:'RoCE 直出 ×8',
  netSub:'8×200GE QSFP56',
  psuSub:'4×2.6kW (2+2 冗余)',
  dieShort:'SoC 计算晶粒 + 4×HBM (64 GB)',
  hasCooling:false,
  rackFacts:[['机柜规格','42U'],['展示整机','8 台 (4U)'],['每机 NPU','8 模组']],
  serverFacts:[
   ['加速模组','8 × NPU'],['单卡显存','64 GB HBM'],['机内互联','392 GB/s HCCS'],
   ['主机处理器','4 × 鲲鹏 920'],['主机内存槽','32 × DDR4'],['参数面网络','8 × 200GE RoCE']
  ],
  dieTitle:'昇腾 910B 系列模组封装示意',
  dieDesc:'掀开均热板热管散热器与金属顶盖（IHS），可见有机基板上的主计算晶粒（含达芬奇 AI Core 的 Cube 矩阵与 Vector 向量阵列、片上 L2）及两侧 4 颗 HBM 高带宽显存堆栈。',
  dieCallouts:[
   {title:'昇腾计算晶粒 (SoC)',sub:'AIC (Cube) + AIV (Vector) + 片上 L2',pos:[0,.13,-.02],side:[-1,-1]},
   {title:'HBM 高带宽显存 ×4',sub:'整模组 64 GB · 存放权重与 KV 状态',pos:[.16,.12,-.10],side:[1,-1]},
   {title:'多相 VRM 与去耦电容',sub:'两侧 12 相电感与基板高频滤波环',pos:[-.36,.10,.12],side:[-1,1]},
   {title:'高速板间连接器',sub:'供电输入并引出 7 路 HCCS 互联信号',pos:[.20,.11,.62],side:[1,1]}
  ],
  boundary:'主要部件类别、数量与峰值规格依据 Atlas 800T A2 官方白皮书（v16）；板内走线、鳍片片数及封装内晶粒/HBM 排布为教学示意，非工程 CAD。',
  wiki:[['hardware-devices','NPU、板卡与机柜'],['memory-hierarchy-and-data-movement','五级存储与数据搬运'],['cluster-infrastructure-and-storage','机柜、网络与共享存储'],['ai-core','AI Core 计算与搬运']],
  url:'https://e.huawei.com/cn/documents/products/computing/b0b253c4d5da4e05ba80a39e3dc65fd2'
 },
 'atlas-800i-a3':{
  vendor:'ascend',
  file:'atlas-800i-a3',
  short:'Atlas 800I A3',
  tag:'10U · 灵衢 + 液冷辅风',
  badge:'10U 超节点推理服务器',
  name:'华为 Atlas 800I A3',
  chip:'NPU',
  moduleNav:'NPU 模组',
  u:10,height:4.42,slots:3,cpu:4,dimm:32,fan:10,psu:6,drive:8,
  accelSummary:'8 颗双芯模组 · 1 TB 显存',
  accelNodeLabel:'A3 双芯模组 ×8 (1 TB)',
  interconnectShort:'灵衢 (UB) 互联 · 双向 784 GB/s',
  netShort:'64×400GE 光口',
  netSub:'56 灵衢 + 8 RoCE',
  psuSub:'AC/HVDC 16.2 kW 级',
  dieShort:'双计算晶粒 + 8×HBM (128 GB)',
  hasCooling:true,
  coolingLabel:'LAAC 液冷辅风',
  rackFacts:[['机柜规格','42U'],['展示整机','3 台 (10U)'],['超节点扩展','最大 384 卡']],
  serverFacts:[
   ['加速模组','8 × 双芯 NPU'],['片上总显存','8 × 128 GB'],['显存总带宽','3.2 TB/s'],
   ['灵衢互联','784 GB/s 双向'],['背部光口','64 × 400GE'],['散热架构','LAAC 液冷辅风']
  ],
  dieTitle:'Atlas A3 双晶粒 128 GB 封装示意',
  dieDesc:'移开微通道铜质液冷冷板与均热盖，可见对称排布的 2 颗计算晶粒、晶粒间高密互联桥接区，以及两侧共 8 颗高带宽存储堆栈（单模组 128 GB、带宽 3.2 TB/s）。',
  dieCallouts:[
   {title:'双计算晶粒协同封装',sub:'2 颗计算 Die 经高密桥接协同运算',pos:[0,.13,-.12],side:[-1,-1]},
   {title:'8 堆栈高带宽显存',sub:'单模组 128 GB · 3.2 TB/s 带宽',pos:[.17,.12,.08],side:[1,-1]},
   {title:'高密供电与滤波阵列',sub:'支撑双晶粒高热流密度持续输出',pos:[-.37,.10,.14],side:[-1,1]},
   {title:'灵衢 (UB) 高速通道侧',sub:'7 路灵衢 + 1 路 RoCE · 双向 784 GB/s',pos:[.20,.11,.62],side:[1,1]}
  ],
  boundary:'单机 10U 形态、8×128 GB 显存、双向 784 GB/s 灵衢互联、64×400GE QSFP-DD 接口与 LAAC 液冷辅助风冷依据华为 Atlas 800I/800T A3 公开规格；内部管路与晶粒排布为架构示意。',
  wiki:[['hardware-devices','超节点与 MemFabric'],['memory-hierarchy-and-data-movement','五级存储与数据搬运'],['cluster-infrastructure-and-storage','机柜、网络与共享存储'],['ai-qos','A3 灵衢网络与 AI QoS']],
  url:'https://e.huawei.com/cn/products/computing/ascend'
 },
 'atlas-800-3000':{
  vendor:'ascend',
  file:'atlas-800-3000',
  short:'Atlas 800 (3000)',
  tag:'2U · 4×300I Duo 标卡',
  badge:'2U 中心推理 · 双芯 PCIe 标卡',
  name:'华为 Atlas 800 (型号 3000)',
  chip:'NPU',
  moduleNav:'PCIe 标卡',
  u:2,height:.89,slots:12,cpu:2,dimm:32,fan:4,psu:2,drive:12,
  accelSummary:'4 张双芯 PCIe 卡 (8 可见设备)',
  accelNodeLabel:'Atlas 300I Duo 标卡 ×4',
  interconnectShort:'PCIe 4.0 ×16 接入 · 共 8 颗推理芯片',
  netShort:'OCP 网卡 + 管理',
  netSub:'4×25GE + iBMC',
  psuSub:'2×2000W (1+1 冗余)',
  dieShort:'单卡双颗昇腾芯片 + LPDDR4X',
  hasCooling:false,
  rackFacts:[['机柜规格','42U'],['展示整机','12 台 (2U)'],['每机推理卡','4 张 (8 芯片)']],
  serverFacts:[
   ['物理加速卡','4 × 300I Duo'],['软件可见设备','8 × NPU Device'],['单卡内存','48 / 96 GB'],
   ['总线形态','PCIe 4.0 ×16'],['主机处理器','2 × 鲲鹏 920'],['单卡最大功耗','150 W 直通风冷']
  ],
  dieTitle:'Atlas 300I Duo 单卡双芯结构示意',
  dieDesc:'抬起单槽全高全长铝合金导流罩，可见同一张 PCIe 板卡上纵向排列的 2 颗昇腾推理芯片、8 颗 LPDDR4X 显存颗粒（总带宽 408 GB/s）与底部黄铜金手指。一张物理卡在运行时暴露为 2 个独立可见 Device。',
  dieCallouts:[
   {title:'PCIe 4.0 ×16 金手指',sub:'插入 2U Riser 转接槽 · 无需外接供电线',pos:[-.46,.04,.22],side:[-1,-1]},
   {title:'昇腾推理芯片 0',sub:'含达芬奇 AI Core 与硬件编解码 DVPP',pos:[.06,.09,-.48],side:[1,-1]},
   {title:'昇腾推理芯片 1',sub:'同卡第二颗芯片 · 对应独立 Device',pos:[.06,.09,.36],side:[-1,1]},
   {title:'LPDDR4X 内存颗粒 ×8',sub:'整卡 48 / 96 GB · 带宽 408 GB/s',pos:[.30,.07,.45],side:[1,1]}
  ],
  boundary:'2U 机箱、2 路鲲鹏 920、32 槽 DDR4 及最多 4 张全高全长单槽 Atlas 300I Duo 双芯卡依据华为官方产品规格；板内 PCIe 桥片与颗粒排布为教学示意。',
  wiki:[['hardware-devices','物理板卡 vs 可见 Device'],['memory-hierarchy-and-data-movement','五级存储与数据搬运'],['device-memory','主机内存与显存'],['ai-core','AI Core 与计算搬运']],
  url:'https://e.huawei.com/cn/products/computing/ascend'
 },
 'ascend-950dt':{
  vendor:'ascend',
  file:'ascend-950dt',
  short:'昇腾 950DT',
  tag:'4U · UMA 四晶粒架构',
  badge:'下一代架构探索 · 白皮书规格',
  name:'昇腾 950DT 架构节点',
  chip:'NPU',
  moduleNav:'950 模组',
  u:4,height:1.75,slots:8,cpu:4,dimm:32,fan:8,psu:4,drive:8,
  accelSummary:'8 颗 950DT (UMA 多晶粒封装)',
  accelNodeLabel:'昇腾 950DT 模组 ×8',
  interconnectShort:'72×112G Unified Bus · 双向 2016 GB/s',
  netShort:'18 口 UB / UBoE',
  netSub:'共用 UBoE / PCIe 5.0',
  psuSub:'4 模块冗余供电示意',
  dieShort:'2×AI Die + 2×IO Die + 4×HBM',
  hasCooling:true,
  coolingLabel:'混冷分液歧管',
  rackFacts:[['展示机柜','42U'],['架构节点','8 台示意'],['每节点芯片','8 × 950DT']],
  serverFacts:[
   ['封装晶粒','2 AI + 2 IO Die'],['高速内存','144 / 96 GB (4栈)'],['内存带宽','4 TB/s (UMA)'],
   ['Cube / Vector','最高 36C / 72V'],['片上 L2 缓存','128 MB'],['UB 互联峰值','2016 GB/s 双向']
  ],
  dieTitle:'昇腾 950DT 白皮书 UMA 封装示意',
  dieDesc:'依据《昇腾 950 NPU 架构白皮书》构建：中央 2 颗计算晶粒（AI Die，含 Cube/Vector 直通融合、128 MB L2、五维 NDDMA 与 SIMD/SIMT），南北两侧 2 颗通信晶粒（IO Die，提供 18 口 Unified Bus / UBoE / PCIe 5.0），左右共 4 颗高速内存模块。',
  dieCallouts:[
   {title:'双计算晶粒 (2×AI Die)',sub:'Cube/Vector 直通 · 128MB L2 · NDDMA',pos:[0,.13,-.08],side:[-1,-1]},
   {title:'双通信晶粒 (2×IO Die)',sub:'72×112G HiLink UB / UBoE / PCIe 5.0',pos:[0,.12,-.21],side:[1,-1]},
   {title:'4×高速内存模块 (UMA)',sub:'144 / 96 GB 容量 · 4 TB/s 内存带宽',pos:[-.17,.12,.08],side:[-1,1]},
   {title:'多相供电与基板互连',sub:'支撑 MXFP4 / HiF8 / FP8 低精度矩阵算力',pos:[.20,.11,.62],side:[1,1]}
  ],
  boundary:'芯片晶粒构成（2 AI Die + 2 IO Die + 4 内存模块）、Cube/Vector 档位、4 TB/s 带宽及 18 端口 Unified Bus 严格源自《昇腾 950 NPU 架构白皮书》；整机机箱与混冷管路为教学承载示意，非特定商用服务器外观。',
  wiki:[['ascend-950-architecture','昇腾 950 计算与搬运'],['memory-hierarchy-and-data-movement','五级存储与数据搬运'],['ascend-950-execution-interconnect','STARS 2.0 与 UB 互联'],['low-precision-formats','MXFP4 与 HiF8 格式']],
  url:'https://public-download.obs.cn-east-2.myhuaweicloud.com/ascend/%E6%98%87%E8%85%BE950%20NPU%E6%9E%B6%E6%9E%84%E7%99%BD%E7%9A%AE%E4%B9%A6.pdf'
 },
 'dgx-h100':{
  vendor:'nvidia',
  file:'dgx-h100',
  short:'DGX H100',
  tag:'8U · 8×SXM5 + NVSwitch',
  badge:'8U 训练 / 推理对照基准',
  name:'NVIDIA DGX H100',
  chip:'GPU',
  moduleNav:'GPU 模组',
  u:8,height:3.56,slots:4,cpu:2,dimm:32,fan:12,psu:6,drive:8,
  accelSummary:'每台 8 颗 H100 SXM5 + 4 NVSwitch',
  accelNodeLabel:'H100 SXM5 模组 ×8',
  interconnectShort:'4 颗 NVSwitch 全互连 · 单卡 900 GB/s',
  netShort:'Cedar-7 OSFP',
  netSub:'8×400G InfiniBand',
  psuSub:'6×3.3kW 钛金电源',
  dieShort:'GH100 晶粒 + 6×HBM3 (80 GB)',
  hasCooling:false,
  rackFacts:[['机柜规格','42U'],['展示整机','4 台 (8U)'],['每机 GPU','8 模组']],
  serverFacts:[
   ['加速模组','8 × H100 SXM5'],['单卡显存','80 GB HBM3'],['机内交换','4 × NVSwitch'],
   ['单卡互联','900 GB/s NVLink'],['主机处理器','2 × Intel Xeon'],['计算网络','8 × 400G OSFP']
  ],
  dieTitle:'NVIDIA H100 SXM5 (GH100) 封装示意',
  dieDesc:'抬起带香槟金顶盖的铜热管均热板散热器与封装盖，可见 CoWoS 硅中介层中央的 GH100 计算晶粒，以及左右两侧共 6 个 HBM3 堆栈位（公开架构为 5 颗启用共 80 GB + 1 颗冗余位）。',
  dieCallouts:[
   {title:'GH100 计算晶粒',sub:'Hopper SM / Tensor Core 与 L2 缓存',pos:[0,.13,-.02],side:[-1,-1]},
   {title:'6×HBM3 堆栈位 (CoWoS)',sub:'80 GB HBM3（5 启用 + 1 冗余堆栈位）',pos:[.17,.12,-.12],side:[1,-1]},
   {title:'多相高流 VRM 供电阵',sub:'支撑 SXM5 模组最高 700 W 功耗预算',pos:[-.36,.10,.15],side:[-1,1]},
   {title:'SXM5 板间高密连接器',sub:'直通基板 4 颗第三代 NVSwitch',pos:[.25,.11,.79],side:[1,1]}
  ],
  boundary:'8U 双仓布局、8×H100 SXM5、4×NVSwitch、54V 供电母排、Cedar-7 网络与 6 电源依据 NVIDIA DGX H100 官方用户指南；内部走线与封装晶粒为风格化教学示意。',
  wiki:[['hardware-devices','设备层级与互联对照'],['memory-hierarchy-and-data-movement','五级存储与数据搬运'],['cluster-infrastructure-and-storage','机柜、网络与共享存储']],
  url:'https://docs.nvidia.com/dgx/dgxh100-user-guide/introduction-to-dgxh100.html'
 },
 'dgx-b200':{
  vendor:'nvidia',
  file:'dgx-b200',
  short:'DGX B200',
  tag:'10U · 8×B200 双光罩',
  badge:'10U 风冷 Blackwell 旗舰',
  name:'NVIDIA DGX B200',
  chip:'GPU',
  moduleNav:'GPU 模组',
  u:10,height:4.42,slots:3,cpu:2,dimm:32,fan:15,psu:6,drive:8,
  accelSummary:'每台 8 颗 B200 SXM + 2 颗 NVLink 5 交换芯片（NVSwitch）',
  accelNodeLabel:'B200 SXM 模组 ×8',
  interconnectShort:'2 × NVSwitch (NVLink 5) · 聚合 14.4 TB/s',
  netShort:'CX-7 + BF-3',
  netSub:'8×400G OSFP + 双 DPU',
  psuSub:'6×3.3kW 钛金电源',
  dieShort:'双光罩晶粒 + NV-HBI + 8×HBM3e',
  hasCooling:false,
  rackFacts:[['机柜规格','42U'],['展示整机','3 台 (10U)'],['每机 GPU','8 × B200']],
  serverFacts:[
   ['加速模组','8 × B200 SXM'],['单卡显存','180 GB HBM3e'],['整机显存','1,440 GB HBM3e'],
   ['机内互联','14.4 TB/s NVLink 5'],['交换芯片','2 × NVSwitch (NVLink 5)'],['主机处理器','2 × Xeon 8570']
  ],
  dieTitle:'NVIDIA Blackwell B200 双光罩 CoWoS-L 封装示意',
  dieDesc:'掀开 1000W 级加高 6 热管散热塔与均热顶盖，可见 CoWoS-L 中介层上并排拼接的 2 颗光罩极限计算晶粒、中央 10 TB/s NV-HBI 高密桥接缝及左右两侧共 8 颗 HBM3e 堆栈（单卡 180 GB、8 TB/s）。',
  dieCallouts:[
   {title:'双光罩计算晶粒 (2×Die)',sub:'共享统一缓存一致性，软件呈单一 GPU',pos:[-.04,.13,-.12],side:[-1,-1]},
   {title:'10 TB/s NV-HBI 片间桥接',sub:'高带宽超低开销跨晶粒直连缝',pos:[.04,.13,-.02],side:[1,-1]},
   {title:'8×HBM3e 显存堆栈',sub:'单模组 180 GB 容量 · 8 TB/s 带宽',pos:[-.17,.12,.14],side:[-1,1]},
   {title:'NVLink 5 板间高速引出',sub:'单卡 1.8 TB/s 直通 2 颗 NVLink 5 交换芯片（NVSwitch）',pos:[.25,.11,.79],side:[1,1]}
  ],
  boundary:'10U 机箱规格、8×B200（1,440 GB HBM3e）、2 颗 NVLink 5 交换芯片（NVSwitch）、8×OSFP 与 6×3.3kW 电源依据 NVIDIA DGX B200 用户指南；散热塔与晶粒网格为教学示意。',
  wiki:[['hardware-devices','设备层级与互联对照'],['memory-hierarchy-and-data-movement','五级存储与数据搬运'],['cluster-infrastructure-and-storage','机柜、网络与共享存储'],['tensor-parallel','张量并行基础']],
  url:'https://docs.nvidia.com/dgx/dgxb200-user-guide/introduction-to-dgxb200.html'
 },
 'gb200-nvl72':{
  vendor:'nvidia',
  file:'gb200-nvl72',
  short:'GB200 NVL72',
  tag:'1U 冷板直冷+辅风 · 2×Grace+4×B200',
  badge:'1U 冷板直冷 + 外围风冷计算托盘',
  name:'NVIDIA GB200 NVL72 计算托盘',
  chip:'GPU',
  moduleNav:'液冷 B200',
  u:1,height:0.52,slots:18,cpu:2,dimm:0,fan:4,psu:2,drive:8,
  accelSummary:'Grace + B200 冷板直冷（外围网卡/存储辅以风冷）',
  accelNodeLabel:'液冷 B200 模组 ×4',
  interconnectShort:'NVLink-C2C + 机柜 72 卡 NVLink 5 域',
  netShort:'前置 CX-7/BF-3',
  netSub:'4×OSFP + E1.S ×8',
  psuSub:'50V 母排盲插供电',
  dieShort:'DLC 冷板 + 双光罩 B200 + 8×HBM3e',
  hasCooling:true,
  coolingLabel:'DLC 冷板 + 辅助风冷',
  rackFacts:[['超节点编排','18 计算 + 9 交换'],['整柜 GPU','72 × B200'],['互联域带宽','130 TB/s NVLink']],
  serverFacts:[
   ['托盘规格','1U 冷板直冷 + 辅助风冷'],['计算配置','2×Grace + 4×B200'],['C2C 带宽','900 GB/s NVLink-C2C'],
   ['单托盘盲插','7.2 TB/s NVLink 5'],['主机内存','焊装 LPDDR5X'],['散热分工','CPU/GPU 液冷 · 网卡/存储风冷']
  ],
  dieTitle:'GB200 液冷模组与双光罩 B200 封装示意',
  dieDesc:'抬起 1U 超薄微通道紫铜液冷板与金属均热盖，可见内部双光罩 B200 计算晶粒、中央 10 TB/s NV-HBI 桥接缝与两侧 8 颗 HBM3e 堆栈；Grace + B200 冷板直冷（外围网卡/存储辅以风冷）。',
  dieCallouts:[
   {title:'双光罩 B200 计算晶粒',sub:'与前仓 Grace CPU 经 900 GB/s C2C 互联',pos:[-.04,.13,-.12],side:[-1,-1]},
   {title:'NV-HBI 跨晶粒高速缝',sub:'10 TB/s 裸片间一致性互连',pos:[.04,.13,-.02],side:[1,-1]},
   {title:'8×HBM3e 显存堆栈',sub:'由 1U 微通道铜冷板统一覆盖导热',pos:[-.17,.12,.14],side:[-1,1]},
   {title:'盲插 NVLink 5 引出端',sub:'汇入机柜中置 9 台 NVLink Switch 托盘',pos:[.20,.10,-.58],side:[1,1]}
  ],
  boundary:'18 台 1U 计算托盘（每台 2×Grace + 4×B200 冷板直冷，外围网卡与 NVMe 存储辅以托盘风扇风冷）、中置 9 台 NVLink Switch 托盘、前置免滴漏快换头及背部盲插依据 NVIDIA DGX GB200 用户指南示意，非机房施工图。',
  wiki:[['hardware-devices','超节点与单机边界对照'],['memory-hierarchy-and-data-movement','五级存储与数据搬运'],['cluster-infrastructure-and-storage','机柜、网络与共享存储'],['expert-parallel','大规模专家并行 EP']],
  url:'https://www.nvidia.com/en-us/data-center/gb200-nvl72/'
 },
 'h100-nvl-pcie':{
  vendor:'nvidia',
  file:'h100-nvl-pcie',
  short:'H100 NVL PCIe',
  tag:'4U · 双槽 PCIe + 三桥接',
  badge:'4U 中心推理 · 双卡桥接标卡',
  name:'NVIDIA H100 NVL PCIe 推理节点',
  chip:'GPU',
  moduleNav:'PCIe 推理卡',
  u:4,height:1.75,slots:8,cpu:2,dimm:32,fan:8,psu:4,drive:10,
  accelSummary:'4 张双槽 94GB 卡 · 每对 2×94 GB（共 188 GB，按单卡与并行策略预算）',
  accelNodeLabel:'H100 NVL 双槽卡 ×4',
  interconnectShort:'成对 3 槽 NVLink 4 桥接 · 600 GB/s/对',
  netShort:'ConnectX-7 ×4',
  netSub:'400G RoCE / IB',
  psuSub:'4×2.4kW (2+2 冗余)',
  dieShort:'GH100 + 全启用 6×HBM3 (94 GB)',
  hasCooling:false,
  rackFacts:[['机柜规格','42U'],['展示整机','8 台 (4U)'],['每机推理卡','4 张 (2 对桥接)']],
  serverFacts:[
   ['板卡形态','双槽全高全长 PCIe 5.0'],['单卡显存','94 GB HBM3 (6 栈全开)'],['单卡带宽','3.9 TB/s HBM3'],
   ['成对显存','每对 2×94 GB (共 188 GB)'],['桥接带宽','600 GB/s (3×NVLink 桥)'],['单卡供电','16-pin 12V-2x6 / 12VHPWR']
  ],
  dieTitle:'NVIDIA H100 NVL PCIe (94 GB 全栈 HBM3) 板卡示意',
  dieDesc:'拆下双槽被动导流铝合金散热罩与均热盖，可见 PCIe 5.0×16 金手指、尾部 16-pin 12V-2x6 / 12VHPWR 供电座、顶部 3 组 NVLink 4 桥接金手指，以及启用全部 6 颗 HBM3 堆栈（单卡 94 GB、3.9 TB/s；每对 2×94 GB 共 188 GB，按单卡与并行策略预算，非单一统一 GPU HBM 地址空间）的 GH100 CoWoS 封装。',
  dieCallouts:[
   {title:'GH100 计算晶粒 (8×GPC)',sub:'双槽 350–400W 推理调优频率与张量核',pos:[0,.12,-.10],side:[-1,-1]},
   {title:'6×全启用 HBM3 堆栈',sub:'每对 2×94 GB（共 188 GB，按单卡与并行策略预算）',pos:[.16,.11,-.21],side:[1,-1]},
   {title:'顶部 3 组 NVLink 4 金手指',sub:'跨接三槽桥接器提供 600 GB/s 双向带宽',pos:[.48,.05,-.10],side:[1,1]},
   {title:'PCIe 5.0 ×16 + 16-pin 供电',sub:'16-pin 12V-2x6 / 12VHPWR 与企业风冷 Riser 仓',pos:[-.48,.05,.20],side:[-1,1]}
  ],
  boundary:'双槽 PCIe 5.0 形态、单卡 94 GB（6 栈 HBM3 全启用，每对 2×94 GB 共 188 GB，按单卡与并行策略预算）、16-pin 12V-2x6 / 12VHPWR 供电及每对 3 个 NVLink 桥接器（600 GB/s）依据 NVIDIA H100 NVL 官方规格；4U 整机为通用企业服务器承载示意。',
  wiki:[['hardware-devices','PCIe 标卡与模组形态对照'],['memory-hierarchy-and-data-movement','五级存储与数据搬运'],['cluster-infrastructure-and-storage','机柜、网络与共享存储'],['pipeline-parallel','流水线并行与跨对通信']],
  url:'https://www.nvidia.com/en-us/data-center/h100/'
 }
};

const ASCEND_KEYS=['atlas-800t-a2','atlas-800i-a3','atlas-800-3000','ascend-950dt'];
const NVIDIA_KEYS=['dgx-h100','dgx-b200','gb200-nvl72','h100-nvl-pcie'];

export function mountHardwareViewer(shadowRoot,rootEl,opts={},styleEl=null){
const $=s=>rootEl.querySelector(s), $$=s=>[...rootEl.querySelectorAll(s)];
const abortController=new AbortController();
const {signal}=abortController;
let entry=opts?.params instanceof URLSearchParams?opts.params:new URLSearchParams(opts?.params||'');
const SITE=true;
const rawBaseUrl=typeof opts?.baseUrl==='string'&&opts.baseUrl.length>0?opts.baseUrl:'./';
const baseUrl=rawBaseUrl.endsWith('/')?rawBaseUrl:`${rawBaseUrl}/`;
const assetUrl=file=>`${baseUrl}experiences/whole/assets/${file}.glb`;
let currentTheme=opts?.theme==='basalt'?'basalt':'porcelain';
let notifiedReady=false;
const notifyReadyOnce=()=>{
 if(notifiedReady||viewerDisposed)return;
 notifiedReady=true;
 try{opts?.onReady?.();}catch{}
};

function createContactAoTexture(hexColor){
 const size=256;
 const canvas=document.createElement('canvas');
 canvas.width=size;
 canvas.height=size;
 const ctx=canvas.getContext('2d');
 if(ctx){
  const clean=String(hexColor||'#181b20').replace('#','');
  const num=Number.parseInt(clean,16)||0x181b20;
  const r=(num>>16)&255,g=(num>>8)&255,b=num&255;
  const rgba=a=>`rgba(${r},${g},${b},${a})`;
  ctx.clearRect(0,0,size,size);
  const grad=ctx.createRadialGradient(size*.5,size*.5,size*.06,size*.5,size*.5,size*.48);
  grad.addColorStop(0,rgba(.86));
  grad.addColorStop(.45,rgba(.36));
  grad.addColorStop(.78,rgba(.09));
  grad.addColorStop(1,rgba(0));
  ctx.fillStyle=grad;
  ctx.fillRect(0,0,size,size);
 }
 const tex=new THREE.CanvasTexture(canvas);
 tex.needsUpdate=true;
 return tex;
}

const scene=new THREE.Scene();
const initBg=currentTheme==='basalt'?'#0F1117':'#F7F6F2';
scene.background=opts.embedded?null:new THREE.Color(initBg);
scene.fog=new THREE.Fog(initBg,46,120);

const renderer=new THREE.WebGLRenderer({antialias:true,alpha:Boolean(opts.embedded)});
renderer.setPixelRatio(Math.min(Math.max(opts.embedded?1.35:1,window.devicePixelRatio||1),2));
renderer.shadowMap.enabled=false;
renderer.shadowMap.autoUpdate=false;
renderer.toneMapping=THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure=opts.embedded?.85:1.12;
$('#stage').prepend(renderer.domElement);
// In a workbench, keep the host's rank readout visible until WebGL has
// actually drawn a frame. A render() call alone only submits GPU work.
let frameWait=0,frameFence=null;
function cancelFirstFrame(){
 if(frameWait)cancelAnimationFrame(frameWait);
 frameWait=0;
 if(frameFence){
  const gl=renderer.getContext();
  if(!gl.isContextLost())gl.deleteSync(frameFence);
  frameFence=null;
 }
}
function afterFirstDraw(){
 if(!opts.embedded){notifyReadyOnce();return;}
 if(notifiedReady)return;
 cancelFirstFrame();
 const gl=renderer.getContext();
 frameFence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
 gl.flush();
 const poll=()=>{
  frameWait=0;
  if(viewerDisposed)return;
  if(gl.isContextLost()){
   cancelFirstFrame();
   opts.onModelError?.();
   return;
  }
  const result=frameFence?gl.clientWaitSync(frameFence,0,0):gl.WAIT_FAILED;
  if(result===gl.WAIT_FAILED){
   cancelFirstFrame();
   opts.onModelError?.();
   return;
  }
  if(result===gl.TIMEOUT_EXPIRED){
   frameWait=requestAnimationFrame(poll);
   return;
  }
  cancelFirstFrame();
  notifyReadyOnce();
 };
 frameWait=requestAnimationFrame(poll);
}
if(opts.embedded)renderer.domElement.addEventListener('webglcontextlost',()=>{
 cancelFirstFrame();
 if(!viewerDisposed)opts.onModelError?.();
},{signal:abortController.signal});


// Soft studio environment gives satin aluminum, copper heatpipes, brass pins and silicon dies natural specular sheen.
const pmrem=new THREE.PMREMGenerator(renderer);
const envRT=pmrem.fromScene(new RoomEnvironment(),0.04);
scene.environment=envRT.texture;
scene.environmentIntensity=currentTheme==='basalt'?0.54:0.38;
pmrem.dispose();

const camera=new THREE.PerspectiveCamera(34,1,.08,190);
const controls=new OrbitControls(camera,renderer.domElement);
controls.enableDamping=true;
controls.dampingFactor=0.075;
controls.maxPolarAngle=Math.PI*.485;
controls.minDistance=.85;
controls.maxDistance=72;
controls.autoRotateSpeed=.45;

scene.add(new THREE.HemisphereLight(opts.embedded?'#f0f5ff':'#f8f6ef','#858c96',opts.embedded?.9:1.78));
const key=new THREE.DirectionalLight(opts.embedded?'#fffdf6':'#fff8eb',opts.embedded?2.08:2.75);
key.position.set(-9,24,15);
key.castShadow=false;
if(opts.embedded){
 renderer.shadowMap.type=THREE.PCFShadowMap;
 key.shadow.mapSize.set(1536,1536);
 key.shadow.normalBias=.007;
 key.shadow.bias=-.00015;
 key.shadow.radius=2.4;
}
scene.add(key);

const fill=new THREE.DirectionalLight('#dde7f5',opts.embedded?.42:1.15);
fill.position.set(12,15,-10);
scene.add(fill);

const rim=new THREE.DirectionalLight(opts.embedded?'#dae8ff':'#f2e8dc',opts.embedded?1.25:.7);
rim.position.set(0,8,-18);
scene.add(rim);

let contactAoTex=createContactAoTexture(currentTheme==='basalt'?'#000000':'#181b20');
const groundMat=new THREE.MeshBasicMaterial({
 map:contactAoTex,
 transparent:true,
 opacity:currentTheme==='basalt'?.34:.18,
 depthWrite:false
});
const ground=new THREE.Mesh(new THREE.PlaneGeometry(18,16),groundMat);
ground.rotation.x=-Math.PI/2;
ground.position.set(0,-.145,0);
ground.renderOrder=-1;
scene.add(ground);

function syncContactAo(){
 const isBasalt=currentTheme==='basalt';
 const baseOp=isBasalt?.34:.18;
 if(opts.embedded&&level===2&&isDeployOverlayActive()){
  const board=parts.find(o=>o.userData.kind==='board');
  if(board){
   const box=new THREE.Box3().setFromObject(board);
   const size=box.getSize(new THREE.Vector3());
   box.getCenter(ground.position);
   ground.position.y=box.min.y-.045;
   ground.scale.set(size.x/10,size.z/9,1);
   groundMat.opacity=isBasalt?.75:.46;
   return;
  }
 }
 if(isMacroLevel()){
  ground.scale.set(2.4,2.0,1);
  ground.position.set(0,-.16,0);
  groundMat.opacity=baseOp*.75;
 }else if(level===0){
  ground.scale.set(1.18,1.04,1);
  ground.position.set(0,-.145,0);
  groundMat.opacity=baseOp;
 }else if(level<=2){
  ground.scale.set(.94,.82,1);
  ground.position.set(0,-.145,0);
  groundMat.opacity=baseOp;
 }else{
  ground.scale.set(.36,.32,1);
  ground.position.set(0,-.08,0);
  groundMat.opacity=baseOp*.88;
 }
}

const plinth=new THREE.Mesh(
 new THREE.CylinderGeometry(7.4,7.6,.3,64),
 new THREE.MeshStandardMaterial({color:'#e5e3d4',roughness:.85})
);
plinth.position.y=.01;
plinth.receiveShadow=true;
plinth.castShadow=true;
plinth.visible=false;
scene.add(plinth);

const cabinetRoot=new THREE.Group(),
 serverRoot=new THREE.Group(),
 guideRoot=new THREE.Group(),
 focusRoot=new THREE.Group(),
 overlayRoot=new THREE.Group(),
 dieFlowRoot=new THREE.Group();
dieFlowRoot.position.set(0,.23,0);
dieFlowRoot.visible=false;
scene.add(cabinetRoot,serverRoot,guideRoot,focusRoot,overlayRoot,dieFlowRoot);

const DEPLOY_CARDS={
 'a2-64g':{model:'atlas-800t-a2',slots:8,dies:1,ranks:8,gib:64,prefix:'npu',dieWord:'Rank',displaced:[]},
 'a2-32g':{model:'atlas-800t-a2',slots:8,dies:1,ranks:8,gib:32,prefix:'npu',dieWord:'Rank',displaced:[]},
 'a3-die64g':{model:'atlas-800i-a3',slots:8,dies:2,ranks:16,gib:64,prefix:'npu',dieWord:'Die',displaced:[]},
 '310p-24g':{model:'atlas-800-3000',slots:4,dies:2,ranks:8,gib:24,prefix:'card',dieWord:'Chip',displaced:[0,2]},
 '950dt-128g':{model:'ascend-950dt',slots:8,dies:1,ranks:8,gib:144,prefix:'npu',dieWord:'Rank',displaced:[]}
};
const DEPLOY_MODEL_NAMES={
 'qwen3-0.6b':'Qwen3-0.6B','qwen3-8b':'Qwen3-8B','qwen3-30b-a3b':'Qwen3-30B-A3B',
 'qwen3-32b':'Qwen3-32B','qwen3-235b-a22b':'Qwen3-235B-A22B',
 'deepseek-v3-mla':'DeepSeek-V3 MLA 样例','deepseek-v4-1-flash':'DeepSeek-V4.1-Flash',
 'glm-5-3-flash':'GLM-5.3-Flash','hybrid-kda-gqa':'KDA+GQA 混合样例',
 'csa2-sparse-mla':'CSA2 稀疏注意力样例','engram-conditional':'Engram 条件记忆样例',
 'custom-dense':'自定义稠密模型','custom-moe':'自定义 MoE 模型',
 'custom-mla':'自定义 MLA 模型','custom-kda':'自定义线性注意力模型'
};
const DEPLOY_MODEL_SPECS={
 'qwen3-0.6b':{L:28,nH:16,nKv:8,moe:0,fDense:28,nExp:0,topK:0,nShared:0,mla:0,csa2:0,kda:0,engram:0,tie:1,tpl:0},
 'qwen3-8b':{L:36,nH:32,nKv:8,moe:0,fDense:36,nExp:0,topK:0,nShared:0,mla:0,csa2:0,kda:0,engram:0,tie:0,tpl:0},
 'qwen3-32b':{L:64,nH:64,nKv:8,moe:0,fDense:64,nExp:0,topK:0,nShared:0,mla:0,csa2:0,kda:0,engram:0,tie:0,tpl:0},
 'qwen3-30b-a3b':{L:48,nH:32,nKv:4,moe:1,fDense:0,nExp:128,topK:8,nShared:0,mla:0,csa2:0,kda:0,engram:0,tie:0,tpl:0},
 'qwen3-235b-a22b':{L:94,nH:64,nKv:4,moe:1,fDense:0,nExp:128,topK:8,nShared:0,mla:0,csa2:0,kda:0,engram:0,tie:0,tpl:0},
 'deepseek-v3-mla':{L:61,nH:128,nKv:1,moe:1,fDense:3,nExp:256,topK:8,nShared:1,mla:1,kvLora:512,qkRope:64,csa2:0,kda:0,engram:0,tie:0,tpl:0},
 'deepseek-v4-1-flash':{L:40,nH:64,nKv:1,moe:1,fDense:0,nExp:384,topK:6,nShared:1,mla:1,kvLora:512,qkRope:64,kvSrc:4,kvDim:512,csa2:1,kda:0,engram:1,tie:0,tpl:0},
 'glm-5-3-flash':{L:45,nH:64,nKv:1,moe:1,fDense:3,nExp:288,topK:8,nShared:1,mla:1,kvLora:512,qkRope:0,csa2:1,kda:1,engram:0,tie:0,tpl:0},
 'hybrid-kda-gqa':{L:32,nH:32,nKv:8,moe:0,fDense:32,nExp:0,topK:0,nShared:0,mla:0,csa2:0,kda:1,engram:0,tie:0,tpl:0},
 'csa2-sparse-mla':{L:61,nH:128,nKv:1,moe:1,fDense:3,nExp:256,topK:8,nShared:1,mla:1,kvLora:512,qkRope:64,csa2:1,kda:0,engram:0,tie:0,tpl:0},
 'engram-conditional':{L:36,nH:32,nKv:8,moe:0,fDense:36,nExp:0,topK:0,nShared:0,mla:0,csa2:0,kda:0,engram:1,tie:0,tpl:0},
 'custom-dense':{L:32,nH:32,nKv:8,moe:0,fDense:32,nExp:0,topK:0,nShared:0,mla:0,csa2:0,kda:0,engram:0,tie:0,tpl:1},
 'custom-moe':{L:48,nH:32,nKv:4,moe:1,fDense:0,nExp:128,topK:8,nShared:0,mla:0,csa2:0,kda:0,engram:0,tie:0,tpl:1},
 'custom-mla':{L:61,nH:128,nKv:1,moe:1,fDense:3,nExp:256,topK:8,nShared:1,mla:1,kvLora:512,qkRope:64,csa2:0,kda:0,engram:0,tie:0,tpl:1},
 'custom-kda':{L:32,nH:32,nKv:8,moe:0,fDense:32,nExp:0,topK:0,nShared:0,mla:0,csa2:0,kda:1,engram:0,tie:0,tpl:1}
};
function isTruthyHfFlag(v){
 if(v===true)return true;
 if(typeof v==='number')return Number.isFinite(v)&&v>0;
 if(typeof v==='string'){
  const s=v.trim().toLowerCase();
  return s.length>0&&s!=='false'&&s!=='0'&&s!=='none'&&s!=='null';
 }
 if(Array.isArray(v))return v.length>0;
 if(typeof v==='object'&&v!==null)return Object.keys(v).length>0;
 return false;
}
function isLinearLayerTypeToken(t){
 return /(linear|kda|gdn|deltanet)/i.test(String(t||'').trim());
}
function resolveLinearLayerMask(cfg,mType,L){
 if(mType==='glm5_next'||mType==='glm5_next_text'){
  const glmTypes=Array.isArray(cfg.layer_types)?cfg.layer_types:null;
  return Array.from({length:L},(_,i)=>glmTypes&&i<glmTypes.length&&glmTypes[i]==='linear_attention'?1:0);
 }
 const hasLinCfg=Boolean(cfg.linear_attn_config&&typeof cfg.linear_attn_config==='object'&&!Array.isArray(cfg.linear_attn_config));
 const explicitTypes=Array.isArray(cfg.layer_types)?cfg.layer_types:(Array.isArray(cfg.hybrid_layer_pattern)?cfg.hybrid_layer_pattern:null);
 const kdaModel=['kimi_linear','qwen3_next','linear_kda','kda','bailing_moe_v3'].includes(mType)||hasLinCfg||isTruthyHfFlag(cfg.kda)||isTruthyHfFlag(cfg.linear_kda)||isTruthyHfFlag(cfg.kimi_linear)||isTruthyHfFlag(cfg.use_kda)||(explicitTypes?explicitTypes.some(isLinearLayerTypeToken):false)||(typeof cfg.hybrid_override_pattern==='string'&&/(linear|kda|gdn)/i.test(cfg.hybrid_override_pattern));
 if(!kdaModel)return Array.from({length:L},()=>0);
 if(explicitTypes&&explicitTypes.length>0){
  return Array.from({length:L},(_,i)=>isLinearLayerTypeToken(explicitTypes[i%explicitTypes.length])?1:0);
 }
 if(typeof cfg.hybrid_override_pattern==='string'&&cfg.hybrid_override_pattern.trim().length>0){
  const rawPat=cfg.hybrid_override_pattern.trim();
  const toks=rawPat.includes(',')||/\s/.test(rawPat)?rawPat.split(/[\s,]+/).filter(Boolean):Array.from(rawPat);
  if(toks.length>0){
   return Array.from({length:L},(_,i)=>{
    const tok=toks[i%toks.length].toLowerCase();
    return tok==='m'||tok==='l'||isLinearLayerTypeToken(tok)?1:0;
   });
  }
 }
 if(cfg.all_linear===true||cfg.full_attention_interval===0)return Array.from({length:L},()=>1);
 const interval=Number.isInteger(cfg.full_attention_interval)&&cfg.full_attention_interval>=1?cfg.full_attention_interval:4;
 return Array.from({length:L},(_,i)=>(i+1)%interval===0?0:1);
}
function resolveCustomSpecOverride(baseSpec){
 if(!baseSpec?.tpl)return baseSpec;
 try{
  const raw=entry.get('customModel');
  if(!raw||raw.length>4096)return baseSpec;
  const root=JSON.parse(raw);
  const cfg=(root&&typeof root.text_config==='object'&&!Array.isArray(root.text_config)&&root.text_config)?root.text_config:root;
  if(!cfg||typeof cfg!=='object'||Array.isArray(cfg))return baseSpec;
  const optInt=(o,k,lo,hi,fb)=>{
   const v=o[k];
   if(v===undefined||v===null)return fb;
   if(typeof v!=='number'||!Number.isSafeInteger(v)||v<lo||v>hi)throw new Error(k);
   return v;
  };
  const optBool=(o,k,fb)=>{
   const v=o[k];
   if(v===undefined||v===null)return fb;
   if(typeof v!=='boolean')throw new Error(k);
   return v;
  };
  const optIntArr=(o,k,lo,hi,nonEmpty)=>{
   const v=o[k];
   if(v===undefined||v===null)return null;
   if(!Array.isArray(v)||(nonEmpty&&v.length===0))throw new Error(k);
   return v.map(el=>{if(typeof el!=='number'||!Number.isSafeInteger(el)||el<lo||el>hi)throw new Error(k);return el;});
  };
  const mType=String(cfg.model_type||root.model_type||'').trim().toLowerCase();
  const isGlm5Next=mType==='glm5_next'||mType==='glm5_next_text';
  optInt(cfg,'hidden_size',1,65536,4096);
  optInt(cfg,'vocab_size',1,2000000,isGlm5Next?154880:32000);
  optInt(cfg,'intermediate_size',1,262144,isGlm5Next?12288:4096);
  optInt(cfg,'moe_intermediate_size',1,262144,isGlm5Next?2048:1024);
  const headDimExplicit=optInt(cfg,'head_dim',0,8192,null);
  optInt(cfg,'max_position_embeddings',1,100000000,isGlm5Next?1048576:32768);
  optInt(cfg,'full_attention_interval',0,512,4);
  const L=optInt(cfg,'num_hidden_layers',1,512,isGlm5Next?45:baseSpec.L);
  if(cfg.layer_types!==undefined&&cfg.layer_types!==null){
   if(!Array.isArray(cfg.layer_types)||(!isGlm5Next&&cfg.layer_types.length===0)||cfg.layer_types.some(t=>typeof t!=='string'||!t.trim()))throw new Error('layer_types');
  }
  if(cfg.mlp_layer_types!==undefined&&cfg.mlp_layer_types!==null){
   if(!Array.isArray(cfg.mlp_layer_types)||(!isGlm5Next&&cfg.mlp_layer_types.length===0)||cfg.mlp_layer_types.some(t=>typeof t!=='string'||(!isGlm5Next&&!['dense','sparse','moe','mlp'].includes(t.trim().toLowerCase()))))throw new Error('mlp_layer_types');
  }
  optIntArr(cfg,'index_source_layer_ids',0,L-1,true);
  if(cfg.compress_ratios!==undefined&&cfg.compress_ratios!==null){
   const cr=optIntArr(cfg,'compress_ratios',0,4096,true);
   if(cr.length<L)throw new Error('compress_ratios');
  }
  const linearMask=resolveLinearLayerMask(cfg,mType,L);
  const hasFullLayer=linearMask.some(v=>!v);
  const kda=linearMask.some(Boolean)?1:0;
  const baseHeads=optInt(cfg,'num_attention_heads',1,512,isGlm5Next?64:baseSpec.nH);
  const linCfg=(cfg.linear_attn_config&&typeof cfg.linear_attn_config==='object'&&!Array.isArray(cfg.linear_attn_config)&&Object.keys(cfg.linear_attn_config).length>0)?cfg.linear_attn_config:null;
  const linCfgHeads=linCfg?optInt(linCfg,'num_heads',1,65536,null):null;
  const glmLinHeads=linCfg&&'num_heads' in linCfg&&linCfg.num_heads!==undefined?(linCfgHeads??64):(cfg.linear_num_heads!==undefined?optInt(cfg,'linear_num_heads',1,65536,64):64);
  const linValHeads=isGlm5Next?glmLinHeads:(cfg.linear_num_value_heads!=null?optInt(cfg,'linear_num_value_heads',1,65536,baseHeads):(cfg.num_v_heads!=null?optInt(cfg,'num_v_heads',1,65536,baseHeads):(linCfgHeads??baseHeads)));
  const linKeyHeads=isGlm5Next?glmLinHeads:(cfg.linear_num_key_heads!=null?optInt(cfg,'linear_num_key_heads',1,65536,baseHeads):(cfg.num_k_heads!=null?optInt(cfg,'num_k_heads',1,65536,baseHeads):(linCfgHeads??baseHeads)));
  const nH=hasFullLayer?baseHeads:linValHeads;
  const kvLoraExplicit=optInt(cfg,'kv_lora_rank',1,65536,null);
  optInt(cfg,'q_lora_rank',1,65536,null);
  const qkRopeExplicit=optInt(cfg,'qk_rope_head_dim',0,8192,null);
  optInt(cfg,'qk_nope_head_dim',1,8192,null);
  optInt(cfg,'v_head_dim',1,8192,null);
  optInt(cfg,'index_topk',isGlm5Next?0:1,1048576,null);
  optInt(cfg,'index_head_dim',1,8192,null);
  optInt(cfg,'index_n_heads',1,4096,null);
  optInt(cfg,'index_num_heads',1,4096,null);
  optInt(cfg,'index_kpool',1,1024,null);
  const mla=(hasFullLayer&&(kvLoraExplicit!==null||['deepseek_v2','deepseek_v3','deepseek_v32','deepseek_v4','deepseek_v41','glm4_moe_lite','glm5','glm5_next','glm5_next_text'].includes(mType)))?1:0;
  const csa2=(hasFullLayer&&(isGlm5Next?(cfg.index_topk!==undefined&&cfg.index_topk!==null):(isTruthyHfFlag(cfg.index_topk)||isTruthyHfFlag(cfg.dsa)||isTruthyHfFlag(cfg.csa2)||isTruthyHfFlag(cfg.use_csa2)||isTruthyHfFlag(cfg.cross_stage_attention)||isTruthyHfFlag(cfg.uses_sfa_sparse)||['deepseek_v4','deepseek_v41','glm5'].includes(mType)||mType.includes('csa2'))))?1:0;
  const rawKvHeads=optInt(cfg,'num_key_value_heads',1,512,nH);
  if(hasFullLayer&&!mla&&nH%rawKvHeads!==0)throw new Error('num_key_value_heads');
  const nKv=!hasFullLayer?linKeyHeads:(mla?1:rawKvHeads);
  const rawExp=isGlm5Next?(cfg.n_routed_experts===undefined?288:(cfg.n_routed_experts===null?0:optInt(cfg,'n_routed_experts',0,4096,0))):(cfg.n_routed_experts!=null?optInt(cfg,'n_routed_experts',0,4096,0):(cfg.num_experts!=null?optInt(cfg,'num_experts',0,4096,0):optInt(cfg,'num_local_experts',0,4096,0)));
  if(['qwen3_moe','qwen2_moe','mixtral'].includes(mType)&&rawExp<1)throw new Error('num_experts');
  const rawMlpTypes=Array.isArray(cfg.mlp_layer_types)?cfg.mlp_layer_types:null;
  const fDenseRaw=optInt(cfg,'first_k_dense_replace',0,512,0);
  const mlpOnlyArr=!isGlm5Next?optIntArr(cfg,'mlp_only_layers',0,L-1,false):null;
  const mlpOnlySet=new Set(mlpOnlyArr||[]);
  const hasMoeFreq=!isGlm5Next&&cfg.moe_layer_freq!==undefined&&cfg.moe_layer_freq!==null&&cfg.decoder_sparse_step===undefined;
  const sparseStep=isGlm5Next?1:(cfg.decoder_sparse_step!=null?optInt(cfg,'decoder_sparse_step',1,512,1):optInt(cfg,'moe_layer_freq',1,512,1));
  const rawMoeMask=rawExp>0?Array.from({length:L},(_,idx)=>{
   if(isGlm5Next){
    if(rawMlpTypes!==null){
     const mt=idx<rawMlpTypes.length?rawMlpTypes[idx]:(rawMlpTypes.length>0?rawMlpTypes[rawMlpTypes.length-1]:'sparse');
     return mt==='sparse'?1:0;
    }
    return cfg.first_k_dense_replace===null?1:(idx>=fDenseRaw?1:0);
   }
   if(rawMlpTypes!==null){
    const mt=String(idx<rawMlpTypes.length?rawMlpTypes[idx]:(rawMlpTypes.length>0?rawMlpTypes[rawMlpTypes.length-1]:'sparse')).trim().toLowerCase();
    return (!mlpOnlySet.has(idx)&&(mt==='sparse'||mt==='moe'))?1:0;
   }
   if(idx<fDenseRaw||mlpOnlySet.has(idx))return 0;
   return sparseStep>1?((hasMoeFreq?idx:idx+1)%sparseStep===0?1:0):1;
  }):null;
  const anySparseLayer=Boolean(rawMoeMask&&rawMoeMask.some(Boolean));
  const moe=rawExp>0&&anySparseLayer?1:0;
  const nExp=moe?rawExp:0;
  const moeMask=moe?rawMoeMask:null;
  const firstMoeIdx=moeMask?moeMask.indexOf(1):-1;
  const fDense=moe&&firstMoeIdx>=0?firstMoeIdx:L;
  const topK=moe?(isGlm5Next?(cfg.num_experts_per_tok!=null?Math.min(nExp,optInt(cfg,'num_experts_per_tok',1,4096,7)):(cfg.num_experts_per_token!=null?Math.min(nExp,optInt(cfg,'num_experts_per_token',1,4096,7)):Math.min(7,nExp))):(cfg.num_experts_per_tok!=null?optInt(cfg,'num_experts_per_tok',1,nExp,1):optInt(cfg,'num_selected_experts',1,nExp,Math.min(8,nExp)))):0;
  const shInter=optInt(cfg,'shared_expert_intermediate_size',0,262144,0);
  const nShared=!isGlm5Next&&cfg.num_shared_experts!=null?optInt(cfg,'num_shared_experts',0,1024,0):(cfg.n_shared_experts!=null?optInt(cfg,'n_shared_experts',0,1024,0):(isGlm5Next&&cfg.n_shared_experts===undefined?1:(shInter>0?1:0)));
  const kvLora=kvLoraExplicit??(isGlm5Next?512:(baseSpec.kvLora??512));
  const qkRope=qkRopeExplicit??(isGlm5Next?0:(baseSpec.qkRope??64));
  const kvSrcArr=optIntArr(cfg,'kv_source_layer_ids',0,L-1,true);
  const kvSrc=kvSrcArr?new Set(kvSrcArr).size:(mType==='deepseek_v41'&&L===40?4:0);
  const kvDim=kvSrc>0?((headDimExplicit!==null&&headDimExplicit>0)?headDimExplicit:kvLora):kvLora;
  const engram=(isTruthyHfFlag(cfg.use_engram)||isTruthyHfFlag(cfg.engram)||isTruthyHfFlag(cfg.engram_layers)||isTruthyHfFlag(cfg.engram_layer_ids)||isTruthyHfFlag(cfg.engram_config)||isTruthyHfFlag(cfg.engram_vocab_size)||mType.includes('engram'))?1:0;
  if(engram){
   const ec=(cfg.engram_config&&typeof cfg.engram_config==='object'&&!Array.isArray(cfg.engram_config))?cfg.engram_config:((cfg.engram&&typeof cfg.engram==='object'&&!Array.isArray(cfg.engram))?cfg.engram:{});
   const rawEngramLayers=cfg.engram_layers??cfg.engram_layer_ids??ec.engram_layers??ec.layer_ids;
   if(Array.isArray(rawEngramLayers)){
    optIntArr({engram_layers:rawEngramLayers},'engram_layers',0,L-1,true);
   }else if(rawEngramLayers!==undefined&&rawEngramLayers!==null){
    optInt({engram_layers:rawEngramLayers},'engram_layers',1,L,1);
   }
   if(cfg.engram_vocab_size!==undefined&&cfg.engram_vocab_size!==null)optInt(cfg,'engram_vocab_size',1,100000000,null);
   else optInt(ec,'vocab_size',1,100000000,null);
   if(cfg.engram_hidden_size!==undefined&&cfg.engram_hidden_size!==null)optInt(cfg,'engram_hidden_size',1,65536,null);
   else optInt(ec,'hidden_size',1,65536,null);
  }
  const tie=(cfg.tie_word_embeddings!=null?optBool(cfg,'tie_word_embeddings',false):optBool(root,'tie_word_embeddings',false))?1:0;
  return {...baseSpec,L,nH,nKv,moe,fDense,moeMask,linearMask,nExp,topK,nShared,mla,kvLora,qkRope,kvSrc,kvDim,csa2,kda,engram,tie,tpl:0};
 }catch{return baseSpec;}
}
function computeDeployRankShard(plan,rankIdx,activeNodeIdx){
 const spec=resolveCustomSpecOverride(DEPLOY_MODEL_SPECS[plan.modelKey]||DEPLOY_MODEL_SPECS['qwen3-8b']);
 const r=Math.max(0,Math.min(plan.totalRanks-1,Math.trunc(rankIdx)));
 const {tp,pp,dp,pcp,dcp,ep}=plan;
 const isMultiNode=plan.totalRanks>plan.ranksPerNode;
 const nodeIdx=Math.floor(r/plan.ranksPerNode);
 const isLocal=activeNodeIdx!==undefined?nodeIdx===activeNodeIdx:nodeIdx===0;
 const localR=r%plan.ranksPerNode;
 const nodeStart=nodeIdx*plan.ranksPerNode;
 const nodeLocalRanks=Math.max(1,Math.min(plan.totalRanks-nodeStart,plan.ranksPerNode));
 const localActiveRanks=Math.min(plan.totalRanks,plan.ranksPerNode);
 const hasVd=Array.isArray(plan.visibleDevices)&&plan.visibleDevices.length>=localActiveRanks;
 const physUnit=(hasVd&&localR<plan.visibleDevices.length)?plan.visibleDevices[localR]:localR;
 const slotIdx=Math.floor(physUnit/plan.diesPerSlot),dieIdx=physUnit%plan.diesPerSlot;
 const slotCode=`${plan.partPrefix}${slotIdx}`;
 const slotLabel=plan.diesPerSlot===2
  ?(plan.partPrefix==='card'
   ?`${isMultiNode?`节点 #${nodeIdx} · `:''}PCIe 标卡 ${slotCode} · Chip ${dieIdx}（单卡双芯 48 GiB，本芯 24 GiB）`
   :`${isMultiNode?`节点 #${nodeIdx} · `:''}双芯模组 ${slotCode} · Die ${dieIdx}（共封装 128 GiB，本 Die 64 GiB）`)
  :`${isMultiNode?`节点 #${nodeIdx} · `:''}物理模组 ${slotCode}（单卡 ${plan.cardGiB} GiB）`;
 const multiNodeNote=isMultiNode
  ?(activeNodeIdx!==undefined
   ?`跨 ${plan.nodeCount} 台整机共 ${plan.totalRanks} Ranks；3D 舞台当前渲染节点 #${nodeIdx}（R${nodeStart}–R${nodeStart+nodeLocalRanks-1}）`
   :(isLocal
    ?`跨 ${plan.nodeCount} 台整机共 ${plan.totalRanks} Ranks；当前选中本机（节点 #0）槽位`
    :`跨 ${plan.nodeCount} 台整机共 ${plan.totalRanks} Ranks；Rank ${r} 位于远端节点 #${nodeIdx}（3D 舞台仅渲染第 0 台整机）`))
  :null;
 const inner=tp*pcp,repStride=inner*pp;
 const dpRep=Math.floor(r/repStride),ppStage=Math.floor((r%repStride)/inner),tpRank=r%tp,pcpRank=Math.floor((r%inner)/tp);
 const epWorld=spec.moe&&ep?tp*dp*pcp:1,epRank=dpRep*inner+pcpRank*tp+tpRank;
 const gParts=[`DP 副本 #${dpRep}`,`PP 段 #${ppStage}`,`TP 秩 #${tpRank}`];
 if(pcp>1)gParts.push(`PCP 秩 #${pcpRank}`);
 if(dcp>1)gParts.push(`DCP=${dcp}`);
 const effStages=Math.min(Math.max(1,pp),spec.L),baseL=Math.floor(spec.L/effStages),remL=spec.L%effStages;
 const partsL=Array.from({length:effStages},()=>baseL);
 for(let i=2;i<remL+2;i++)partsL[effStages-i]+=1;
 let lStart=spec.L,lCount=0;
 if(ppStage<effStages){
  lStart=0;for(let s=0;s<ppStage;s++)lStart+=partsL[s];
  lCount=partsL[ppStage];
 }
 const lEnd=lStart+lCount-1;
 const tplNote=spec.tpl?`（按 ${spec.L} 层代表结构示意）`:'';
 const endp=pp<=1?(spec.tie?' + 共享词表/LM Head':' + embed_tokens + lm_head'):(ppStage===0?' + 输入词表 embed_tokens':(ppStage===effStages-1?' + final_norm / lm_head':''));
 const remTxt=pp>1&&remL>0?`；余 ${remL} 层自倒数第 2 段往前分配`:'';
 const ppText=lCount>0?`第 ${lStart}–${lEnd} 层（共 ${lCount}/${spec.L} 层${endp}${remTxt}）${tplNote}`:`空流水段（PP=${pp} 超过模型总层数 ${spec.L}）`;
 const qPer=Math.max(1,Math.ceil(spec.nH/tp)),q0=Math.min(spec.nH-1,tpRank*qPer),q1=Math.min(spec.nH-1,q0+qPer-1);
 const tpText=tp===1
  ?`TP=1 整份常驻（QKV / GateUp / O / Down 矩阵不切分，Q 头 H0–H${spec.nH-1}）`
  :`QKV / GateUp 按列切 1/${tp}（分片 #${tpRank}/${tp}，Q 头 H${q0}–H${q1}）；O / Down 按行切 1/${tp}`;
 const dcpTxt=dcp>1?`；DCP=${dcp} 按历史序列位置切 1/${dcp}`:'';
 let kvText='',kvWarnBadge=null;
 if(spec.mla){
  kvWarnBadge='MLA 潜向量全卡驻留';
  const kvLora=spec.kvLora??512,qkRope=spec.qkRope??64,cedDim=spec.kvDim??kvLora;
  const latentVec=spec.kvSrc>0?`${cedDim} 维（含 ${qkRope} 维 RoPE）`:(qkRope>0?`c_KV(${kvLora}) + k_R(${qkRope})`:`c_KV(${kvLora})`);
  const csa2Note=spec.kvSrc>0?`（CED ${spec.kvSrc} 源跨层共享长历史 KV + SWA 滑窗，含稀疏索引缓存全卡驻留）`:(spec.csa2?'（含 Lightning Indexer 索引缓存全卡驻留）':'');
  kvText=`MLA 潜向量全卡驻留：单头低秩潜向量 ${latentVec} 在 TP 各卡完整驻留，不随 TP 切头${csa2Note}${dcpTxt}`;
 }else if(tp>spec.nKv){
  const rep=Math.max(1,Math.floor(tp/spec.nKv)),kvIdx=Math.min(spec.nKv-1,Math.floor(tpRank/rep));
  kvWarnBadge=`KV 头复制 (TP=${tp} > KV=${spec.nKv})`;
  kvText=`KV 头复制 (TP > numKvHeads)：总 KV 头仅 ${spec.nKv} 个 < TP=${tp}，本卡驻留 KV${kvIdx} 完整副本（每 ${rep} 张 TP 卡共享同一 KV 头）${dcpTxt}`;
 }else if(tp===1){
  kvText=`完整持有全部 ${spec.nKv} 个 KV 头（KV0–KV${spec.nKv-1}）${spec.kda?'；KDA 线性层固定状态整份常驻':''}${dcpTxt}`;
 }else{
  const kvPer=Math.max(1,Math.ceil(spec.nKv/tp)),k0=Math.min(spec.nKv-1,tpRank*kvPer),k1=Math.min(spec.nKv-1,k0+kvPer-1);
  kvText=`持有 ${kvPer}/${spec.nKv} 个 KV 头（${k0===k1?`KV${k0}`:`KV${k0}–KV${k1}`}）${spec.kda?`；KDA 线性层递归/卷积状态按 1/${tp} 切头`:''}${dcpTxt}`;
 }
 let mInStage=0,dInStage=0;
 if(lCount>0&&spec.moe){
  if(Array.isArray(spec.moeMask)&&spec.moeMask.length===spec.L){
   for(let l=lStart;l<=lEnd;l++)if(spec.moeMask[l])mInStage++;
   dInStage=lCount-mInStage;
  }else{
   dInStage=Math.max(0,Math.min(lEnd+1,spec.fDense)-lStart);
   mInStage=Math.max(0,lCount-dInStage);
  }
 }else{
  dInStage=Math.max(0,lCount);
 }
 let moeText='';
 const sharedDpEffective=Boolean(plan.enableSharedExpertDp&&ep&&tp>1);
 const redExp=Math.max(0,Math.trunc(plan.numRedundantExperts||0));
 if(!spec.moe){
  moeText=tp===1
   ?`稠密 FFN（无路由专家）：Gate / Up / Down 整份驻留${spec.engram?'；Engram 条件记忆表默认卸载至主机内存':''}`
   :`稠密 FFN（无路由专家）：Gate / Up 按列切 1/${tp}，Down 按行切 1/${tp}${spec.engram?'；Engram 条件记忆表默认卸载至主机内存':''}`;
 }else if(lCount===0){
  moeText='空流水段：本卡无层驻留（不承载路由专家或共享专家）';
 }else if(mInStage===0){
  const denseSlice=tp===1?'Gate / Up / Down 整份驻留':`Gate / Up 按列切 1/${tp}，Down 按行切 1/${tp}`;
  moeText=`本流水段（第 ${lStart}–${lEnd} 层）全为稠密 FFN 层：本卡不驻留 MoE 路由专家或共享专家（${denseSlice}）`;
 }else{
  const dHint=dInStage>0?`（本段含 ${dInStage} 层稠密 + ${mInStage} 层 MoE）`:'';
  const shTxt=spec.nShared>0
   ?(sharedDpEffective
    ?`；${spec.nShared} 个共享专家开启 enable_shared_expert_dp，按 DP 各卡完整复制（不按 TP 切分，免共享分支跨 TP 规约）`
    :`；${spec.nShared} 个共享专家各卡常驻、内部矩阵按 1/${tp} 切分`)
   :'；无独立共享专家，Router 门控各卡完整常驻';
  if(ep){
   const cap=Math.ceil(spec.nExp/epWorld);
   const baseE=Math.floor(spec.nExp/epWorld),remE=spec.nExp%epWorld;
   const cnt=epRank<remE?baseE+1:baseE;
   const e0=epRank<remE?epRank*(baseE+1):remE*(baseE+1)+(epRank-remE)*baseE;
   const e1=e0+cnt-1;
   const eRange=cnt>0?(e0===e1?`E${e0}`:`E${e0}–E${e1}`):'无分配槽';
   const capTxt=cnt!==cap?`本卡 ${cnt} 个、容量上限 ${cap} 个/卡`:`容量 ${cap} 个/卡`;
   const eplbRedundantNote=redExp>0
    ?`；EPLB 另增 ${redExp} 个冗余副本（总物理槽 ${Math.ceil((spec.nExp+redExp)/epWorld)} 个/卡）`
    :'';
   moeText=`EP 开启（EP 域=${epWorld}）：本卡承载 ${eRange}（${capTxt}，共 ${spec.nExp} 专家每词激活 Top-${spec.topK}）${eplbRedundantNote}${shTxt}${dHint}`;
  }else{
   moeText=`EP 关闭：全部 ${spec.nExp} 个路由专家均驻留本卡，专家内部 GateUp/Down 按 1/${tp*dp*pcp} 张量切分${shTxt}${dHint}`;
  }
 }
 const comm=[];
 if(tp>1)comm.push(`TP 组内 All-Reduce（${tp} 卡同组归约）`);
 if(pcp>1)comm.push(`PCP 上下文并行（Query 序列按 1/${pcp} 切分，${pcp} 卡跨组聚合 KV 上下文注意力）`);
 if(dcp>1&&pcp<=1)comm.push(`DCP 解码上下文并行（KV 历史按 1/${dcp} 切分并跨卡归约注意力）`);
 if(spec.moe&&ep&&epWorld>1&&mInStage>0)comm.push(`EP 组内 All-to-All 或 MC2（${epWorld} 卡专家分发/合并）`);
 if(pp>1){
  const pDir=ppStage>=effStages?`空流水段（有效层段仅 #0–#${effStages-1}，配置阻断态无有效层间激活接力）`:(effStages<=1?'单层模型占满 PP 段 #0（其余流水段为空阻断态）':(ppStage===0?'向 PP 段 #1 点对点传激活':(ppStage===effStages-1?`接收 PP 段 #${ppStage-1} 激活并输出 logits`:`在 PP 段 #${ppStage-1} → #${ppStage+1} 间 P2P 接力传激活`)));
  comm.push(`PP 段间 P2P（${pDir}）`);
 }
 if(dp>1&&spec.moe&&!ep&&mInStage>0){
  const flatDiv=tp*dp*pcp;
  comm.push(`EP=off + DP=${dp} 跨 DP 展平 MoE（TP×DP${pcp>1?'×PCP':''}=${flatDiv} 卡 All-Gather / Reduce-Scatter 协同算专家；注意力层各 DP 独立，空闲组须 dummy batch 同步）`);
 }else if(dp>1&&!(spec.moe&&ep&&mInStage>0)){
  comm.push(`DP 副本 #${dpRep} 独立承载请求批次（推理期无梯度同步）`);
 }
 if(!comm.length)comm.push('单卡独立完成全部层前向，无跨卡集合通信');
 const stageBar=Array.isArray(plan.ppStageBars)&&plan.ppStageBars.length
  ?(plan.ppStageBars.find(b=>b.stage===ppStage)||(ppStage>=0&&ppStage<plan.ppStageBars.length?plan.ppStageBars[ppStage]:null))
  :null;
 const hasRealStageBars=Boolean(stageBar);
 const stageW=stageBar?stageBar.wGiB:plan.weightGiB;
 const stageKv=stageBar?stageBar.kvGiB:plan.kvGiB;
 return {
  rank:r,nodeIdx,isLocal,slotIdx,dieIdx,slotLabel:plan.totalDeviceGiB===undefined?slotLabel:`${slotLabel} · 单 Rank 可见 ${plan.totalDeviceGiB} GiB`,multiNodeNote,ppStage,
  stageBar,anatomy:stageBar?.anatomy||plan.weightAnatomy||null,
  groupBadge:gParts.join(' · '),ppText,tpText,kvText,kvWarnBadge,moeText,
  commText:comm.join(' · '),
  ppBudgetNote:pp>1
   ?(hasRealStageBars
    ?`本 Rank 位于 PP 段 #${ppStage}，柱高按该段预算绘制（权重 ${stageW.toFixed(2)} GiB · KV ${stageKv.toFixed(2)} GiB / ${plan.totalDeviceGiB??plan.cardGiB} GiB）。`
    :'注：旧版 v1 链接未含分 PP 段柱高，3D 显存柱按瓶颈 PP 段的单卡峰值预算水位绘制；本卡实际驻留层段见上方「PP 流水层区间」。')
   :null,
  boundaryNote:'注：3D 连线表达逻辑并行分组与数据交接关系，不冒充交换芯片物理走线或真实包序。'
 };
}
function computeDeployArcsForNode(plan,nodeStart,nodeEnd){
 const tp=plan.tp??1,pcp=plan.pcp??1,pp=plan.pp??1,dp=plan.dp??1,ep=Boolean(plan.ep);
 const innerGroup=tp*pcp,repStride=innerGroup*pp;
 const arcs=[];
 const inNode=r=>r>=nodeStart&&r<nodeEnd;
 if(tp>1){
  for(let r=nodeStart;r+1<nodeEnd;r++){
   if(Math.floor(r/tp)===Math.floor((r+1)/tp))arcs.push({fromRank:r,toRank:r+1,kind:'tp'});
  }
 }
 if(pcp>1){
  for(let r=nodeStart;r+tp<nodeEnd;r++){
   if(Math.floor(r/innerGroup)===Math.floor((r+tp)/innerGroup))arcs.push({fromRank:r,toRank:r+tp,kind:'pcp'});
  }
 }
 if(pp>1){
  for(let r=nodeStart;r<nodeEnd;r++){
   const nxt=r+innerGroup;
   if(r%innerGroup===0&&inNode(nxt)&&Math.floor(r/repStride)===Math.floor(nxt/repStride)){
    arcs.push({fromRank:r,toRank:nxt,kind:'pp'});
   }
  }
 }
 if(dp>1){
  const dpKind=ep?'ep':'dp';
  for(let r=nodeStart;r<nodeEnd;r++){
   const nxt=r+repStride;
   if(r%repStride===0&&inNode(nxt))arcs.push({fromRank:r,toRank:nxt,kind:dpKind});
  }
 }
 return arcs;
}
function computeDeployArcs(plan){
 return computeDeployArcsForNode(plan,0,plan.localRanks??plan.localActiveRanks??0);
}
function computeRearCrossNodeExits(plan,nodeIdx,session){
 const exits=[];
 const spec=resolveCustomSpecOverride(DEPLOY_MODEL_SPECS[plan.modelKey]||DEPLOY_MODEL_SPECS['qwen3-8b']);
 const rpn=Math.max(1,plan.ranksPerNode);
 const nStart=nodeIdx*rpn,nEnd=Math.min(plan.totalRanks,nStart+rpn);
 const tp=plan.tp??1,pcp=plan.pcp??1,pp=plan.pp??1,dp=plan.dp??1,ep=Boolean(plan.ep);
 const inner=tp*pcp,repStride=inner*pp;
 const ppOutTargets=new Set(),ppInSources=new Set();
 let hasOffNodeTp=false,hasOffNodeEp=false,hasOffNodeDp=false;
 for(let r=nStart;r<nEnd;r++){
  if(tp>1){
   const tpBase=Math.floor(r/tp)*tp,tpEnd=Math.min(plan.totalRanks,tpBase+tp);
   if(tpBase<nStart||tpEnd>nEnd)hasOffNodeTp=true;
  }
  if(pcp>1){
   const igBase=Math.floor(r/inner)*inner,igEnd=Math.min(plan.totalRanks,igBase+inner);
   if(igBase<nStart||igEnd>nEnd)hasOffNodeTp=true;
  }
  if(pp>1){
   const dpRep=Math.floor(r/repStride),ppSt=Math.floor((r%repStride)/inner);
   const nxt=r+inner,prv=r-inner;
   if(nxt<plan.totalRanks&&Math.floor(nxt/repStride)===dpRep&&Math.floor(nxt/rpn)!==nodeIdx){
    ppOutTargets.add(`Node #${Math.floor(nxt/rpn)} (PP#${ppSt+1})`);
   }
   if(prv>=0&&Math.floor(prv/repStride)===dpRep&&Math.floor(prv/rpn)!==nodeIdx){
    ppInSources.add(`Node #${Math.floor(prv/rpn)} (PP#${ppSt-1})`);
   }
  }
  if(dp>1){
   const peerUp=r+repStride,peerDn=r-repStride;
   if((peerUp<plan.totalRanks&&Math.floor(peerUp/rpn)!==nodeIdx)||(peerDn>=0&&Math.floor(peerDn/rpn)!==nodeIdx)){
    if(ep)hasOffNodeEp=true;else hasOffNodeDp=true;
   }
  }
 }
 if(ppInSources.size)exits.push({kind:'pp',dir:'in',label:`← RoCE 自 ${[...ppInSources][0]}`});
 if(ppOutTargets.size)exits.push({kind:'pp',dir:'out',label:`→ RoCE 至 ${[...ppOutTargets][0]}`});
 if(hasOffNodeTp)exits.push({kind:'tp',dir:'bi',label:`⇄ RoCE 跨机 TP/PCP 域`});
 if(hasOffNodeEp)exits.push({kind:'ep',dir:'bi',label:`⇄ RoCE 跨机 EP (${tp*dp*pcp} 卡)`});
 if(hasOffNodeDp){
  exits.push(spec.moe
   ?{kind:'ep',dir:'bi',label:`⇄ RoCE 跨机 MoE DP 展平通信 (${tp*dp*pcp} 卡)`}
   :{kind:'dp',dir:'bi',label:`⇄ RoCE 跨机 DP (${dp} 副本)`});
 }
 if(session?.mode==='pd'){
  const conn=session.connector||'MooncakeConnectorV1';
  const isPush=conn==='MooncakeLayerwiseConnector';
  const blocked=Boolean(session.pdCrossBlocked);
  if(plan.role==='prefill'){
   exits.push({
    kind:blocked?'oom':'pd',
    dir:'out',
    label:blocked?`⛔ ${conn} 跨池阻断`:(isPush?`→ ${conn} 推送 KV 至 D 池`:`→ ${conn} 供 D 池拉取 KV`)
   });
  }else if(plan.role==='decode'){
   exits.push({
    kind:blocked?'oom':'pd',
    dir:'in',
    label:blocked?`⛔ ${conn} 跨池阻断`:(isPush?`← ${conn} 接收 P 池逐层 KV`:`← ${conn} 自 P 池 RDMA 拉取 KV`)
   });
  }
 }
 return exits.slice(0,4);
}
const DEPLOY_OOM_LABELS={
 fits:'装得下',tight_budget_oom_risk:'预算紧绷风险',
 insufficient_for_single_max_len_seq:'不足单条满长序列 KV',
 weights_exceed_budget:'权重超出可用预算',
 weights_plus_activation_exceed_budget:'权重+激活超出预算',
 non_kv_exceeds_budget:'非 KV 固定项超预算',
 headroom_overflow:'录图穿透 1−u 裕度',
 headroom_risk:'录图逼近 1−u 余量风险'
};
const DEPLOY_ALLOWED_PRECISIONS=new Set(['bf16','fp16','w8a8','w8a8_dynamic','w4a8','fp8_block','w8a8sc_310p']);
const DEPLOY_ALLOWED_KV_DTYPES=new Set(['auto','int8','mxfp8']);
const DEPLOY_ALLOWED_CUDAGRAPH=new Set(['NONE','PIECEWISE','FULL_DECODE_ONLY','FULL','FULL_AND_PIECEWISE']);
const DEPLOY_WIRE_TO_CONNECTOR={
 mc1:'MooncakeConnectorV1',
 mcl:'MooncakeLayerwiseConnector',
 nx:'NixlConnector',
 MooncakeConnectorV1:'MooncakeConnectorV1',
 MooncakeLayerwiseConnector:'MooncakeLayerwiseConnector',
 NixlConnector:'NixlConnector'
};
function parseWeightAnatomyWire(raw){
 const okG=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=4096;
 if(Array.isArray(raw)&&raw.length===10&&raw.every(okG)){
  return {
   attn:Number(raw[0].toFixed(3)),
   dense:Number(raw[1].toFixed(3)),
   routed:Number(raw[2].toFixed(3)),
   eplb:Number(raw[3].toFixed(3)),
   shared:Number(raw[4].toFixed(3)),
   embed:Number(raw[5].toFixed(3)),
   norm:Number(raw[6].toFixed(3)),
   scale:Number(raw[7].toFixed(3)),
   nz:Number(raw[8].toFixed(3)),
   engram:Number(raw[9].toFixed(3))
  };
 }
 return null;
}
function parsePoolSlice(o,modelKey,modelName,role){
 if(!o||typeof o!=='object'||Array.isArray(o))return null;
 const cardId=o.c;
 const card=DEPLOY_CARDS[cardId];
 const oom=o.oom;
 if(!card||typeof oom!=='string'||!Object.hasOwn(DEPLOY_OOM_LABELS,oom))return null;
 const okInt=(n,lo,hi)=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=lo&&n<=hi;
 const okBoolFlag=v=>v===0||v===1||typeof v==='boolean';
 const okP=n=>okInt(n,1,64);
 const okG=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=4096;
 const tp=o.tp,pp=o.pp,dp=o.dp;
 const pcp=o.pcp===undefined?1:o.pcp,dcp=o.dcp===undefined?1:o.dcp;
 if(!okP(tp)||!okP(pp)||!okP(dp)||!okP(pcp)||!okP(dcp))return null;
 if(!okBoolFlag(o.ep))return null;
 const totalRanks=o.r;
 if(!okInt(totalRanks,1,4096)||totalRanks!==tp*pp*dp*pcp)return null;
 const cg=o.cg;
 const okCg=cg===card.gib||(cardId==='950dt-128g'&&cg===128);
 if(!okCg||typeof o.u!=='number'||!Number.isFinite(o.u)||o.u<0.1||o.u>0.99)return null;
 if(!okG(o.w)||!okG(o.kv)||!okG(o.rt))return null;
 if(o.vg!==undefined&&(!okG(o.vg)||o.vg<1/2**30||o.vg>cg))return null;
 if(o.pk!==undefined&&(!okG(o.pk)||o.pk>o.rt))return null;
 if(o.ho!==undefined&&!okBoolFlag(o.ho))return null;
 if(o.hr!==undefined&&!okBoolFlag(o.hr))return null;
 if(o.qb!==undefined&&!okBoolFlag(o.qb))return null;
 let effRanksPerNode=card.ranks;
 if(o.dl!==undefined){
  if(!okInt(o.dl,1,dp)||dp%o.dl!==0||o.dl*tp*pp*pcp>card.ranks)return null;
  effRanksPerNode=o.dl*tp*pp*pcp;
 }
 if(o.sd!==undefined&&!okBoolFlag(o.sd))return null;
 if(o.eb!==undefined&&!okBoolFlag(o.eb))return null;
 if(o.re!==undefined&&!okInt(o.re,0,4096))return null;
 const ic=o.ic??1;
 if(!okInt(ic,1,256))return null;
 const localRanks=Math.min(totalRanks,effRanksPerNode);
 let visibleDevices=null;
 if(o.vd!==undefined){
  if(!Array.isArray(o.vd)||o.vd.length===0||o.vd.length>card.ranks)return null;
  const seenVd=new Set(),vds=[];
  for(const v of o.vd){
   if(!okInt(v,0,card.ranks-1)||seenVd.has(v))return null;
   seenVd.add(v);vds.push(v);
  }
  visibleDevices=vds;
 }
 const activeSlotsSet=new Set();
 if(visibleDevices&&visibleDevices.length>=localRanks){
  for(let r=0;r<localRanks;r++)activeSlotsSet.add(Math.floor(visibleDevices[r]/card.dies));
 }
 let ppStageBars=null;
 if(o.sb!==undefined){
  if(!Array.isArray(o.sb)||o.sb.length===0||o.sb.length>64)return null;
  const bars=[];
  for(const b of o.sb){
   if(!b||typeof b!=='object'||Array.isArray(b))return null;
   if(!okInt(b.s,0,63)||!okG(b.w)||!okG(b.kv))return null;
   if(b.rt!==undefined&&(!okG(b.rt)||b.rt<(o.pk??0)))return null;
   if(b.oom!==undefined&&(typeof b.oom!=='string'||!Object.hasOwn(DEPLOY_OOM_LABELS,b.oom)))return null;
   let anatomy=null;
   if(b.an!==undefined){
    anatomy=parseWeightAnatomyWire(b.an);
    if(!anatomy)return null;
   }
   bars.push({
    stage:b.s,
    wGiB:Number(b.w.toFixed(3)),
    kvGiB:Number(b.kv.toFixed(3)),
    rtGiB:b.rt,
    oomStatus:b.oom,
    anatomy
   });
  }
  ppStageBars=bars;
 }
 return {
  role,
  modelKey,modelName,cardId,targetModel:card.model,
  physicalSlots:card.slots,diesPerSlot:card.dies,ranksPerNode:effRanksPerNode,
  partPrefix:card.prefix,dieWord:card.dieWord,displaced:card.displaced,
  tp,pp,dp,pcp,dcp,ep:Boolean(o.ep),
  enableSharedExpertDp:Boolean(o.sd),
  enableEplb:Boolean(o.eb),
  numRedundantExperts:o.re??0,
  totalRanks,localRanks,nodeCount:Math.max(1,Math.ceil(totalRanks/effRanksPerNode)),
  instanceCount:ic,
  activePhysicalSlots:activeSlotsSet.size>0?activeSlotsSet.size:Math.ceil(localRanks/card.dies),
  visibleDevices,
  cardGiB:cg,totalDeviceGiB:o.vg,postKvGiB:o.pk,u:Number(o.u.toFixed(4)),
  weightGiB:Number(o.w.toFixed(3)),kvGiB:Number(o.kv.toFixed(3)),runtimeGiB:Number(o.rt.toFixed(3)),
  ppStageBars,weightAnatomy:ppStageBars?.[0]?.anatomy??null,
  oomStatus:oom,
  headroomOverflow:o.ho!==undefined?Boolean(o.ho):false,
  headroomRisk:o.hr!==undefined?Boolean(o.hr):oom==='headroom_risk',
  q1Blocked:o.qb!==undefined?Boolean(o.qb):false
 };
}
function parseDeployParam(raw){
 const trimmed=typeof raw==='string'?raw.trim():'';
 if(!trimmed||trimmed.length>4096||!/^[A-Za-z0-9_-]+$/.test(trimmed)||trimmed.length%4===1)return null;
 try{
  const pad=(4-(trimmed.length%4))%4;
  const bin=atob(trimmed.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat(pad));
  const bytes=new Uint8Array(bin.length);
  for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
  const txt=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  if(txt.includes('\0')||!txt.trim())return null;
  const o=JSON.parse(txt);
  if(!o||typeof o!=='object'||Array.isArray(o))return null;
  const okInt=(n,lo,hi)=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=lo&&n<=hi;
  const okBoolFlag=v=>v===0||v===1||typeof v==='boolean';
  if(o.v===1){
   const mName=DEPLOY_MODEL_NAMES[o.m];
   if(!mName)return null;
   if(o.bs!==undefined&&!okInt(o.bs,16,1024))return null;
   if(o.sm!==undefined&&o.sm!=='static'&&o.sm!=='reconcile')return null;
   if(o.pr!==undefined&&(typeof o.pr!=='string'||!DEPLOY_ALLOWED_PRECISIONS.has(o.pr)))return null;
   if(o.kd!==undefined&&(typeof o.kd!=='string'||!DEPLOY_ALLOWED_KV_DTYPES.has(o.kd)))return null;
   if(o.nz!==undefined&&o.nz!==0&&o.nz!==1&&o.nz!==2)return null;
   if(o.ml!==undefined&&!okInt(o.ml,64,1048576))return null;
   if(o.bt!==undefined&&!okInt(o.bt,1,1048576))return null;
   if(o.ms!==undefined&&!okInt(o.ms,1,65536))return null;
   if(o.cm!==undefined&&(typeof o.cm!=='string'||!DEPLOY_ALLOWED_CUDAGRAPH.has(o.cm)))return null;
   if(o.v2!==undefined&&!okBoolFlag(o.v2))return null;
   if(o.pf!==undefined&&!okInt(o.pf,1,1048576))return null;
   if(o.db!==undefined&&!okInt(o.db,1,65536))return null;
   if(o.dc!==undefined&&!okInt(o.dc,1,1048576))return null;
   if(o.vr!==undefined&&o.vr!=='v0.30.0'&&o.vr!=='v0.32.0rc'&&o.vr!=='v0.34.0'&&o.vr!=='main')return null;
   const pool=parsePoolSlice(o,o.m,mName,'single');
   if(!pool)return null;
   return {
    ...pool,
    version:1,mode:'single',
    pool,prefill:null,decode:null,
    connector:null,transferDirection:null,pdCrossBlocked:false,kvHeadMergeRatio:null,singleReqTransferMiB:null
   };
  }
  if(o.v===2){
   const mode=o.md==='pd'?'pd':(o.md==='s'?'single':null);
   const baseName=DEPLOY_MODEL_NAMES[o.m];
   if(!baseName||!mode)return null;
   const modelName=(typeof o.dn==='string'&&o.dn.trim().length>0&&o.dn.trim().length<=96)?o.dn.trim():baseName;
   if(mode==='single'){
    const pool=parsePoolSlice(o.pl,o.m,modelName,'single');
    if(!pool)return null;
    return {
     ...pool,
     version:2,mode:'single',
     pool,prefill:null,decode:null,
     connector:null,transferDirection:null,pdCrossBlocked:false,kvHeadMergeRatio:null,singleReqTransferMiB:null
    };
   }
   const prefill=parsePoolSlice(o.pf,o.m,modelName,'prefill');
   const decode=parsePoolSlice(o.dc,o.m,modelName,'decode');
   if(!prefill||!decode)return null;
   const connector=o.cn!==undefined?DEPLOY_WIRE_TO_CONNECTOR[o.cn]:'MooncakeConnectorV1';
   if(!connector)return null;
   if(o.xb!==undefined&&!okBoolFlag(o.xb))return null;
   const transferDirection=o.td==='push'?'p-push':(o.td==='pull'?'d-pull':(connector==='MooncakeLayerwiseConnector'?'p-push':'d-pull'));
   const kvHeadMergeRatio=(typeof o.mr==='number'&&Number.isFinite(o.mr)&&o.mr>0&&o.mr<=64)?o.mr:null;
   const singleReqTransferMiB=(typeof o.xm==='number'&&Number.isFinite(o.xm)&&o.xm>=0&&o.xm<=1048576)?o.xm:null;
   return {
    ...prefill,
    version:2,mode:'pd',
    pool:null,prefill,decode,
    connector,transferDirection,pdCrossBlocked:Boolean(o.xb),kvHeadMergeRatio,singleReqTransferMiB
   };
  }
  return null;
 }catch{return null;}
}

let deploySession=parseDeployParam(entry.get('deploy'));
let activeDeployPoolRole=deploySession?.mode==='pd'?(entry.get('pool')==='decode'?'decode':'prefill'):'single';
function getActiveDeployPlan(){
 if(!deploySession)return null;
 if(deploySession.mode==='pd')return activeDeployPoolRole==='decode'?deploySession.decode:deploySession.prefill;
 return deploySession.pool;
}
function isMacroLevel(){
 return level==='cluster'||level==='pd-overview';
}
const initialPlan=getActiveDeployPlan();
const requestedVendor=entry.get('vendor')==='ascend'?'ascend':entry.get('vendor')==='nvidia'?'nvidia':(initialPlan||SITE?'ascend':'nvidia');
const requestedModel=entry.get('model')||(initialPlan&&requestedVendor!=='nvidia'?initialPlan.targetModel:null);
let lastAscendModel=ASCEND_KEYS.includes(requestedModel)?requestedModel:(initialPlan?initialPlan.targetModel:'atlas-800t-a2');
let lastNvidiaModel=NVIDIA_KEYS.includes(requestedModel)?requestedModel:'dgx-h100';
let currentModel=ASCEND_KEYS.includes(requestedModel)||NVIDIA_KEYS.includes(requestedModel)
 ?requestedModel
 :(requestedVendor==='nvidia'?lastNvidiaModel:lastAscendModel);
let platform=MODELS[currentModel].vendor;
function resolveInitialLevel(){
 const rawLvl=entry.get('level')?.trim();
 if(rawLvl==='pd-overview'&&deploySession?.mode==='pd')return 'pd-overview';
 if(rawLvl==='cluster'&&deploySession?.mode==='single'&&deploySession.pool.nodeCount>1)return 'cluster';
 if(entry.has('level')&&rawLvl!==''&&rawLvl!=='cluster'&&rawLvl!=='pd-overview'){
  const n=Number(rawLvl);
  return Number.isInteger(n)&&n>=0&&n<=4?n:0;
 }
 if(!entry.has('level')&&entry.get('view')==='npu')return 3;
 if(deploySession?.mode==='pd')return 'pd-overview';
 if(deploySession?.mode==='single'&&deploySession.pool.nodeCount>1)return 'cluster';
 return initialPlan?2:0;
}
let level=resolveInitialLevel();
let pendingRearView=entry.get('rear')==='1';
let isRearView=false;
const DIE_FLOW_MODES=['off','decode','l2','interconnect'];
const DIE_FLOW_REDUCE_MOTION=Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
const reqFlow=entry.get('flow');
let dieFlowMode=(level===4&&DIE_FLOW_MODES.includes(reqFlow))?reqFlow:'off';
let dieFlowPlaying=!DIE_FLOW_REDUCE_MOTION;
let dieFlowPhase=DIE_FLOW_REDUCE_MOTION?.52:0;
let dieFlowLastTs=0;
let dieFlowEntries=[];
let dieFlowSpec=null;
const DIE_FLOW_PKT_GEO=new THREE.SphereGeometry(.0115,10,8);
const DIE_FLOW_RING_GEO=new THREE.RingGeometry(.014,.023,20);
DIE_FLOW_RING_GEO.rotateX(-Math.PI/2);
const DIE_FLOW_COLORS={weight:0xc78300,kv:0x4c65b6,act:0x087f73,comm:0x9a4b86};
const DIE_FLOW_CSS={weight:'#c78300',kv:'#4c65b6',act:'#087f73',comm:'#9a4b86'};
const DIE_FLOW_LABELS={weight:'权重',kv:'KV 状态',act:'激活 / 核内计算',comm:'片间 / 互联'};
let spread=initialPlan?.78:.65,
 templates={},
 templateLru=[],
 cabinet,
 server,
 focused,
 selection=null,
 parts=[],
 pickables=[],
 hoveredPart=null,
 animation=null,
 down=null,
 ready=false,
 doorOpen=false,
 doorAngle=0,
 cabinetDoor=null,
 showCallouts=true,
 activeCallouts=[];
if(initialPlan){
 $('#spread').value='0.78';
 $('#amount').textContent='78%';
}

let renderRequest=0,doorMotion=null,modelLoadSeq=0,hasLoadedOnce=false,viewerDisposed=false;
function invalidate(shadows=false){
 if(viewerDisposed)return;
 if(shadows)renderer.shadowMap.needsUpdate=true;
 if(!renderRequest&&!document.hidden)renderRequest=requestAnimationFrame(draw);
}
const onControlsChange=()=>invalidate();
const onVisibilityChange=()=>{
 if(document.hidden){dieFlowLastTs=0;macroAnimLastTs=0;cancelAnimationFrame(renderRequest);renderRequest=0;}
 else invalidate();
};
controls.addEventListener('change',onControlsChange);
document.addEventListener('visibilitychange',onVisibilityChange,{signal});

// Populate 4-model switcher cards for active platform (Ascend or NVIDIA)
const modelGrid=$('#modelgrid');
let renderedGridPlatform=null;
function renderModelGrid(vendorKey){
 if(renderedGridPlatform===vendorKey)return;
 renderedGridPlatform=vendorKey;
 modelGrid.replaceChildren();
 const keys=vendorKey==='nvidia'?NVIDIA_KEYS:ASCEND_KEYS;
 $('#modelpickerlabel').textContent=vendorKey==='nvidia'
  ?'NVIDIA 硬件谱系 · 选择机型对照形态与架构'
  :'昇腾硬件谱系 · 选择机型对照形态与架构';
 for(const keyName of keys){
  const m=MODELS[keyName];
  const btn=document.createElement('button');
  btn.type='button';
  btn.dataset.modelKey=keyName;
  btn.innerHTML=`<b>${m.short}</b><small>${m.tag}</small>`;
  btn.onclick=()=>{if(isMacroLevel())level=2;loadModel(keyName);};
  modelGrid.append(btn);
 }
}
renderModelGrid(platform);

const doorButton=document.createElement('button');
doorButton.id='door';
doorButton.textContent='打开柜门';
$('.viewtools').prepend(doorButton);
doorButton.onclick=()=>{
 doorOpen=!doorOpen;
 doorMotion={from:doorAngle,start:performance.now()};
 invalidate(true);
 doorButton.textContent=doorOpen?'合上柜门':'打开柜门';
 doorButton.setAttribute('aria-expanded',String(doorOpen));
};

const fit={
 0:{pos:[24.5,21.5,35.5],target:[0,9.2,0]},
 1:{pos:[12.2,10.8,17.2],target:[0,1.2,0]},
 2:{pos:[12.4,15.8,17.8],target:[0,2.2,0]},
 3:{pos:[2.65,2.75,3.85],target:[0,.38,0]},
 4:{pos:[1.12,1.42,1.58],target:[0,.34,-.02]}
};

function updateShadowFrustum(target){
 const span=isMacroLevel()?(deployMacro?.cameraPose?.shadowSpan||22):([19,6.8,8.5,2.1,1.15][level]||8);
 if(opts.embedded){
  // One cached shadow map for the isolated GLB. Orbiting only moves the camera.
  renderer.shadowMap.enabled=key.castShadow=level===2&&isDeployOverlayActive();
  if(key.castShadow){
   const c=key.shadow.camera;
   c.left=c.bottom=-3.8;
   c.right=c.top=3.8;
   c.near=4;c.far=25;
   c.updateProjectionMatrix();
   renderer.shadowMap.needsUpdate=true;
  }
 }
 key.target.position.copy(target);
 key.target.updateMatrixWorld();
 key.position.set(target.x-span*.55,target.y+span*1.35,target.z+span*.82);
 syncContactAo();
}

// Embedded board view isolates an existing subassembly in the loaded hardware
// scene. Keep the GLB's coordinate system, slots and selection targets intact.
const isolatedSiblings=new Map();
function isolateBoard(){
 for(const [obj,visible] of isolatedSiblings)obj.visible=visible;
 isolatedSiblings.clear();
 if(!opts.embedded||level!==2||!isDeployOverlayActive())return;
 let part=parts.find(o=>o.userData.kind==='board');
 while(part?.parent&&part!==server){
  for(const sibling of part.parent.children){
   if(sibling===part)continue;
   isolatedSiblings.set(sibling,sibling.visible);
   sibling.visible=false;
  }
  part=part.parent;
 }
}

function frame(reset=true,keepDirection=false){
 invalidate(true);
 const p=MODELS[currentModel];
 const viewW=$('#stage')?.clientWidth||window.innerWidth;
 let target,pos,nearPlane=0.45,farPlane=120;
 if(isMacroLevel()&&deployMacro?.cameraPose){
  const mp=deployMacro.cameraPose;
  target=mp.target.clone();
  pos=mp.pos.clone();
  nearPlane=mp.near||0.6;
  farPlane=mp.far||165;
  if(!SITE&&viewW>900)target.x+=level==='pd-overview'?1.8:2.4;
 }else{
  const f=fit[level]||fit[0];
  target=new THREE.Vector3(...f.target);
  pos=new THREE.Vector3(...f.pos);
  if(level===1){
   target.y=p.height*.5+.2;
   if(p.u>=8)pos.multiplyScalar(1.16);
   else if(p.u<=1)pos.multiplyScalar(.92);
  }else if(level===2){
   target.y=Math.max(1.5,p.height*.62+.9);
   if(p.u>=8)pos.multiplyScalar(1.18);
   else if(p.u<=1)pos.multiplyScalar(.94);
   if(isDeployOverlayActive()){
    pos.y+=1.4;
    if(viewW>850){
     const liftY=p.u>=8?1.15:0.5;
     target.y+=liftY;
     pos.y+=liftY;
    }
   }
  }else if((level===3||level===4)&&focused){
   const bounds=new THREE.Box3().setFromObject(focused),
    size=bounds.getSize(new THREE.Vector3()),
    extent=Math.max(size.x,size.y,size.z);
   bounds.getCenter(target);
   if(level===4){
    const isPcie=p.file==='atlas-800-3000'||p.file==='h100-nvl-pcie';
    const isSxm=p.file==='dgx-h100'||p.file==='dgx-b200';
    target.set(0,.33,isPcie?-.08:isSxm?.04:-.02);
    const dist=isPcie?2.58:isSxm?2.28:1.95;
    pos.copy(target).add(new THREE.Vector3(.72,1.08,1.22).normalize().multiplyScalar(dist));
   }else{
    pos.copy(target).add(new THREE.Vector3(1,1.08,1.48).normalize().multiplyScalar(Math.max(2.6,extent*2.85)));
   }
   if(!SITE&&level===3)target.x+=extent*.24;
  }else if(!SITE&&viewW>900){
   target.x+=level===0?2.6:1.5;
  }
  [nearPlane,farPlane]=[[0.8,130],[0.45,75],[0.45,85],[0.12,28],[0.05,15]][level]||[0.3,120];
 }
 if(opts.embedded){
  const ratio=viewW/Math.max(1,$('#stage').clientHeight);
  const board=level===2&&isDeployOverlayActive()&&parts.find(o=>o.userData.kind==='board');
  camera.fov=board?14:34;
  if(board){
   const pci=p.file==='atlas-800-3000';
   const direction=keepDirection?camera.position.clone().sub(controls.target):new THREE.Vector3(.32,pci?.98:.82,1);
   const pose=boardPose(board,deployColEntries,deploymentLayer,viewW,$('#stage').clientHeight,direction,camera.fov);
   if(pose){target.copy(pose.target);pos.copy(pose.pos);}
  }else pos.sub(target).multiplyScalar(Math.max(.94,1.47/ratio)).add(target);
 }else if(viewW<900)pos.sub(target).multiplyScalar(1.14).add(target);
 camera.near=nearPlane;
 camera.far=farPlane;
 camera.updateProjectionMatrix();
 updateShadowFrustum(target);
 if(reset){
  isRearView=false;
  if(isMacroLevel()||level<=2){
   const rv=$('#rearview');
   if(rv){rv.setAttribute('aria-pressed','false');rv.classList.remove('active');}
  }
  animation={from:camera.position.clone(),to:pos,fromT:controls.target.clone(),toT:target,start:performance.now()};
 }
}

function configure(o,castMajorOnly=false){
 o.traverse(n=>{
  if(n.isMesh){
   n.receiveShadow=true;
   if(castMajorOnly&&n.geometry){
    if(!n.geometry.boundingBox)n.geometry.computeBoundingBox();
    const bb=n.geometry.boundingBox;
    const sx=bb.max.x-bb.min.x,sy=bb.max.y-bb.min.y,sz=bb.max.z-bb.min.z;
    n.castShadow=Math.max(sx,sy,sz)>0.14&&Math.min(sx,sy,sz)>0.014;
   }else{
    n.castShadow=true;
   }
   if(n.material)n.material.side=THREE.DoubleSide;
  }
  if(n.userData.kind){
   n.userData.home=n.position.clone();
   n.userData.homeRotX=n.rotation.x;
  }
 });
 return o;
}

const RACK_KEEP_KINDS=new Set(['lid','psu','network','drives']);
function pruneShell(o,keepNvswitch=false){
 for(const child of [...o.children]){
  const k=child.userData.kind;
  if(k&&!RACK_KEEP_KINDS.has(k)&&!(keepNvswitch&&k==='nvswitch'))o.remove(child);
  else pruneShell(child,keepNvswitch);
 }
 return o;
}

function disposeGroup(g,forceAll=false){
 const seenGeo=new Set(),seenMat=new Set(),sharedTex=new Set(PROCEDURAL_TEXTURES);
 g.traverse(o=>{
  if((forceAll||o.userData?.ownGeo)&&o.geometry&&!seenGeo.has(o.geometry)){
   seenGeo.add(o.geometry);
   o.geometry.dispose();
  }
  if(forceAll||o.userData?.ownMat){
   const mats=Array.isArray(o.material)?o.material:[o.material];
   for(const m of mats){
    if(!m||seenMat.has(m))continue;
    seenMat.add(m);
    if(forceAll){
     for(const k of ['map','bumpMap','roughnessMap','metalnessMap','normalMap','emissiveMap']){
      if(m[k]&&!sharedTex.has(m[k]))m[k].dispose?.();
     }
    }
    m.dispose();
   }
  }
  if(o.isInstancedMesh)o.dispose?.();
 });
 g.clear();
}

const RACK_MATS={
 dark:new THREE.MeshStandardMaterial({color:'#1c2622',roughness:.62,metalness:.16}),
 sage:new THREE.MeshStandardMaterial({color:'#43594c',roughness:.64,metalness:.16}),
 silver:new THREE.MeshStandardMaterial({color:'#8c9388',roughness:.45,metalness:.38}),
 portDark:new THREE.MeshStandardMaterial({color:'#0e1513',roughness:.72}),
 copper:new THREE.MeshStandardMaterial({color:'#9b573b',roughness:.42,metalness:.52}),
 slate:new THREE.MeshStandardMaterial({color:'#416876',roughness:.48,metalness:.25}),
 led:new THREE.MeshStandardMaterial({color:'#859d67',roughness:.5}),
 champagne:new THREE.MeshStandardMaterial({color:'#8b7b48',roughness:.44,metalness:.36}),
 vermilion:new THREE.MeshStandardMaterial({color:'#8a3023',roughness:.46,metalness:.22})
};
const UNIT_BOX=new THREE.BoxGeometry(1,1,1);
const GUIDE_DOT_GEO=new THREE.SphereGeometry(.038,8,8);
const GUIDE_DOT_MAT=new THREE.MeshBasicMaterial({color:'#8b6a47'});
const GUIDE_LINE_MAT=new THREE.LineDashedMaterial({color:'#6c7f72',dashSize:.14,gapSize:.10,transparent:true,opacity:.68});
const DEPLOY_PORT_GEO=new THREE.SphereGeometry(.034,10,10);
const DEPLOY_MATS={
 reserve:new THREE.MeshStandardMaterial({color:'#c5c7cd',roughness:.55,metalness:.18}),
 weight:new THREE.MeshStandardMaterial({color:opts.embedded?'#d28b12':'#c78300',roughness:.44,metalness:.14}),
 kv:new THREE.MeshStandardMaterial({color:opts.embedded?'#456ee2':'#4c65b6',roughness:.46,metalness:.12}),
 runtime:new THREE.MeshStandardMaterial({color:opts.embedded?'#069b88':'#9a4b86',roughness:.48,metalness:.12}),
 oom:new THREE.MeshStandardMaterial({color:'#b54237',roughness:.40,metalness:.10,emissive:'#3d100c'}),
 pedestal:new THREE.MeshStandardMaterial({color:'#efe6cc',roughness:.52,metalness:.18,emissive:'#261906'}),
 pedestalSelected:new THREE.MeshStandardMaterial({color:'#ffe5d8',roughness:.38,metalness:.20,emissive:'#6e220c'}),
 pedestalIdle:new THREE.MeshStandardMaterial({color:'#d8dbd2',roughness:.82,metalness:.06,transparent:true,opacity:.72}),
 uCollar:new THREE.MeshStandardMaterial({color:'#17211f',roughness:.55,metalness:.20}),
 outerFrame:new THREE.LineBasicMaterial({color:'#8a928f',transparent:true,opacity:.44}),
 selectedFrame:new THREE.LineBasicMaterial({color:'#e85b32',transparent:true,opacity:1}),
 uFrame:new THREE.LineDashedMaterial({color:'#66716d',dashSize:.045,gapSize:.035,transparent:true,opacity:.90}),
 oomFrame:new THREE.LineBasicMaterial({color:'#b54237',transparent:true,opacity:.96}),
 tpArc:new THREE.MeshStandardMaterial({color:'#087f73',roughness:.34,metalness:.18,emissive:'#043832'}),
 ppArc:new THREE.MeshStandardMaterial({color:'#9a4b86',roughness:.38,metalness:.16,emissive:'#2c1125'}),
 dpArc:new THREE.MeshStandardMaterial({color:'#5b75a6',roughness:.36,metalness:.16,emissive:'#16233b'}),
 leaderDash:new THREE.LineDashedMaterial({color:'#6b533b',dashSize:.065,gapSize:.045,transparent:true,opacity:.92}),
 leaderPort:new THREE.MeshBasicMaterial({color:'#a9553e'}),
 tpPort:new THREE.MeshBasicMaterial({color:'#087f73'})
};
const _tmpM4=new THREE.Matrix4(),_tmpPos=new THREE.Vector3(),_tmpQuat=new THREE.Quaternion(),_tmpScl=new THREE.Vector3();
const _tubePt=new THREE.Vector3(),_idleTint=new THREE.Color('#cfd3cb');
const TUBE_SEGS=22,TUBE_RADIAL=6;
function updateTubeGeoInPlace(geom,curve,radius){
 const frames=curve.computeFrenetFrames(TUBE_SEGS,false);
 const posAttr=geom.getAttribute('position'),normAttr=geom.getAttribute('normal');
 const pa=posAttr.array,na=normAttr.array;
 let idx=0;
 for(let i=0;i<=TUBE_SEGS;i++){
  curve.getPointAt(i/TUBE_SEGS,_tubePt);
  const N=frames.normals[i],B=frames.binormals[i];
  for(let j=0;j<=TUBE_RADIAL;j++){
   const v=(j/TUBE_RADIAL)*Math.PI*2,cv=-Math.cos(v),sv=Math.sin(v);
   const nx=cv*N.x+sv*B.x,ny=cv*N.y+sv*B.y,nz=cv*N.z+sv*B.z;
   const len=Math.hypot(nx,ny,nz)||1,ux=nx/len,uy=ny/len,uz=nz/len;
   na[idx]=ux;na[idx+1]=uy;na[idx+2]=uz;
   pa[idx]=_tubePt.x+radius*ux;pa[idx+1]=_tubePt.y+radius*uy;pa[idx+2]=_tubePt.z+radius*uz;
   idx+=3;
  }
 }
 posAttr.needsUpdate=true;
 normAttr.needsUpdate=true;
 geom.computeBoundingSphere();
}

function addInstancedBoxes(parent,mat,specs,castShadow=false){
 if(!specs.length)return;
 const im=new THREE.InstancedMesh(UNIT_BOX,mat,specs.length);
 im.castShadow=castShadow;
 im.receiveShadow=true;
 for(let i=0;i<specs.length;i++){
  const [px,py,pz,sx,sy,sz]=specs[i];
  _tmpPos.set(px,py,pz);
  _tmpScl.set(sx,sy,sz);
  _tmpM4.compose(_tmpPos,_tmpQuat,_tmpScl);
  im.setMatrixAt(i,_tmpM4);
 }
 im.instanceMatrix.needsUpdate=true;
 im.userData.ownGeo=false;
 im.userData.ownMat=false;
 parent.add(im);
}

function addDisposableMesh(parent,geom,mat,pos,rot){
 const m=new THREE.Mesh(geom,mat);
 if(pos)m.position.set(...pos);
 if(rot)m.rotation.set(...rot);
 m.castShadow=true;
 m.receiveShadow=true;
 m.userData.ownGeo=true;
 m.userData.ownMat=false;
 parent.add(m);
 return m;
}

const PROCEDURAL_TEXTURES=[];
function createSurfaceTextures(){
 const make=(size,drawFn,repX=1,repY=1)=>{
  const c=document.createElement('canvas');
  c.width=c.height=size;
  const ctx=c.getContext('2d');
  if(!ctx)return null;
  drawFn(ctx,size);
  const tex=new THREE.CanvasTexture(c);
  tex.wrapS=tex.wrapT=THREE.RepeatWrapping;
  tex.repeat.set(repX,repY);
  tex.needsUpdate=true;
  PROCEDURAL_TEXTURES.push(tex);
  return tex;
 };
 const pcbBump=make(256,(ctx,s)=>{
  ctx.fillStyle='#787878';ctx.fillRect(0,0,s,s);
  ctx.strokeStyle='#b4b4b4';ctx.lineWidth=1.5;
  for(let i=8;i<s;i+=12){
   ctx.beginPath();ctx.moveTo(0,i);ctx.lineTo(s*0.42,i);ctx.lineTo(s*0.52,i+6);ctx.lineTo(s,i+6);ctx.stroke();
  }
  ctx.strokeStyle='#989898';ctx.lineWidth=1;
  for(let x=14;x<s;x+=24){
   ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,s);ctx.stroke();
  }
  ctx.fillStyle='#d4d4d4';
  for(let y=12;y<s;y+=24)for(let x=14;x<s;x+=24){
   ctx.beginPath();ctx.arc(x,y,2.2,0,Math.PI*2);ctx.fill();
  }
 },2.2,2.2);
 const brushed=make(256,(ctx,s)=>{
  ctx.fillStyle='#808080';ctx.fillRect(0,0,s,s);
  for(let y=0;y<s;y+=2){
   const v=116+((y*37)%28);
   ctx.fillStyle=`rgb(${v},${v},${v})`;
   ctx.fillRect(0,y,s,1.5);
  }
 },1.8,1.8);
 const silicon=make(256,(ctx,s)=>{
  ctx.fillStyle='#7a7a7a';ctx.fillRect(0,0,s,s);
  ctx.strokeStyle='#adadad';ctx.lineWidth=1;
  for(let i=0;i<s;i+=16){
   ctx.beginPath();ctx.moveTo(i,0);ctx.lineTo(i,s);ctx.stroke();
   ctx.beginPath();ctx.moveTo(0,i);ctx.lineTo(s,i);ctx.stroke();
  }
  ctx.fillStyle='#909090';
  for(let y=4;y<s;y+=16)for(let x=4;x<s;x+=16)ctx.fillRect(x,y,8,8);
 },3.2,3.2);
 const powder=make(128,(ctx,s)=>{
  ctx.fillStyle='#808080';ctx.fillRect(0,0,s,s);
  for(let y=0;y<s;y+=2)for(let x=0;x<s;x+=2){
   const v=120+(((x*19+y*31)^((x+y)*7))&15);
   ctx.fillStyle=`rgb(${v},${v},${v})`;
   ctx.fillRect(x,y,2,2);
  }
 },3.0,3.0);
 return {pcbBump,brushed,silicon,powder};
}
const SURFACE_TEX=createSurfaceTextures();

function ensureBoxUVs(geom){
 if(!geom||geom.attributes.uv||!geom.attributes.position||!geom.attributes.normal)return;
 const pos=geom.attributes.position,nrm=geom.attributes.normal;
 const uv=new Float32Array(pos.count*2);
 for(let i=0;i<pos.count;i++){
  const x=pos.getX(i),y=pos.getY(i),z=pos.getZ(i);
  const ax=Math.abs(nrm.getX(i)),ay=Math.abs(nrm.getY(i)),az=Math.abs(nrm.getZ(i));
  if(ay>=ax&&ay>=az){uv[i*2]=x;uv[i*2+1]=z;}
  else if(ax>=az){uv[i*2]=z;uv[i*2+1]=y;}
  else{uv[i*2]=x;uv[i*2+1]=y;}
 }
 geom.setAttribute('uv',new THREE.BufferAttribute(uv,2));
}

function enhanceTemplateMaterials(rootObj){
 const seenMats=new Set();
 rootObj.traverse(o=>{
  if(!o.isMesh)return;
  ensureBoxUVs(o.geometry);
  const mats=Array.isArray(o.material)?o.material:[o.material];
  for(const m of mats){
   if(!m||seenMats.has(m)||!m.isMeshStandardMaterial)continue;
   seenMats.add(m);
   const n=(m.name||'').toLowerCase();
   if(n.includes('pcb')&&SURFACE_TEX.pcbBump){
    m.bumpMap=SURFACE_TEX.pcbBump;m.bumpScale=0.008;
   }else if((n.includes('silver')||n.includes('copper')||n.includes('contacts'))&&SURFACE_TEX.brushed){
    m.bumpMap=SURFACE_TEX.brushed;m.bumpScale=0.004;
   }else if(n.includes('silicon')&&SURFACE_TEX.silicon){
    m.bumpMap=SURFACE_TEX.silicon;m.bumpScale=0.005;
   }else if((n.includes('lid')||n.includes('charcoal'))&&SURFACE_TEX.powder){
    m.bumpMap=SURFACE_TEX.powder;m.bumpScale=0.003;
   }
   m.needsUpdate=true;
  }
 });
}

function buildRackAccessories(p){
 const acc=new THREE.Group();
 const bDark=[],bSage=[],bSilver=[],bPort=[],bCopper=[],bSlate=[],bLed=[],bChamp=[];
 const addCable=(pts,radius,mat)=>{
  const curve=new THREE.CatmullRomCurve3(pts.map(([x,y,z])=>new THREE.Vector3(x,y,z)));
  addDisposableMesh(acc,new THREE.TubeGeometry(curve,14,radius,7,false),mat);
 };
 const rearZByFile={
  'atlas-800t-a2':-4.23,'atlas-800i-a3':-4.50,'atlas-800-3000':-4.05,'ascend-950dt':-4.28,
  'dgx-h100':-4.60,'dgx-b200':-4.60,'gb200-nvl72':-4.26,'h100-nvl-pcie':-4.20
 };
 const rz=rearZByFile[p.file]||-4.30;

 if(p.file==='gb200-nvl72'){
  for(let j=0;j<9;j++){
   const sy=6.62+j*0.52;
   (j%2?bDark:bSage).push([0,sy,0,4.78,.42,8.4]);
   bChamp.push([0,sy,4.28,5.02,.40,.04]);
   bPort.push([0,sy,4.315,3.60,.10,.02]);
   bLed.push([2.18,sy,4.315,.10,.10,.02]);
  }
  bSilver.push([-0.62,8.42,-4.48,2.60,15.3,.36]);
  addDisposableMesh(acc,new THREE.CylinderGeometry(.09,.09,16.2,12),RACK_MATS.vermilion,[-2.24,8.6,-4.52]);
  addDisposableMesh(acc,new THREE.CylinderGeometry(.09,.09,16.2,12),RACK_MATS.slate,[-1.98,8.6,-4.52]);
  // Blind-mate liquid cooling branches + rear DC busbar jumpers per 1U compute tray
  for(let i=0;i<p.slots;i++){
   const ty=i<10?0.75+i*0.56:11.45+(i-10)*0.56;
   addCable([[-2.09,ty+0.22,rz],[-2.18,ty+0.22,rz-0.14],[-2.24,ty+0.22,-4.52]],0.024,RACK_MATS.vermilion);
   addCable([[-1.97,ty+0.22,rz],[-1.98,ty+0.22,rz-0.14],[-1.98,ty+0.22,-4.52]],0.024,RACK_MATS.slate);
   if(i%2===0){
    addCable([[1.58,ty+0.22,rz],[2.24,ty+0.20,-4.58],[2.68,ty+0.22,-4.71]],0.026,RACK_MATS.dark);
   }
  }
 }else{
  const stackTop=0.75+p.slots*p.u*0.4445;
  for(let y=stackTop+0.44;y<16.85;y+=0.889){
   bDark.push([0,y,4.34,5.02,.82,.04]);
   bSilver.push([0,y,4.375,4.42,.05,.02]);
  }
  // Structured rear PSU -> dual vertical PDU power cords & Optical -> side fiber trunks
  const netYOff=p.file==='atlas-800i-a3'?1.52:p.file==='dgx-h100'?1.32:p.file==='dgx-b200'?1.42:p.file==='h100-nvl-pcie'?0.29:(p.u<=2?0.26:0.79);
  const psuYOff=p.u<=2?0.28:0.36;
  for(let i=0;i<p.slots;i++){
   const ty=0.75+i*p.u*0.4445;
   const py=ty+psuYOff,ny=ty+netYOff;
   // Dual redundant power jumper cords into left & right metered PDUs (x = ±2.72, z = -4.71)
   const leftPsuX=p.file==='atlas-800-3000'?1.18:p.file==='h100-nvl-pcie'?0.52:-1.42;
   const rightPsuX=p.file==='atlas-800-3000'?1.82:p.file==='h100-nvl-pcie'?1.62:1.42;
   if(p.file!=='atlas-800-3000'){
    addCable([[leftPsuX,py,rz-0.02],[leftPsuX-0.38,py-0.04,rz-0.34],[-2.34,py-0.06,-4.62],[-2.68,py,-4.71]],0.032,RACK_MATS.dark);
   }
   addCable([[rightPsuX,py,rz-0.02],[rightPsuX+0.34,py-0.04,rz-0.34],[2.34,py-0.06,-4.62],[2.68,py,-4.71]],0.032,RACK_MATS.dark);
   // Optical / RoCE fiber patch bundles sweeping cleanly to left/right vertical fiber raceways (x = ±2.56, z = -4.46)
   if(p.file==='h100-nvl-pcie'){
    // ConnectX-7 4-port QSFP bank sits on left rear (x = -1.62..-0.54, y = +0.29); route both bundles into left raceway (-2.56) clear of right-hand PSUs
    addCable([[-1.62,ny,rz-0.02],[-2.02,ny+0.04,rz-0.24],[-2.42,ny+0.18,-4.46],[-2.56,Math.min(17.1,ny+0.64),-4.46]],0.028,RACK_MATS.copper);
    addCable([[-0.54,ny,rz-0.02],[-1.36,ny-0.05,rz-0.32],[-2.36,ny+0.08,-4.48],[-2.56,Math.min(17.1,ny+0.52),-4.46]],0.028,RACK_MATS.slate);
   }else{
    const fiberL=p.file==='atlas-800-3000'?-0.52:-1.24;
    const fiberR=p.file==='atlas-800-3000'?-0.10:1.08;
    addCable([[fiberL,ny,rz-0.04],[fiberL-0.45,ny+0.08,rz-0.30],[-2.42,ny+0.22,-4.48],[-2.56,Math.min(17.1,ny+0.68),-4.46]],0.028,RACK_MATS.copper);
    if(p.u>=4){
     addCable([[fiberR,ny,rz-0.04],[fiberR+0.45,ny+0.08,rz-0.30],[2.42,ny+0.22,-4.48],[2.56,Math.min(17.1,ny+0.68),-4.46]],0.028,RACK_MATS.slate);
    }
   }
  }
 }

 for(let i=0;i<2;i++){
  const sy=17.45+i*0.82;
  (i===0?bSage:bDark).push([0,sy,1.22,4.62,.40,6.1]);
  bSilver.push([0,sy,4.34,5.06,.40,.04]);
  for(let j=0;j<16;j++){
   const px=-2.05+j*0.273;
   bSilver.push([px,sy,4.38,.20,.14,.04]);
   bPort.push([px,sy,4.41,.15,.08,.02]);
   (j%2?bCopper:bSlate).push([px+.08,sy,4.435,.025,.08,.03]);
   if(j%3===0)bLed.push([px-.07,sy+.105,4.41,.03,.03,.016]);
  }
  for(const side of [-1,1]){
   const curve=new THREE.CatmullRomCurve3([
    new THREE.Vector3(side*1.45,sy,-1.95),
    new THREE.Vector3(side*2.15,sy-.18,-3.35),
    new THREE.Vector3(side*2.58,sy-.85,-4.42)
   ]);
   addDisposableMesh(acc,new THREE.TubeGeometry(curve,14,.038,8,false),side<0?RACK_MATS.copper:RACK_MATS.slate);
  }
 }
 addInstancedBoxes(acc,RACK_MATS.dark,bDark,true);
 addInstancedBoxes(acc,RACK_MATS.sage,bSage,true);
 addInstancedBoxes(acc,RACK_MATS.silver,bSilver,false);
 addInstancedBoxes(acc,RACK_MATS.portDark,bPort,false);
 addInstancedBoxes(acc,RACK_MATS.copper,bCopper,false);
 addInstancedBoxes(acc,RACK_MATS.slate,bSlate,false);
 addInstancedBoxes(acc,RACK_MATS.led,bLed,false);
 addInstancedBoxes(acc,RACK_MATS.champagne,bChamp,false);
 return acc;
}

function collect(){
 parts=[];
 server.traverse(o=>{
  if(o.userData.kind&&!['cooler','ihs','lid','memory'].includes(o.userData.kind))parts.push(o);
 });
 pickables=[];
 server.traverse(o=>{if(o.isMesh)pickables.push(o);});
}

function clearHover(){
 if(hoveredPart){
  hoveredPart.traverse(o=>{
   if(o.isMesh&&o.userData.origEmissive!==undefined){
    const targetHex=o.userData.deployEmissive!==undefined?o.userData.deployEmissive:o.userData.origEmissive;
    o.material.emissive?.setHex(targetHex);
   }
  });
  hoveredPart=null;
 }
 renderer.domElement.style.cursor='';
 $('#hover-pill').hidden=true;
}

function setHover(part,clientX,clientY){
 if(hoveredPart!==part){
  clearHover();
  hoveredPart=part;
  if(part){
   part.traverse(o=>{
    if(o.isMesh&&o.material?.emissive){
     if(o.userData.origEmissive===undefined){
      o.material=o.material.clone();
      o.userData.origEmissive=o.material.emissive.getHex();
      o.userData.ownMat=true;
      o.userData.ownGeo=false;
     }
     o.material.emissive.setHex(0x1f362a);
    }
   });
   invalidate();
  }
 }
 const pill=$('#hover-pill');
 if(part){
  renderer.domElement.style.cursor='pointer';
  const rect=$('#stage').getBoundingClientRect();
  pill.textContent=`${part.userData.label} · 点击观察`;
  pill.style.left=`${clientX-rect.left}px`;
  pill.style.top=`${clientY-rect.top}px`;
  pill.hidden=false;
 }
}

const GUIDE_KINDS=new Set(['host','board','cooling','nvswitch','fans','drives','network','psu','bus']);
let guideDotsMesh=null,guideLinesObj=null;
function rebuildGuides(){
 if(level!==2||spread<.04||!server){
  if(guideDotsMesh)guideDotsMesh.visible=false;
  if(guideLinesObj)guideLinesObj.visible=false;
  return;
 }
 if(!guideDotsMesh){
  guideDotsMesh=new THREE.InstancedMesh(GUIDE_DOT_GEO,GUIDE_DOT_MAT,24);
  guideDotsMesh.castShadow=false;
  guideDotsMesh.receiveShadow=false;
  guideRoot.add(guideDotsMesh);
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(new Float32Array(24*6),3));
  guideLinesObj=new THREE.LineSegments(g,GUIDE_LINE_MAT);
  guideLinesObj.frustumCulled=false;
  guideRoot.add(guideLinesObj);
 }
 server.updateMatrixWorld(true);
 const posAttr=guideLinesObj.geometry.getAttribute('position');
 const arr=posAttr.array;
 let count=0;
 _tmpScl.set(1,1,1);
 for(const part of parts){
  if(!GUIDE_KINDS.has(part.userData.kind)||count>=24)continue;
  const u=part.userData,h=u.home;
  if(!h||(!(u.explodeZ||0)&&!(u.explodeY||0)))continue;
  const parentWorld=part.parent.matrixWorld;
  const pHome=h.clone().applyMatrix4(parentWorld);
  const pCur=part.position.clone().applyMatrix4(parentWorld);
  if(pHome.distanceTo(pCur)<.08)continue;
  const base=count*6;
  arr[base]=pHome.x;arr[base+1]=pHome.y;arr[base+2]=pHome.z;
  arr[base+3]=pCur.x;arr[base+4]=pCur.y;arr[base+5]=pCur.z;
  _tmpM4.compose(pHome,_tmpQuat,_tmpScl);
  guideDotsMesh.setMatrixAt(count,_tmpM4);
  count++;
 }
 guideDotsMesh.count=count;
 guideDotsMesh.visible=count>0;
 guideLinesObj.visible=count>0;
 if(count>0){
  guideDotsMesh.instanceMatrix.needsUpdate=true;
  posAttr.needsUpdate=true;
  guideLinesObj.geometry.setDrawRange(0,count*2);
  guideLinesObj.computeLineDistances();
 }
}

let deployColEntries=[],deployArcEntries=[],deployRearExits=[],activeDeployPartSet=new Set(),deployPickables=[],selectedDeployRank=null;
let deploymentLayer=opts.embedded?'placement':'all';
let selectedDeployNode=(()=>{
 const p=getActiveDeployPlan();
 if(!p)return 0;
 const rawRank=entry.get('rank');
 if(rawRank&&/^\d{1,4}$/.test(rawRank)&&Number(rawRank)<p.totalRanks){
  selectedDeployRank=Number(rawRank);
  return Math.floor(selectedDeployRank/p.ranksPerNode);
 }
 const n=Number(entry.get('node'));
 return Number.isInteger(n)&&n>=0&&n<p.nodeCount?n:0;
})();
const deployMacro=createDeployMacroController({
 embedded:opts.embedded,
 scene,
 camera,
 MODELS,
 pruneShell,
 configure,
 disposeGroup,
 onDrillNode:n=>enterDeployClusterNode(n),
 onDrillPool:role=>enterDeployPoolSingleNode(role,0),
 getStageEl:()=>$('#stage'),
 getBannerEl:()=>$('#deploy-banner'),
 getLabelsRoot:()=>$('#deploy-labels'),
 getLabelsTags:()=>$('#deploy-label-tags'),
 getLabelsLines:()=>$('#deploy-label-lines'),
});
let macroAnimLastTs=0,deployShardStyleEl=null;
function ensureDeployShardStyles(){
 if(deployShardStyleEl?.isConnected)return;
 const st=document.createElement('style');
 st.id='deploy-shard-style';
 st.textContent=`
.deploy-rank-tag{pointer-events:auto;cursor:pointer}
.deploy-rank-tag:hover{border-color:var(--signal,#E04F26);transform:translate(-50%,-105%)}
.deploy-rank-tag.is-selected{background:var(--signal,#E04F26)!important;border-color:var(--signal,#E04F26)!important;color:#fff!important;z-index:4;box-shadow:0 4px 12px rgba(224,79,38,.28)}
.deploy-roce-tag{position:absolute;padding:2px 7px;border-radius:4px;background:rgba(252,251,249,.95);border:1px dashed rgba(17,19,21,.28);color:#111315;font:600 10.5px/1.35 var(--mono,"JetBrains Mono",monospace);font-variant-numeric:tabular-nums;white-space:nowrap;transform:translate(-50%,-100%);box-shadow:0 2px 8px rgba(17,19,21,.08);pointer-events:none}
.deploy-roce-tag.is-pp{border-color:#8F3AB8;color:#6E2691;background:#F5ECFA}
.deploy-roce-tag.is-ep,.deploy-roce-tag.is-tp,.deploy-roce-tag.is-pd{border-color:#0B877D;color:#08665E;background:#E6F5F3}
.deploy-roce-tag.is-dp{border-color:#3658D8;color:#233FA8;background:#EBEEF9}
.deploy-roce-tag.is-oom{border-color:#C92A2A;color:#991B1B;background:#FCECEC;border-style:solid}
.deploy-macro-tag{position:absolute;display:inline-flex;align-items:center;gap:5px;padding:4px 9px;border-radius:6px;background:rgba(252,251,249,.96);border:1px solid rgba(17,19,21,.18);color:#111315;font:500 11px/1.35 var(--journey-font-sans);white-space:nowrap;transform:translate(-50%,-100%);box-shadow:0 4px 14px rgba(17,19,21,.09);pointer-events:auto;cursor:pointer;transition:border-color .14s,transform .14s,box-shadow .14s}
.deploy-macro-tag:hover,.deploy-macro-tag.is-hover{border-color:#E04F26;transform:translate(-50%,-106%);box-shadow:0 6px 18px rgba(224,79,38,.18);z-index:5}
.deploy-macro-tag b{font-weight:700;color:#111315}
.deploy-macro-tag span{color:#4E555E}
.deploy-macro-tag small{font-family:var(--mono,"JetBrains Mono",monospace);font-size:10.5px;color:#0B877D;font-weight:600;font-variant-numeric:tabular-nums}
.deploy-macro-tag.is-oom{border-color:#C92A2A;background:#FCECEC}
.deploy-macro-tag.is-oom small{color:#C92A2A}
.deploy-macro-tag.is-warn{border-color:#C07A10;background:#FDF4E3}
.deploy-macro-tag.is-pool-card{flex-direction:column;align-items:flex-start;gap:2px;max-width:min(215px,44vw);white-space:normal;padding:5px 9px}
.macro-pool-line{display:inline-flex;align-items:center;gap:5px}
.deploy-macro-tag.is-pool-prefill{border-left:3px solid #0B877D}
.deploy-macro-tag.is-pool-decode{border-left:3px solid #3658D8}
.macro-dot{display:inline-block;width:6px;height:6px;border-radius:50%;flex:none}
.macro-dot.is-ok{background:#0B877D}
.macro-dot.is-warn{background:#C07A10}
.macro-dot.is-oom{background:#C92A2A}
.deploy-macro-badge{position:absolute;display:flex;flex-direction:column;gap:1px;padding:4px 8px;border-radius:6px;background:rgba(252,251,249,.95);border:1px solid rgba(17,19,21,.16);color:#111315;font:500 10.5px/1.35 var(--journey-font-sans);white-space:nowrap;transform:translate(-50%,-100%);box-shadow:0 3px 10px rgba(17,19,21,.08);pointer-events:none}
.deploy-macro-badge b{font-weight:700;font-size:11px;color:#111315}
.deploy-macro-badge span{color:#4E555E;font-family:var(--mono,"JetBrains Mono",monospace);font-size:10px;font-variant-numeric:tabular-nums}
.deploy-macro-badge.is-oom{border-color:#C92A2A;background:#FCECEC}
.deploy-macro-corridor{position:absolute;display:flex;flex-direction:column;align-items:center;text-align:center;gap:2px;max-width:min(286px,82vw);padding:5px 11px;border-radius:8px;background:#E6F5F3;border:1.5px solid #0B877D;color:#08665E;font:500 11px/1.35 var(--journey-font-sans);white-space:normal;transform:translate(-50%,-100%);box-shadow:0 6px 18px rgba(11,135,125,.14);pointer-events:none}
.deploy-macro-corridor b{font-weight:700;font-size:11.5px}
.deploy-macro-corridor small{font-family:var(--mono,"JetBrains Mono",monospace);font-size:10.5px;color:#111315}
.deploy-macro-corridor.is-blocked{background:#FCECEC;border-color:#C92A2A;color:#991B1B;box-shadow:0 6px 18px rgba(201,42,42,.18)}
.deploy-crumb-btn{padding:2px 8px;border-radius:4px;font:600 11px/1.4 var(--journey-font-sans);background:#EFECE6;color:#4E555E;border:1px solid rgba(17,19,21,.16);cursor:pointer;white-space:nowrap;transition:border-color .14s,background .14s,color .14s}
.deploy-crumb-btn:hover:not(.is-active){border-color:#111315;color:#111315;background:#FFFFFF}
.deploy-crumb-btn.is-active{background:#111315;color:#FCFBF9;border-color:#111315}
.deploy-node-switcher{display:inline-flex;align-items:center;gap:4px;flex:none}
.deploy-node-pill{padding:2px 7px;border-radius:4px;font:600 11px/1.4 var(--mono,"JetBrains Mono",monospace);background:#EFECE6;color:#4E555E;border:1px solid rgba(17,19,21,.16);cursor:pointer;white-space:nowrap}
.deploy-node-pill:hover{border-color:#111315;color:#111315}
.deploy-node-pill.is-active{background:#111315;color:#FCFBF9;border-color:#111315}
.deploy-node-select{padding:2px 6px;border-radius:4px;font:600 11px/1.4 var(--mono,"JetBrains Mono",monospace);background:#EFECE6;color:#111315;border:1px solid rgba(17,19,21,.18)}
#deploy-panel-summary{order:-1;margin:0 0 10px;padding:10px 11px;border-radius:8px;background:var(--bg-canvas,#F7F6F2);border:1px solid var(--hairline-strong,rgba(17,19,21,.16));color:var(--ink-primary,#111315)}
#deploy-panel-summary[hidden]{display:none!important}
.deploy-panel-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px}
.deploy-panel-head b{font:600 12.5px/1.35 var(--journey-font-sans);color:var(--ink-primary,#111315)}
.deploy-panel-badge{display:inline-flex;align-items:center;padding:1px 6px;border-radius:4px;font-family:var(--mono,"JetBrains Mono",monospace);font-size:10.5px;font-weight:600;background:#E6F5F3;color:#0B877D;border:1px solid rgba(11,135,125,.32);white-space:nowrap}
.deploy-panel-badge.is-warn{background:#FDF4E3;color:#C07A10;border-color:rgba(192,122,16,.38)}
.deploy-panel-badge.is-oom{background:#FCECEC;color:#C92A2A;border-color:rgba(201,42,42,.42)}
.deploy-panel-alerts{display:flex;flex-direction:column;gap:4px;margin-bottom:8px}
.deploy-panel-alert{padding:5px 8px;border-radius:4px;font-size:11px;line-height:1.45;background:#FDF4E3;color:#8A5608;border:1px solid rgba(192,122,16,.35)}
.deploy-panel-alert.is-oom{background:#FCECEC;color:#991B1B;border-color:rgba(201,42,42,.4)}
.deploy-panel-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px}
.deploy-panel-stat{padding:6px 8px;border-radius:4px;background:var(--bg-sheet,#FCFBF9);border:1px solid var(--hairline,rgba(17,19,21,.09));min-width:0}
.deploy-panel-stat.is-full{grid-column:1/-1}
.deploy-panel-stat small{display:block;font-size:10px;color:var(--ink-tertiary,#848C96);margin-bottom:2px}
.deploy-panel-stat strong{display:block;font:600 11.5px/1.35 var(--mono,"JetBrains Mono",monospace);color:var(--ink-primary,#111315);font-variant-numeric:tabular-nums;word-break:break-word}
.deploy-panel-ranks{margin-top:8px;padding-top:8px;border-top:1px solid var(--hairline,rgba(17,19,21,.09))}
.deploy-rank-bar{display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin-top:5px}
.deploy-rank-bar-label{display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:10.5px;color:var(--ink-tertiary,#848C96);font-weight:600}
.deploy-rank-pill{padding:2px 6px;border-radius:4px;font:600 10.5px/1.4 var(--mono,"JetBrains Mono",monospace);font-variant-numeric:tabular-nums;background:var(--bg-recess,#EFECE6);color:var(--ink-primary,#111315);border:1px solid var(--hairline-strong,rgba(17,19,21,.16));cursor:pointer}
.deploy-rank-pill:hover{border-color:var(--signal,#E04F26);color:var(--signal,#E04F26);background:var(--bg-elevated,#FFF)}
.deploy-rank-pill.is-active{background:var(--signal,#E04F26);color:#fff;border-color:var(--signal,#E04F26)}
.deploy-legend{display:flex;flex-wrap:wrap;align-items:center;gap:5px 10px;margin-top:8px;padding-top:8px;border-top:1px solid var(--hairline,rgba(17,19,21,.09));font-size:10.5px;color:var(--ink-secondary,#4E555E)}
.deploy-swatch{display:inline-flex;align-items:center;gap:4px}
.deploy-swatch i{display:inline-block;width:8px;height:8px;border-radius:2px;flex:none}
.deploy-swatch i.is-u{background:transparent;border:1.5px dashed var(--ink-tertiary,#848C96)}
.deploy-swatch i.is-arc{height:2px;width:12px;border-radius:1px}
#deploy-shard-card{order:-2;margin:0 0 10px;padding:10px 11px;border-radius:8px;background:var(--bg-elevated,#FFF);border:1px solid var(--signal,#E04F26);border-left:3px solid var(--signal,#E04F26);color:var(--ink-primary,#111315)}
#deploy-shard-card[hidden]{display:none!important}
.deploy-shard-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px}
.deploy-shard-head b{font:600 12.5px/1.35 var(--journey-font-sans);color:var(--ink-primary,#111315)}
.deploy-shard-close{padding:2px 7px;border-radius:4px;font-size:10.5px;font-weight:600;background:var(--bg-recess,#EFECE6);color:var(--ink-primary,#111315);border:1px solid var(--hairline-strong,rgba(17,19,21,.16))}
.deploy-shard-close:hover{border-color:var(--signal,#E04F26);color:var(--signal,#E04F26)}
.deploy-shard-badges{display:flex;flex-wrap:wrap;gap:4px;margin-bottom:8px}
.deploy-shard-badge{display:inline-block;padding:1.5px 6px;border-radius:4px;font:600 10.5px/1.35 var(--mono,"JetBrains Mono",monospace);background:var(--bg-recess,#EFECE6);color:var(--ink-primary,#111315);border:1px solid var(--hairline-strong,rgba(17,19,21,.16))}
.deploy-shard-badge.is-slot{background:#E6F5F3;color:#0B877D;border-color:rgba(11,135,125,.32);font-family:var(--journey-font-sans)}
.deploy-shard-badge.is-warn{background:#FDF4E3;color:#C07A10;border-color:rgba(192,122,16,.38);font-family:var(--journey-font-sans)}
.deploy-anatomy-box{margin:0 0 8px;padding:7px 9px;border-radius:6px;background:var(--bg-sheet,#FCFBF9);border:1px solid var(--hairline,rgba(17,19,21,.09))}
.deploy-anatomy-head{display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:5px;font-size:10.5px;color:var(--ink-secondary,#4E555E)}
.deploy-anatomy-head b{color:var(--ink-primary,#111315);font-size:11px}
.deploy-anatomy-bar{display:flex;height:8px;border-radius:2px;overflow:hidden;background:var(--bg-recess,#EFECE6);gap:1px}
.deploy-anatomy-seg{height:100%;min-width:2px}
.deploy-anatomy-legend{display:flex;flex-wrap:wrap;gap:4px 9px;margin-top:6px;font-size:10px;color:var(--ink-secondary,#4E555E);font-family:var(--mono,"JetBrains Mono",monospace);font-variant-numeric:tabular-nums}
.deploy-anatomy-item{display:inline-flex;align-items:center;gap:4px}
.deploy-anatomy-item i{display:inline-block;width:7px;height:7px;border-radius:1.5px;flex:none}
.deploy-shard-rows{display:grid;gap:5px}
.deploy-shard-row{padding:6px 8px;border-radius:4px;background:var(--bg-sheet,#FCFBF9);border:1px solid var(--hairline,rgba(17,19,21,.09));border-left:2.5px solid #C07A10}
.deploy-shard-row.is-kv{border-left-color:#3658D8}
.deploy-shard-row.is-moe{border-left-color:#0B877D}
.deploy-shard-row.is-comm{border-left-color:#8F3AB8}
.deploy-shard-row small{display:block;font-size:10.5px;font-weight:600;color:var(--ink-tertiary,#848C96);margin-bottom:2px}
.deploy-shard-row span{display:block;font-size:11.5px;line-height:1.48;color:var(--ink-primary,#111315)}
.deploy-shard-foot{margin-top:8px;padding-top:7px;border-top:1px solid var(--hairline,rgba(17,19,21,.09));display:flex;flex-direction:column;gap:6px}
.deploy-shard-foot small{font-size:10.5px;line-height:1.45;color:var(--ink-tertiary,#848C96)}
.deploy-shard-teardown{align-self:flex-start;padding:4px 9px;border-radius:4px;font-size:11px;font-weight:600;background:var(--bg-recess,#EFECE6);color:var(--ink-primary,#111315);border:1px solid var(--hairline-strong,rgba(17,19,21,.16))}
.deploy-shard-teardown:hover{border-color:var(--signal,#E04F26);color:var(--signal,#E04F26)}
@media(max-width:900px){
.deploy-macro-tag.is-pool-card{max-width:min(176px,44vw);font-size:10px;padding:4px 7px}
.deploy-macro-corridor{max-width:min(156px,42vw);padding:3px 6px;gap:1px;border-radius:6px;font-size:9.5px;line-height:1.25}
.deploy-macro-corridor b{font-size:10px;line-height:1.25}
.deploy-macro-corridor small{font-size:9.5px;line-height:1.25}
.deploy-macro-corridor:not(.is-blocked) span{display:none}
.deploy-macro-badge{font-size:9.5px;padding:3px 6px}
}
.hw-root[data-theme="basalt"] .deploy-crumb-btn{background:#161A23;border-color:rgba(255,255,255,.14);color:#939BA8}
.hw-root[data-theme="basalt"] .deploy-crumb-btn:hover:not(.is-active){background:#1C212C;border-color:#394254;color:#E6E8EC}
.hw-root[data-theme="basalt"] .deploy-crumb-btn.is-active,.hw-root[data-theme="basalt"] .deploy-node-pill.is-active{background:#252C3A;border-color:rgba(255,255,255,.16);color:#F0EEE8;box-shadow:inset 0 1px 0 rgba(255,255,255,.10),0 1px 3px rgba(0,0,0,.3)}
.hw-root[data-theme="basalt"] .deploy-node-pill,.hw-root[data-theme="basalt"] .deploy-node-select{background:#161A23;border-color:rgba(255,255,255,.16);color:#E6E8EC}
.hw-root[data-theme="basalt"] .deploy-panel-badge,.hw-root[data-theme="basalt"] .deploy-shard-badge.is-slot{background:#102B29;border-color:rgba(56,214,196,.38);color:#38D6C4}
.hw-root[data-theme="basalt"] .deploy-panel-badge.is-warn,.hw-root[data-theme="basalt"] .deploy-panel-alert,.hw-root[data-theme="basalt"] .deploy-shard-badge.is-warn,.hw-root[data-theme="basalt"] .deploy-capsule-status.is-warn{background:#2D2312;border-color:rgba(240,178,74,.42);color:#F0B24A}
.hw-root[data-theme="basalt"] .deploy-panel-badge.is-oom,.hw-root[data-theme="basalt"] .deploy-panel-alert.is-oom,.hw-root[data-theme="basalt"] .deploy-capsule-status.is-oom,.hw-root[data-theme="basalt"] .deploy-rank-tag.is-oom,.hw-root[data-theme="basalt"] .deploy-roce-tag.is-oom,.hw-root[data-theme="basalt"] .deploy-macro-tag.is-oom,.hw-root[data-theme="basalt"] .deploy-macro-badge.is-oom,.hw-root[data-theme="basalt"] .deploy-macro-corridor.is-blocked{background:#331616;border-color:rgba(255,92,92,.5);color:#FF5C5C}
.hw-root[data-theme="basalt"] .deploy-macro-tag,.hw-root[data-theme="basalt"] .deploy-macro-badge,.hw-root[data-theme="basalt"] .deploy-roce-tag{background:rgba(22,26,35,.95);border-color:rgba(255,255,255,.16);color:#E6E8EC}
.hw-root[data-theme="basalt"] .deploy-macro-tag b,.hw-root[data-theme="basalt"] .deploy-macro-badge b,.hw-root[data-theme="basalt"] .deploy-macro-corridor small{color:#E6E8EC}
.hw-root[data-theme="basalt"] .deploy-macro-tag span,.hw-root[data-theme="basalt"] .deploy-macro-badge span{color:#939BA8}
.hw-root[data-theme="basalt"] .deploy-macro-tag small{color:#38D6C4}
.hw-root[data-theme="basalt"] .deploy-macro-tag.is-warn{background:#2D2312;border-color:#F0B24A}
.hw-root[data-theme="basalt"] .deploy-macro-corridor{background:#102B29;border-color:#38D6C4;color:#38D6C4}
.hw-root[data-theme="basalt"] .deploy-roce-tag.is-pp{background:#2A1836;border-color:#CC7AFF;color:#CC7AFF}
.hw-root[data-theme="basalt"] .deploy-roce-tag.is-ep,.hw-root[data-theme="basalt"] .deploy-roce-tag.is-tp,.hw-root[data-theme="basalt"] .deploy-roce-tag.is-pd{background:#102B29;border-color:#38D6C4;color:#38D6C4}
.hw-root[data-theme="basalt"] .deploy-roce-tag.is-dp{background:#161E38;border-color:#7293FF;color:#7293FF}
`;
 deployShardStyleEl=st;
 shadowRoot.append(st);
}
function syncDeploySelectionVisuals(){
 for(const item of deployColEntries){
  if(!item.active)continue;
  const isSel=selectedDeployRank===item.rank;
  if(item.selHalo)item.selHalo.visible=isSel;
  if(item.pedestalMesh)item.pedestalMesh.material=isSel?DEPLOY_MATS.pedestalSelected:DEPLOY_MATS.pedestal;
  if(item.tagEl){
   item.tagEl.classList.toggle('is-selected',isSel);
   item.tagEl.setAttribute('aria-pressed',String(isSel));
  }
 }
 syncDeployServerMaterials(isDeployOverlayActive());
}
async function enterMacroOverview(){
 if(!deploySession)return;
 selectedDeployRank=null;
 if(deploySession.mode==='pd'){
  level='pd-overview';
  const needed=[loadTemplate('cabinet'),loadTemplate(deploySession.prefill.targetModel),loadTemplate(deploySession.decode.targetModel)];
  await Promise.all(needed);
  if(viewerDisposed)return;
 }else if(deploySession.pool.nodeCount>1){
  level='cluster';
  await Promise.all([loadTemplate('cabinet'),loadTemplate(deploySession.pool.targetModel)]);
  if(viewerDisposed)return;
 }else{
  level=2;
 }
 applyLevel();
}
async function enterDeployClusterNode(nodeIdx){
 const plan=getActiveDeployPlan();
 if(!plan)return;
 const maxNode=Math.max(0,plan.nodeCount-1);
 selectedDeployNode=Math.max(0,Math.min(maxNode,Math.trunc(nodeIdx)||0));
 selectedDeployRank=null;
 if(opts.embedded){
  selectedDeployRank=selectedDeployNode*plan.ranksPerNode;
  opts.onRank?.(selectedDeployRank);
 }
 level=2;
 if(currentModel!==plan.targetModel){
  await loadModel(plan.targetModel);
 }else{
  buildDeployOverlay();
  applyLevel();
 }
}
async function enterDeployPoolSingleNode(role,nodeIdx=0){
 if(!deploySession||deploySession.mode!=='pd')return;
 activeDeployPoolRole=role==='decode'?'decode':'prefill';
 const plan=getActiveDeployPlan();
 const maxNode=Math.max(0,plan.nodeCount-1);
 selectedDeployNode=Math.max(0,Math.min(maxNode,Math.trunc(nodeIdx)||0));
 selectedDeployRank=null;
 if(opts.embedded){
  selectedDeployRank=selectedDeployNode*plan.ranksPerNode;
  opts.onPool?.(activeDeployPoolRole);
  opts.onRank?.(selectedDeployRank);
 }
 level=2;
 if(currentModel!==plan.targetModel){
  await loadModel(plan.targetModel);
 }else{
  buildDeployOverlay();
  applyLevel();
 }
}
function selectDeployNode(nextNode){
 const plan=getActiveDeployPlan();
 if(!plan)return;
 const maxNode=Math.max(0,plan.nodeCount-1);
 const clamped=Math.max(0,Math.min(maxNode,Math.trunc(nextNode)||0));
 const changed=selectedDeployNode!==clamped;
 selectedDeployNode=clamped;
 const nStart=selectedDeployNode*plan.ranksPerNode;
 const nEnd=Math.min(plan.totalRanks,nStart+plan.ranksPerNode);
 if(selectedDeployRank!==null&&(selectedDeployRank<nStart||selectedDeployRank>=nEnd)){
  selectedDeployRank=null;
 }
 if(level===2&&currentModel===plan.targetModel){
  buildDeployOverlay();
  updateDeployOverlayPositions();
 }else if(changed&&level==='cluster'){
  enterDeployClusterNode(clamped);
  return;
 }
 updateDeployBanner();
 updateDeployPanelSummary();
 updateDeployShardCard();
 invalidate(true);
}
function selectDeployRank(nextRank,notify=true){
 const plan=getActiveDeployPlan();
 if(opts.embedded && nextRank==null)return;
 if(!plan||nextRank===null||nextRank===undefined||nextRank<0||nextRank>=plan.totalRanks){
  selectedDeployRank=null;
 }else{
  selectedDeployRank=Math.trunc(nextRank);
  if(notify)opts.onRank?.(selectedDeployRank);
  const targetNode=Math.floor(selectedDeployRank/plan.ranksPerNode);
  const nodeChanged=targetNode!==selectedDeployNode;
  selectedDeployNode=targetNode;
  if(level!==2){
   level=2;
   if(currentModel!==plan.targetModel){
    loadModel(plan.targetModel);
    return;
   }
   buildDeployOverlay();
   applyLevel();
   syncDeploySelectionVisuals();
   updateDeployBanner();
   updateDeployPanelSummary();
   updateDeployShardCard();
   invalidate(true);
   return;
  }
  if(nodeChanged&&currentModel===plan.targetModel){
   buildDeployOverlay();
   updateDeployOverlayPositions();
  }
 }
 syncDeploySelectionVisuals();
 updateDeployBanner();
 updateDeployPanelSummary();
 updateDeployShardCard();
 invalidate();
}
function isDeployOverlayActive(){
 const plan=getActiveDeployPlan();
 return Boolean(plan&&level===2&&currentModel===plan.targetModel&&server);
}
function clearDeployLabels(){
 const host=$('#deploy-labels'),tags=$('#deploy-label-tags'),lines=$('#deploy-label-lines');
 if(tags)tags.replaceChildren();
 if(lines)lines.replaceChildren();
 if(host)host.hidden=true;
}
function ensureCloneMat(mesh){
 if(!mesh.userData.deployMatCloned&&mesh.material){
  mesh.material=mesh.material.clone();
  mesh.userData.deployMatCloned=true;
  mesh.userData.ownMat=true;
  mesh.userData.ownGeo=false;
  if(mesh.userData.origEmissive===undefined&&mesh.material.emissive){
   mesh.userData.origEmissive=mesh.material.emissive.getHex();
  }
  if(mesh.material.color)mesh.userData.origBaseColor=mesh.material.color.getHex();
  mesh.userData.origOpacity=mesh.material.opacity;
  mesh.userData.origTransparent=mesh.material.transparent;
  mesh.userData.origDepthWrite=mesh.material.depthWrite;
 }
}
let hasSyncedDeployMats=false;
function syncDeployServerMaterials(active){
 if(!server)return;
 if(!active&&!hasSyncedDeployMats)return;
 if(active)hasSyncedDeployMats=true;
 for(const part of parts){
  const kind=part.userData.kind;
  if(kind==='cooling'){
   part.traverse(m=>{
    if(!m.isMesh||!m.material)return;
    ensureCloneMat(m);
    if(active){
     m.material.transparent=true;
     m.material.opacity=.24;
     m.material.depthWrite=false;
    }else{
     m.material.transparent=m.userData.origTransparent;
     m.material.opacity=m.userData.origOpacity;
     m.material.depthWrite=m.userData.origDepthWrite;
    }
   });
  }else if(kind==='npu'){
   const slotActive=activeDeployPartSet.has(part);
   const selCol=selectedDeployRank!==null?deployColEntries.find(c=>c.active&&c.rank===selectedDeployRank):null;
   const slotSelected=Boolean(selCol&&selCol.part===part);
   part.traverse(m=>{
    if(!m.isMesh||!m.material)return;
    ensureCloneMat(m);
    if(active){
     if(m.material.color&&m.userData.origBaseColor!==undefined){
      m.material.color.setHex(m.userData.origBaseColor);
      if(!slotActive)m.material.color.lerp(_idleTint,opts.embedded?.26:.44);
      else if(!opts.embedded&&selectedDeployRank!==null&&!slotSelected)m.material.color.lerp(_idleTint,.18);
     }
     m.userData.deployEmissive=opts.embedded?(slotSelected?0x351204:0):(slotSelected?0x4b1d0b:(slotActive?0x221606:0x000000));
     if(hoveredPart!==part)m.material.emissive?.setHex(m.userData.deployEmissive);
    }else{
     if(m.material.color&&m.userData.origBaseColor!==undefined)m.material.color.setHex(m.userData.origBaseColor);
     m.userData.deployEmissive=undefined;
     if(hoveredPart!==part&&m.userData.origEmissive!==undefined)m.material.emissive?.setHex(m.userData.origEmissive);
    }
   });
  }
 }
}

function computePartLocalTopY(part){
 part.updateMatrixWorld(true);
 const inv=part.matrixWorld.clone().invert(),box=new THREE.Box3(),sub=new THREE.Box3();
 part.traverse(m=>{
  if(!m.isMesh||!m.geometry)return;
  if(!m.geometry.boundingBox)m.geometry.computeBoundingBox();
  sub.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld).applyMatrix4(inv);
  box.union(sub);
 });
 return Number.isFinite(box.max.y)?box.max.y:.62;
}
function addOverlayMesh(parent,geo,mat,x,y,z){
 const m=new THREE.Mesh(geo,mat);
 m.position.set(x,y,z);
 m.castShadow=false;m.receiveShadow=false;
 m.userData.ownGeo=true;m.userData.ownMat=false;
 parent.add(m);
 return m;
}
function addOverlayEdges(parent,w,h,d,mat,yc,dashed){
 const b=new THREE.BoxGeometry(w,h,d),eg=new THREE.EdgesGeometry(b);
 b.dispose();
 const ls=new THREE.LineSegments(eg,mat);
 ls.position.y=yc;ls.frustumCulled=false;
 ls.userData.ownGeo=true;ls.userData.ownMat=false;
 if(dashed)ls.computeLineDistances();
 parent.add(ls);
 return ls;
}
function buildDeployOverlay(){
 disposeGroup(overlayRoot);
 clearDeployLabels();
 deployColEntries=[];deployArcEntries=[];deployRearExits=[];activeDeployPartSet=new Set();deployPickables=[];
 const plan=getActiveDeployPlan();
 if(!plan||currentModel!==plan.targetModel||!server)return;
 ensureDeployShardStyles();
 const safeNode=Math.max(0,Math.min(plan.nodeCount-1,selectedDeployNode));
 if(safeNode!==selectedDeployNode)selectedDeployNode=safeNode;
 const nodeStart=safeNode*plan.ranksPerNode;
 const nodeEnd=Math.min(plan.totalRanks,nodeStart+plan.ranksPerNode);
 const nodeLocalRanks=Math.max(0,nodeEnd-nodeStart);
 const npuParts=parts.filter(o=>o.userData.kind==='npu').map(o=>{
  const m=o.name.match(/(?:npu|card)(\d+)$/i);
  return {part:o,idx:m?Number(m[1]):999};
 }).sort((a,b)=>a.idx-b.idx);
 const labelsHost=$('#deploy-label-tags')||$('#deploy-labels'),linesSvg=$('#deploy-label-lines');
 const innerGroup=plan.tp*plan.pcp,repStride=innerGroup*plan.pp;
 const devToLocal=new Map();
 if(Array.isArray(plan.visibleDevices)&&plan.visibleDevices.length>=nodeLocalRanks){
  for(let r=0;r<nodeLocalRanks;r++)devToLocal.set(plan.visibleDevices[r],r);
 }
 for(let slot=0;slot<plan.physicalSlots;slot++){
  const entryItem=npuParts[slot];
  if(!entryItem)continue;
  const part=entryItem.part,topY=computePartLocalTopY(part);
  const displacedDir=plan.displaced.includes(slot)?(slot===0?-1:1):0;
  let slotHasActive=false;
  for(let d=0;d<plan.diesPerSlot;d++){
   const physUnit=slot*plan.diesPerSlot+d;
   if(devToLocal.size>0?devToLocal.has(physUnit):physUnit<nodeLocalRanks)slotHasActive=true;
  }
  if(slotHasActive)activeDeployPartSet.add(part);
  for(let d=0;d<plan.diesPerSlot;d++){
   const physUnit=slot*plan.diesPerSlot+d;
   const mappedLocal=devToLocal.size>0?devToLocal.get(physUnit):undefined;
   const active=devToLocal.size>0?mappedLocal!==undefined:physUnit<nodeLocalRanks;
   const localR=mappedLocal??physUnit;
   const rank=nodeStart+localR;
   if(!active&&!slotHasActive)continue;
   const isPcie=plan.partPrefix==='card',isDualNpu=plan.diesPerSlot===2&&!isPcie;
   const lx=isDualNpu?(d===0?-.19:.19):(isPcie?.06:0),lz=isPcie?(d===0?-.48:.36):.02;
   const colW=isDualNpu?(opts.embedded?.302:.23):(isPcie?.25:opts.embedded?.48:.34);
   const colD=isDualNpu?(opts.embedded?.354:.27):(isPcie?.30:opts.embedded?.42:.34);
   const fullH=isPcie?.88:(isDualNpu?.92:.96);
   const colGroup=new THREE.Group();
   colGroup.visible=deploymentLayer==='memory'||deploymentLayer==='all';
   overlayRoot.add(colGroup);
   if(!active){
    addOverlayMesh(colGroup,new THREE.BoxGeometry(colW+.04,.024,colD+.04),DEPLOY_MATS.pedestalIdle,0,.012,0);
    addOverlayEdges(colGroup,colW,.20*fullH,colD,DEPLOY_MATS.outerFrame,.03+.10*fullH,false);
    deployColEntries.push({rank,active:false,part,slot,isPcie,localAnchor:new THREE.Vector3(lx,topY+.045,lz),displacedDir,colGroup,portDot:null,leaderLine:null,cardPortDot:null,tagEl:null,capTopY:.25});
    continue;
   }
   const ppStage=Math.floor((rank%repStride)/innerGroup);
   const stageBar=getStageBarForPpStage(plan,ppStage);
   const st=evaluateStageOomState(plan,stageBar);
   const {C,u,budgetGiB,usedGiB,physOverflow,isOom,isWarn}=st;
   const pedestalMesh=addOverlayMesh(colGroup,new THREE.BoxGeometry(colW+.06,.032,colD+.06),DEPLOY_MATS.pedestal,0,.016,0);
   const portDot=new THREE.Mesh(DEPLOY_PORT_GEO,(plan.tp>1||plan.pcp>1)?DEPLOY_MATS.tpPort:DEPLOY_MATS.uCollar);
   portDot.position.set(0,.034,isPcie?0:(slot<4?.14:-.14));
   portDot.userData.ownGeo=false;portDot.userData.ownMat=false;
   portDot.visible=!opts.embedded;
   colGroup.add(portDot);
   const yBase=.040;
   let curGiB=0;
   for(const [gib,mat] of deploymentBands(st,DEPLOY_MATS,opts.embedded)){
    const lo=Math.min(curGiB,C),hi=Math.min(curGiB+gib,C);
    curGiB+=gib;
    if(hi-lo>.004*C){
     const h=((hi-lo)/C)*fullH,visH=h-Math.min(.004,h*.1);
     const body=opts.embedded
      ?new RoundedBoxGeometry(colW,visH,colD,1,Math.min(.012,visH/4))
      :new THREE.BoxGeometry(colW,visH,colD);
     const block=addOverlayMesh(colGroup,body,mat,0,yBase+(lo/C)*fullH+h*.5,0);
     if(opts.embedded)block.castShadow=true;
    }
   }
   if(!opts.embedded)addOverlayEdges(colGroup,colW+.012,fullH,colD+.012,DEPLOY_MATS.outerFrame,yBase+fullH*.5,false);
   const selHalo=addOverlayEdges(colGroup,colW+.054,fullH+.052,colD+.054,DEPLOY_MATS.selectedFrame,yBase+fullH*.5,false);
   selHalo.visible=selectedDeployRank===rank;
   if(selectedDeployRank===rank)pedestalMesh.material=DEPLOY_MATS.pedestalSelected;
   colGroup.traverse(m=>{if(m.isMesh){m.userData.deployRank=rank;deployPickables.push(m);}});
   if(!opts.embedded)addOverlayMesh(colGroup,new THREE.BoxGeometry(colW+.028,.014,colD+.028),DEPLOY_MATS.uCollar,0,yBase+u*fullH,0);
   const remH=Math.max(.024,(1-u)*fullH);
   if(!opts.embedded||isOom)addOverlayEdges(colGroup,colW+.020,remH,colD+.020,isOom?DEPLOY_MATS.oomFrame:DEPLOY_MATS.uFrame,yBase+u*fullH+remH*.5,!isOom);
   let capTopY=yBase+fullH+.03;
   if(physOverflow){
    const oomRatio=(usedGiB-C)/C;
    const oomH=Math.min(.48*fullH,Math.max(.045*fullH,oomRatio*fullH));
    addOverlayMesh(colGroup,new THREE.BoxGeometry(colW+.024,oomH,colD+.024),DEPLOY_MATS.oom,0,yBase+fullH+.010+oomH*.5,0);
    capTopY=yBase+fullH+.024+oomH;
   }else if(isOom){
    const overLo=budgetGiB,overHi=Math.min(C,Math.max(usedGiB,budgetGiB+.045*C));
    const overH=Math.max(.022,((overHi-overLo)/C)*fullH);
    addOverlayMesh(colGroup,new THREE.BoxGeometry(colW+.016,overH,colD+.016),DEPLOY_MATS.oom,0,yBase+(overLo/C)*fullH+overH*.5,0);
   }
   let leaderLine=null,cardPortDot=null;
   if(displacedDir!==0){
    const lg=new THREE.BufferGeometry();
    lg.setAttribute('position',new THREE.Float32BufferAttribute(new Float32Array(9),3));
    lg.setAttribute('lineDistance',new THREE.Float32BufferAttribute(new Float32Array(3),1));
    leaderLine=new THREE.Line(lg,DEPLOY_MATS.leaderDash);
    leaderLine.frustumCulled=false;leaderLine.userData.ownGeo=true;leaderLine.userData.ownMat=false;
    overlayRoot.add(leaderLine);
    cardPortDot=new THREE.Mesh(DEPLOY_PORT_GEO,DEPLOY_MATS.leaderPort);
    cardPortDot.userData.ownGeo=false;cardPortDot.userData.ownMat=false;
    overlayRoot.add(cardPortDot);
   }
   const tag=document.createElement('div');
   tag.className='deploy-rank-tag'+(isOom?' is-oom':'')+(selectedDeployRank===rank?' is-selected':'');
   tag.dataset.rank=String(rank);
   tag.dataset.testid=`deploy-stage-tag-${rank}`;
   tag.setAttribute('role','button');
   if(opts.embedded)tag.setAttribute('aria-label',`R${rank} · 卡 ${slot}${plan.diesPerSlot>1?' / '+(isPcie?'Chip':'Die')+' '+d:''}`);
   if(opts.embedded){
    tag.title=`Rank ${rank} · 卡 ${slot} · ${C} GiB\n权重 ${st.wGiB.toFixed(2)} · 运行时 ${(st.rtGiB-st.postKvGiB).toFixed(2)} · KV ${st.kvGiB.toFixed(2)} · 预留 ${(C-budgetGiB).toFixed(2)} GiB`;
    if(isOom)tag.title+='\n红色表示超额，柱高仅作示意';
    tag.setAttribute('aria-description',tag.title);
   }
   tag.tabIndex=0;
   tag.setAttribute('aria-pressed',String(selectedDeployRank===rank));
   const dieTag=plan.diesPerSlot>1?(isPcie?`·C${d}`:`·D${d}`):'';
   const ppTag=plan.pp>1?`·P${ppStage}`:'';
   const tagFull=`R${rank}${dieTag}${ppTag}${isOom?' !':(isWarn?' ?':'')}`;
   const tagCompact=`R${rank}${isOom?'!':(isWarn?'?':'')}`;
   tag.textContent=tagFull;
   tag.onclick=ev=>{ev.stopPropagation();selectDeployRank(selectedDeployRank===rank?null:rank);};
   tag.onkeydown=ev=>{if(ev.key==='Enter'||ev.key===' '){ev.preventDefault();selectDeployRank(selectedDeployRank===rank?null:rank);}};
   labelsHost.append(tag);
   let tickEl=null;
   if(linesSvg){
    tickEl=document.createElementNS(NS,'path');
    tickEl.setAttribute('fill','none');
    tickEl.setAttribute('stroke','#7b6a55');
    tickEl.setAttribute('stroke-width','1.2');
    tickEl.setAttribute('stroke-dasharray','2.5 2');
    linesSvg.append(tickEl);
   }
   deployColEntries.push({rank,active:true,part,slot,isPcie,localAnchor:new THREE.Vector3(lx,topY+.045,lz),displacedDir,colGroup,pedestalMesh,selHalo,portDot,leaderLine,cardPortDot,tagEl:tag,tickEl,tagFull,tagCompact,capTopY});
  }
 }
 const dummyCurve=new THREE.CatmullRomCurve3([new THREE.Vector3(0,0,0),new THREE.Vector3(0,.2,0),new THREE.Vector3(.2,0,0)]);
 const addArc=(fromRank,toRank,kind)=>{
  const radius=opts.embedded?.012:kind==='tp'?.022:(kind==='pcp'?.019:(kind==='dp'?.015:.017));
  const mat=kind==='tp'||kind==='pcp'?DEPLOY_MATS.tpArc:(kind==='dp'?DEPLOY_MATS.dpArc:DEPLOY_MATS.ppArc);
  const geo=new THREE.TubeGeometry(dummyCurve,TUBE_SEGS,radius,TUBE_RADIAL,false);
  const mesh=new THREE.Mesh(geo,mat);
  mesh.frustumCulled=false;mesh.castShadow=false;mesh.receiveShadow=false;
  mesh.userData.ownGeo=true;mesh.userData.ownMat=false;
  overlayRoot.add(mesh);
  deployArcEntries.push({fromRank,toRank,kind,radius,mesh});
 };
 for(const arc of computeDeployArcsForNode(plan,nodeStart,nodeEnd)){
  addArc(arc.fromRank,arc.toRank,arc.kind);
 }
 opts.onGroups?.([...new Set(deployArcEntries.map(arc=>arc.kind))]);
 // Clean rear RoCE cross-node / cross-pool exit indicators
 const rearExits=opts.embedded?[]:computeRearCrossNodeExits(plan,safeNode,deploySession);
 if(rearExits.length){
  const netPart=parts.find(o=>o.userData.kind==='network')||server;
  const nCount=rearExits.length;
  rearExits.forEach((ex,idx)=>{
   const mat=ex.kind==='oom'?DEPLOY_MATS.oom:(ex.kind==='pp'?DEPLOY_MATS.ppArc:(ex.kind==='dp'?DEPLOY_MATS.dpArc:DEPLOY_MATS.tpArc));
   const exitGroup=new THREE.Group();
   const stubGeo=new THREE.CylinderGeometry(.024,.024,.88,8);
   stubGeo.rotateX(Math.PI/2);
   addOverlayMesh(exitGroup,stubGeo,mat,0,0,-.46);
   const coneGeo=new THREE.ConeGeometry(.062,.19,10);
   coneGeo.rotateX(ex.dir==='in'?Math.PI/2:-Math.PI/2);
   addOverlayMesh(exitGroup,coneGeo,mat,0,0,ex.dir==='in'?-.06:-.94);
   const dot=new THREE.Mesh(DEPLOY_PORT_GEO,mat);
   dot.userData.ownGeo=false;dot.userData.ownMat=false;
   exitGroup.add(dot);
   overlayRoot.add(exitGroup);
   let tagEl=null,tickEl=null;
   if(labelsHost){
    tagEl=document.createElement('div');
    tagEl.className=`deploy-roce-tag is-${ex.kind}`;
    tagEl.dataset.testid=`deploy-roce-exit-${idx}`;
    tagEl.textContent=ex.label;
    labelsHost.append(tagEl);
    if(linesSvg){
     tickEl=document.createElementNS(NS,'path');
     tickEl.setAttribute('fill','none');
     tickEl.setAttribute('stroke',ex.kind==='oom'?'#b54237':(ex.kind==='pp'?'#9a4b86':'#087f73'));
     tickEl.setAttribute('stroke-width','1.2');
     tickEl.setAttribute('stroke-dasharray','3 2');
     linesSvg.append(tickEl);
    }
   }
   const xSpread=(idx-(nCount-1)*0.5)*1.15;
   deployRearExits.push({ex,netPart,xSpread,exitGroup,tagEl,tickEl,anchorWorld:new THREE.Vector3()});
  });
 }
}

const _rankPorts=new Map();
function updateDeployOverlayPositions(){
 const active=isDeployOverlayActive();
 overlayRoot.visible=active;
 syncDeployServerMaterials(active);
 if(!active){
  const host=$('#deploy-labels');
  if(host)host.hidden=true;
  return;
 }
 $('#deploy-labels').hidden=false;
 server.updateMatrixWorld(true);
 _rankPorts.clear();
 for(const item of deployColEntries){
  const portWorld=item.localAnchor.clone().applyMatrix4(item.part.matrixWorld);
  if(item.displacedDir===0){
   item.colGroup.position.copy(portWorld);
  }else{
   const dx=item.displacedDir<0?-1.10:.96;
   const colY=Math.max(portWorld.y+.14,server.position.y+.96);
   item.colGroup.position.set(portWorld.x+dx,colY,portWorld.z);
   if(item.cardPortDot)item.cardPortDot.position.set(portWorld.x,portWorld.y-.02,portWorld.z);
   if(item.leaderLine){
    const arr=item.leaderLine.geometry.getAttribute('position').array;
    const x0=portWorld.x,y0=portWorld.y-.02,z0=portWorld.z;
    const x1=portWorld.x+dx*.75,y1=portWorld.y+.03,z1=portWorld.z;
    const x2=item.colGroup.position.x,y2=item.colGroup.position.y+.016,z2=item.colGroup.position.z;
    arr[0]=x0;arr[1]=y0;arr[2]=z0;
    arr[3]=x1;arr[4]=y1;arr[5]=z1;
    arr[6]=x2;arr[7]=y2;arr[8]=z2;
    item.leaderLine.geometry.getAttribute('position').needsUpdate=true;
    const distAttr=item.leaderLine.geometry.getAttribute('lineDistance');
    if(distAttr){
     const da=distAttr.array;
     da[0]=0;
     da[1]=Math.hypot(x1-x0,y1-y0,z1-z0);
     da[2]=da[1]+Math.hypot(x2-x1,y2-y1,z2-z1);
     distAttr.needsUpdate=true;
    }
   }
  }
  if(item.active&&item.portDot){
   item.colGroup.updateMatrixWorld(true);
   const pPos=new THREE.Vector3().setFromMatrixPosition(item.portDot.matrixWorld);
   _rankPorts.set(item.rank,{pos:pPos,slot:item.slot,isPcie:item.isPcie});
  }
 }
 for(const arc of deployArcEntries){
  const a=_rankPorts.get(arc.fromRank),b=_rankPorts.get(arc.toRank);
  if(!a||!b||deploymentLayer==='memory'||deploymentLayer==='placement'){arc.mesh.visible=false;continue;}
  arc.mesh.visible=true;
  const pA=a.pos,pB=b.pos,hd=Math.hypot(pB.x-pA.x,pB.z-pA.z);
  const midX=(pA.x+pB.x)*.5,midZ=(pA.z+pB.z)*.5;
  const lift=(arc.kind==='tp'?.20:(arc.kind==='pcp'?.29:.38))+hd*.11;
  const bowZ=!a.isPcie&&Math.abs(pA.z-pB.z)<.3?(a.slot<4?.22:.24):0;
  const bowX=a.isPcie&&Math.abs(pA.x-pB.x)<.2?(pA.x<0?-.18:.18):0;
  const cMid=new THREE.Vector3(midX+bowX,Math.max(pA.y,pB.y)+lift,midZ+bowZ);
  const curve=new THREE.CatmullRomCurve3([pA,cMid,pB]);
  updateTubeGeoInPlace(arc.mesh.geometry,curve,arc.radius);
 }
 if(deployRearExits.length){
  const rearZByFile={
   'atlas-800t-a2':-4.23,'atlas-800i-a3':-4.50,'atlas-800-3000':-4.05,'ascend-950dt':-4.28,
   'dgx-h100':-4.60,'dgx-b200':-4.60,'gb200-nvl72':-4.26,'h100-nvl-pcie':-4.20
  };
  const baseRearZ=rearZByFile[MODELS[currentModel]?.file]||-4.25;
  const netBox=new THREE.Box3();
  for(const rx of deployRearExits){
   let anchorZ=baseRearZ,anchorY=server.position.y+Math.min(1.4,(MODELS[currentModel]?.height||1.75)*.55);
   if(rx.netPart&&rx.netPart!==server){
    netBox.setFromObject(rx.netPart);
    if(Number.isFinite(netBox.min.z)){
     anchorZ=netBox.min.z-.04;
     anchorY=(netBox.min.y+netBox.max.y)*.5;
    }
   }
   rx.exitGroup.position.set(rx.xSpread,anchorY,anchorZ);
   rx.anchorWorld.set(rx.xSpread,anchorY+.20,anchorZ-.92);
  }
 }
 projectDeployLabels();
}

// Keep both dies of an A3 NPU together as the camera turns. The two controls
// retain their own rank, focus and hit area. Layout only moves the pair as a unit.
function pairBoardLabels(pins,width){
 const grouped=new Map();
 for(const pin of pins){
  if(pin.item.isPcie)continue;
  const key=pin.item.part;
  if(!grouped.has(key))grouped.set(key,[]);
  grouped.get(key).push(pin);
 }
 for(const group of grouped.values()){
  if(group.length!==2)continue;
  const [left,right]=group.sort((a,b)=>a.ax-b.ax);
  const x=(left.ax+right.ax)/2;
  const y=(left.ay+right.ay)/2;
  const compact=width<550;
  const parts=group.map((pin,i)=>{
   const txt=compact&&i===1?pin.item.tagCompact.slice(1):pin.item.tagCompact;
   const w=Math.max(compact?22:29,Math.ceil(txt.length*(compact?6:7)+(compact?7:12)));
   const tag=pin.item.tagEl;
   if(tag.textContent!==txt)tag.textContent=txt;
   tag.dataset.side=i===0?'left':'right';
   tag.style.width=w+'px';
   if(pin.item.tickEl)pin.item.tickEl.setAttribute('d','');
   return {pin,w};
  });
  const halfW=(parts[0].w+parts[1].w)/2;
  const lift=deploymentLayer==='memory'?9:deploymentLayer==='communication'?36:21;
  pins.splice(pins.indexOf(right),1);
  pins.splice(pins.indexOf(left),1,{item:left.item,ax:x,ay:y,tx:x,ty:(deploymentLayer==='memory'?Math.min(left.ay,right.ay):y)-lift,halfW,parts});
 }
}

function projectDeployLabels(){
 if(!isDeployOverlayActive()||(!deployColEntries.length&&!deployRearExits.length))return;
 const rect=$('#stage').getBoundingClientRect();
 const w=rect.width||1,h=rect.height||1,compact=opts.embedded||w<540;
 const linesSvg=$('#deploy-label-lines');
 if(linesSvg)linesSvg.setAttribute('viewBox',`0 0 ${w} ${h}`);
 const vis=[];
 for(const item of deployColEntries){
  if(!item.active||!item.tagEl)continue;
  const world=item.colGroup.position.clone();
  const plain=opts.embedded&&deploymentLayer!=='memory';
  world.y+=plain?.02:item.capTopY;
  const ndc=world.project(camera);
  if(ndc.z>1||(opts.embedded&&(ndc.z< -1||Math.abs(ndc.x)>1.03||Math.abs(ndc.y)>1.08))){
   item.tagEl.style.display='none';
   if(item.tickEl)item.tickEl.setAttribute('d','');
   continue;
  }
  const txt=compact?item.tagCompact:item.tagFull;
  if(opts.embedded&&item.tagEl.dataset.side){delete item.tagEl.dataset.side;item.tagEl.style.width='';}
  if(item.tagEl.textContent!==txt)item.tagEl.textContent=txt;
  item.tagEl.style.display='';
  const ax=(ndc.x*.5+.5)*w,ay=(-ndc.y*.5+.5)*h;
  const halfW=opts.embedded?Math.max(13,txt.length*3.55+6):Math.max(18,txt.length*4.3+(compact?6:10));
  const lift=opts.embedded?(plain?(deploymentLayer==='communication'?38:24):8):(item.rank%2===0?14:3);
  vis.push({item,ax,ay,tx:ax,ty:ay-lift,halfW});
 }
 if(opts.embedded)pairBoardLabels(vis,w);
 for(const rx of deployRearExits){
  if(!rx.tagEl)continue;
  if(opts.embedded){
   rx.tagEl.style.display='none';
   if(rx.tickEl)rx.tickEl.setAttribute('d','');
   continue;
  }
  const ndc=rx.anchorWorld.clone().project(camera);
  if(ndc.z>1){
   rx.tagEl.style.display='none';
   if(rx.tickEl)rx.tickEl.setAttribute('d','');
   continue;
  }
  rx.tagEl.style.display='';
  const ax=(ndc.x*.5+.5)*w,ay=(-ndc.y*.5+.5)*h;
  const halfW=Math.max(46,(rx.tagEl.offsetWidth||110)*.5);
  vis.push({item:{rank:0,tagEl:rx.tagEl,tickEl:rx.tickEl},ax,ay,tx:ax,ty:ay-10,halfW});
 }
 const tagH=opts.embedded?23:compact?19:24;
 const bannerEl=$('#deploy-banner');
 let bLeft=-1,bRight=-1,bSafeBase=12;
 if(bannerEl&&!bannerEl.hidden){
  const br=bannerEl.getBoundingClientRect();
  const relBottom=br.bottom-rect.top,relTop=br.top-rect.top;
  if(relBottom>4&&relTop<h*.45){
   bLeft=br.left-rect.left;
   bRight=br.right-rect.left;
   bSafeBase=Math.min(h*.44,relBottom+10);
  }
 }
 const minTopFor=(x,hw)=>((bRight>bLeft&&x+hw+4>bLeft&&x-hw-4<bRight)?bSafeBase:12)+tagH;
 for(const v of vis){
  const mTop=minTopFor(v.tx,v.halfW);
  if(v.ty<mTop)v.ty=mTop+(v.item.rank%2)*12;
 }
 vis.sort((a,b)=>a.ay-b.ay||a.ax-b.ax);
 for(let pass=0;pass<16;pass++){
  for(let i=0;i<vis.length;i++){
   for(let j=i+1;j<vis.length;j++){
    const a=vis[i],b=vis[j];
    const minX=a.halfW+b.halfW+5,dx=b.tx-a.tx,dy=b.ty-a.ty;
    if(Math.abs(dx)<minX&&Math.abs(dy)<tagH){
     const ma0=minTopFor(a.tx,a.halfW),pinnedTop=a.ty<=ma0+3||b.ty<=minTopFor(b.tx,b.halfW)+3;
     const pushY=(tagH-Math.abs(dy))*(pinnedTop?.68:.55)+1.2;
     if(a.ty<=b.ty){if(!pinnedTop)a.ty-=pushY*.55;b.ty+=pushY*(pinnedTop?.95:.45);}
     else{if(!pinnedTop)b.ty-=pushY*.55;a.ty+=pushY*(pinnedTop?.95:.45);}
     const sign=dx>=0?1:-1,pushX=Math.min(8,(minX-Math.abs(dx))*.36+2.6);
     a.tx-=sign*pushX;b.tx+=sign*pushX;
     const ma=minTopFor(a.tx,a.halfW),mb=minTopFor(b.tx,b.halfW);
     if(a.ty<ma){const d=ma-a.ty;a.ty=ma;b.ty=Math.max(b.ty,ma+Math.min(tagH,d*.85));}
     if(b.ty<mb)b.ty=mb;
    }
   }
  }
 }
 for(const v of vis){
  const cx=THREE.MathUtils.clamp(v.tx,v.halfW+6,w-v.halfW-6);
  const cy=THREE.MathUtils.clamp(v.ty,minTopFor(cx,v.halfW),h-10);
  if(v.parts){
   for(const [i,{pin,w:tagWidth}] of v.parts.entries()){
    const tx=cx+(i===0?-1:1)*(v.halfW-tagWidth*.5);
    pin.item.tagEl.style.left=tx.toFixed(1)+'px';
    pin.item.tagEl.style.top=cy.toFixed(1)+'px';
    if(!pin.item.tickEl)continue;
    const columns=deploymentLayer==='memory';
    const anchor=columns?pin:v;
    const x=columns?tx:cx;
    if(columns||i===0)pin.item.tickEl.setAttribute('d',`M${anchor.ax.toFixed(1)},${anchor.ay.toFixed(1)} L${x.toFixed(1)},${(cy+1).toFixed(1)}`);
   }
   continue;
  }
  v.item.tagEl.style.left=`${cx.toFixed(1)}px`;
  v.item.tagEl.style.top=`${cy.toFixed(1)}px`;
  if(v.item.tickEl){
   if(Math.hypot(cx-v.ax,cy-v.ay)>6){
    v.item.tickEl.setAttribute('d',`M${v.ax.toFixed(1)},${v.ay.toFixed(1)} L${cx.toFixed(1)},${(cy+1).toFixed(1)}`);
   }else v.item.tickEl.setAttribute('d','');
  }
 }
}

function evaluateDeployPlanHealth(plan){
 const {C,usedGiB:used,physOverflow:physOver,isOom}=evaluateStageOomState(plan);
 const headroom=Math.max(0,C-used);
 const explicitHeadroomRisk=(plan.oomStatus==='headroom_risk'||Boolean(plan.headroomRisk))&&!plan.headroomOverflow&&plan.oomStatus!=='headroom_overflow';
 const hardBudgetOom=['weights_exceed_budget','weights_plus_activation_exceed_budget','non_kv_exceeds_budget','headroom_overflow'].includes(plan.oomStatus);
 const hasAdmissionOrTightWarn=['insufficient_for_single_max_len_seq','tight_budget_oom_risk'].includes(plan.oomStatus);
 const hasHeadroomRisk=!isOom&&explicitHeadroomRisk;
 const oomLabel=hardBudgetOom?DEPLOY_OOM_LABELS[plan.oomStatus]:(plan.headroomOverflow||physOver?DEPLOY_OOM_LABELS.headroom_overflow:'超出 u 预算上限');
 const alerts=[];
 if(plan.q1Blocked)alerts.push({text:'配置阻断：存在硬件/精度/拓扑不兼容项',isOom:true});
 if(isOom)alerts.push({text:`OOM 超支：${oomLabel}`,isOom:true});
 if(hasAdmissionOrTightWarn)alerts.push({text:`容量/准入告警：${DEPLOY_OOM_LABELS[plan.oomStatus]}`,isOom:false});
 if(hasHeadroomRisk)alerts.push({text:`录图告警：${DEPLOY_OOM_LABELS.headroom_risk}`,isOom:false});
 return {used,headroom,physOver,isOom,hasAdmissionOrTightWarn,hasHeadroomRisk,isWarn:!isOom&&(hasAdmissionOrTightWarn||hasHeadroomRisk),oomLabel,alerts};
}

function formatDeployTopoCompact(plan){
 const parts=[`TP${plan.tp}`];
 if(plan.pp>1)parts.push(`PP${plan.pp}`);
 if(plan.dp>1)parts.push(`DP${plan.dp}`);
 if(plan.pcp>1)parts.push(`PCP${plan.pcp}`);
 if(plan.dcp>1)parts.push(`DCP${plan.dcp}`);
 if(plan.ep)parts.push('EP');
 return parts.join('·');
}

function buildDeployNodeSwitcher(plan,safeNode){
 if(!plan||plan.nodeCount<=1)return null;
 const nSwitch=document.createElement('span');
 nSwitch.className='deploy-node-switcher';
 nSwitch.dataset.testid='deploy-node-selector';
 if(plan.nodeCount<=4){
  for(let n=0;n<plan.nodeCount;n++){
   const nb=document.createElement('button');
   nb.type='button';
   const isActive=level===2&&safeNode===n;
   nb.className='deploy-node-pill'+(isActive?' is-active':'');
   nb.dataset.testid=`deploy-node-pill-${n}`;
   nb.dataset.node=String(n);
   nb.setAttribute('aria-pressed',String(isActive));
   nb.textContent=`Node #${n}`;
   nb.onclick=()=>level==='cluster'?enterDeployClusterNode(n):selectDeployNode(n);
   nSwitch.append(nb);
  }
 }else{
  const sel=document.createElement('select');
  sel.className='deploy-node-select';
  sel.dataset.testid='deploy-node-select';
  sel.setAttribute('aria-label','选择节点查看对应 Ranks');
  for(let n=0;n<plan.nodeCount;n++){
   const opt=document.createElement('option');
   opt.value=String(n);
   opt.textContent=`Node #${n} (R${n*plan.ranksPerNode}–R${Math.min(plan.totalRanks,(n+1)*plan.ranksPerNode)-1})`;
   if(n===safeNode)opt.selected=true;
   sel.append(opt);
  }
  sel.onchange=()=>level==='cluster'?enterDeployClusterNode(Number(sel.value)):selectDeployNode(Number(sel.value));
  nSwitch.append(sel);
 }
 return nSwitch;
}

function updateDeployBanner(){
 if(opts.embedded)return;
 const banner=$('#deploy-banner');
 if(!banner)return;
 const plan=getActiveDeployPlan();
 if(!deploySession||!plan){
  banner.hidden=true;
  delete rootEl.dataset.deploy;
  return;
 }
 rootEl.dataset.deploy='true';
 banner.hidden=false;
 banner.replaceChildren();
 ensureDeployShardStyles();
 const makeSep=()=>{const s=document.createElement('span');s.className='deploy-capsule-sep';s.setAttribute('aria-hidden','true');return s;};
 const makeCrumb=(label,active,testId,onClick)=>{
  const b=document.createElement('button');
  b.type='button';
  b.className='deploy-crumb-btn'+(active?' is-active':'');
  b.dataset.testid=testId;
  b.setAttribute('aria-pressed',String(active));
  b.textContent=label;
  b.onclick=onClick;
  return b;
 };
 const makeBadge=(label,testId)=>{
  const s=document.createElement('span');
  s.className='deploy-capsule-badge';
  if(testId)s.dataset.testid=testId;
  s.textContent=label;
  return s;
 };
 const makeStatus=(label,isOom)=>{
  const s=document.createElement('span');
  s.className='deploy-capsule-status '+(isOom?'is-oom':'is-warn');
  s.textContent=label;
  return s;
 };

 const left=document.createElement('nav');
 left.className='deploy-capsule-group';
 left.dataset.testid='deploy-breadcrumbs';
 left.setAttribute('aria-label','3D 集群与双池导航');
 const mid=document.createElement('div');
 mid.className='deploy-capsule-group is-summary';
 const right=document.createElement('div');
 right.className='deploy-capsule-group is-actions';

 if(level==='pd-overview'&&deploySession.mode==='pd'){
  const pPool=deploySession.prefill,dPool=deploySession.decode;
  const pShort=MODELS[pPool.targetModel]?.short||pPool.cardId;
  const dShort=MODELS[dPool.targetModel]?.short||dPool.cardId;
  const connShort={MooncakeConnectorV1:'Mooncake V1',MooncakeLayerwiseConnector:'Mooncake LW',NixlConnector:'NIXL'}[deploySession.connector]||'Mooncake V1';
  const pHealth=evaluateDeployPlanHealth(pPool),dHealth=evaluateDeployPlanHealth(dPool);
  left.append(makeBadge('PD 双池全景','crumb-pd-overview'));
  const sum=document.createElement('span');
  sum.className='deploy-capsule-summary';
  sum.textContent=`${deploySession.modelName} · ${pPool.instanceCount}P(${pShort} TP${pPool.tp}) ⇄ ${dPool.instanceCount}D(${dShort} TP${dPool.tp}) · ${connShort}`;
  mid.append(sum);
  if(deploySession.pdCrossBlocked)mid.append(makeStatus('跨池阻断',true));
  else if(pHealth.isOom||dHealth.isOom||pPool.q1Blocked||dPool.q1Blocked)mid.append(makeStatus('OOM/阻断',true));
  else if(pHealth.isWarn||dHealth.isWarn)mid.append(makeStatus('告警',false));
  right.append(
   makeCrumb('P 池单机',false,'crumb-pd-prefill',()=>enterDeployPoolSingleNode('prefill',0)),
   makeCrumb('D 池单机',false,'crumb-pd-decode',()=>enterDeployPoolSingleNode('decode',0))
  );
  banner.append(left,makeSep(),mid,makeSep(),right);
  return;
 }

 const targetInfo=MODELS[plan.targetModel];
 if(level!=='cluster'&&currentModel!==plan.targetModel){
  left.append(makeBadge('硬件对比'));
  const sum=document.createElement('span');
  sum.className='deploy-capsule-summary';
  sum.textContent=`${plan.modelName} · 当前浏览 ${MODELS[currentModel].short}（已隐藏显存柱）`;
  mid.append(sum);
  const btn=document.createElement('button');
  btn.type='button';btn.className='deploy-action-btn';btn.dataset.testid='deploy-restore-model';
  btn.textContent=`切回 ${targetInfo.short}`;
  btn.onclick=async()=>{
   if(level!==2)level=2;
   await loadModel(plan.targetModel);
  };
  right.append(btn);
  banner.append(left,makeSep(),mid,makeSep(),right);
  return;
 }

 const safeNode=Math.max(0,Math.min(plan.nodeCount-1,selectedDeployNode));
 if(safeNode!==selectedDeployNode)selectedDeployNode=safeNode;
 const nStart=safeNode*plan.ranksPerNode;
 const nEnd=Math.min(plan.totalRanks,nStart+plan.ranksPerNode);
 const health=evaluateDeployPlanHealth(plan);
 const topoCompact=formatDeployTopoCompact(plan);

 if(level==='cluster'){
  left.append(makeBadge(`集群全景 (${plan.nodeCount}机)`,'crumb-cluster-overview'));
  const sum=document.createElement('span');
  sum.className='deploy-capsule-summary';
  sum.textContent=`${plan.modelName} · ${topoCompact} · ${plan.totalRanks}R (${targetInfo?.short||plan.cardId})`;
  mid.append(sum);
 }else{
  if(deploySession.mode==='pd'){
   left.append(
    makeCrumb('← PD 全景',false,'crumb-pd-overview',()=>enterMacroOverview()),
    makeCrumb('P 池',activeDeployPoolRole==='prefill','crumb-pd-prefill',()=>enterDeployPoolSingleNode('prefill',0)),
    makeCrumb('D 池',activeDeployPoolRole==='decode','crumb-pd-decode',()=>enterDeployPoolSingleNode('decode',0))
   );
  }else if(plan.nodeCount>1){
   left.append(makeCrumb('← 集群全景',false,'crumb-cluster-overview',()=>enterMacroOverview()));
  }else{
   left.append(makeBadge('单机透视'));
  }
  const sum=document.createElement('span');
  sum.className='deploy-capsule-summary';
  const rankRange=plan.nodeCount>1?`R${nStart}–R${nEnd-1}/${plan.totalRanks}R`:`${plan.totalRanks}/${plan.ranksPerNode}R · ${targetInfo?.short||plan.cardId}`;
  sum.textContent=`${plan.modelName} · ${topoCompact} · ${rankRange}`;
  mid.append(sum);
 }

 if(plan.q1Blocked)mid.append(makeStatus('配置阻断',true));
 else if(health.isOom)mid.append(makeStatus('OOM',true));
 else if(health.isWarn)mid.append(makeStatus('告警',false));

 const nodeSwitch=buildDeployNodeSwitcher(plan,safeNode);
 if(nodeSwitch)right.append(nodeSwitch);
 if(level!==2&&level!=='cluster'){
  const lBtn=document.createElement('button');
  lBtn.type='button';lBtn.className='deploy-action-btn';
  lBtn.textContent='展开显存柱 →';
  lBtn.onclick=()=>setLevel(2);
  right.append(lBtn);
 }

 if(right.childElementCount>0){
  banner.append(left,makeSep(),mid,makeSep(),right);
 }else{
  banner.append(left,makeSep(),mid);
 }
}

function buildDeployLegendEl(items){
 const legend=document.createElement('div');
 legend.className='deploy-legend';
 for(const [col,lbl,shape] of items){
  const sw=document.createElement('span');sw.className='deploy-swatch';
  const ic=document.createElement('i');
  if(shape==='u')ic.className='is-u';
  else if(shape==='arc'){ic.className='is-arc';ic.style.background=col;}
  else ic.style.background=col;
  sw.append(ic,document.createTextNode(lbl));
  legend.append(sw);
 }
 return legend;
}

function updateDeployPanelSummary(){
 if(opts.embedded)return;
 const panelEl=$('.panel');
 if(!panelEl)return;
 let box=$('#deploy-panel-summary');
 const plan=getActiveDeployPlan();
 if(!deploySession||!plan){
  if(box){box.hidden=true;box.replaceChildren();}
  return;
 }
 ensureDeployShardStyles();
 if(!box){
  box=document.createElement('section');
  box.id='deploy-panel-summary';
  box.dataset.testid='deploy-panel-summary';
  box.setAttribute('aria-label','部署方案显存与图例总账');
  const shardCard=$('#deploy-shard-card');
  if(shardCard&&shardCard.parentElement===panelEl)shardCard.after(box);
  else panelEl.prepend(box);
 }
 box.hidden=false;
 box.replaceChildren();
 const makeStat=(label,value,full=false)=>{
  const d=document.createElement('div');
  d.className='deploy-panel-stat'+(full?' is-full':'');
  const sm=document.createElement('small');sm.textContent=label;
  const st=document.createElement('strong');st.textContent=value;
  d.append(sm,st);
  return d;
 };
 const appendAlerts=alerts=>{
  if(!alerts.length)return;
  const wrap=document.createElement('div');
  wrap.className='deploy-panel-alerts';
  for(const a of alerts){
   const item=document.createElement('div');
   item.className='deploy-panel-alert'+(a.isOom?' is-oom':'');
   item.textContent=a.text;
   wrap.append(item);
  }
  box.append(wrap);
 };

 if(level==='pd-overview'&&deploySession.mode==='pd'){
  const pPool=deploySession.prefill,dPool=deploySession.decode;
  const spec=resolveCustomSpecOverride(DEPLOY_MODEL_SPECS[deploySession.modelKey]||DEPLOY_MODEL_SPECS['qwen3-8b']);
  const conn=describePdConnector(deploySession.connector,deploySession.pdCrossBlocked,pPool,dPool,spec,deploySession.kvHeadMergeRatio);
  const pHealth=evaluateDeployPlanHealth(pPool),dHealth=evaluateDeployPlanHealth(dPool);
  const head=document.createElement('div');head.className='deploy-panel-head';
  const ttl=document.createElement('b');ttl.textContent='PD 异构双池显存总账';
  const badge=document.createElement('span');
  const blockedOrOom=deploySession.pdCrossBlocked||pHealth.isOom||dHealth.isOom||pPool.q1Blocked||dPool.q1Blocked;
  const anyWarn=!blockedOrOom&&(pHealth.isWarn||dHealth.isWarn);
  badge.className='deploy-panel-badge'+(blockedOrOom?' is-oom':(anyWarn?' is-warn':''));
  badge.textContent=deploySession.pdCrossBlocked?'跨池阻断':(blockedOrOom?'OOM/阻断':(anyWarn?'容量告警':'可启动'));
  head.append(ttl,badge);
  box.append(head);

  const pdAlerts=[];
  if(deploySession.pdCrossBlocked)pdAlerts.push({text:`跨池阻断：${conn.blockReason}`,isOom:true});
  for(const a of pHealth.alerts)pdAlerts.push({text:`[P 池] ${a.text}`,isOom:a.isOom});
  for(const a of dHealth.alerts)pdAlerts.push({text:`[D 池] ${a.text}`,isOom:a.isOom});
  appendAlerts(pdAlerts);

  const grid=document.createElement('div');grid.className='deploy-panel-grid';
  grid.append(
   makeStat(`P 池单 Rank (${pPool.totalDeviceGiB??pPool.cardGiB}G, u=${pPool.u.toFixed(2)})`,`权重 ${pPool.weightGiB.toFixed(1)}G · KV ${pPool.kvGiB.toFixed(1)}G · 运行 ${pPool.runtimeGiB.toFixed(1)}G`,true),
   makeStat(`D 池单 Rank (${dPool.totalDeviceGiB??dPool.cardGiB}G, u=${dPool.u.toFixed(2)})`,`权重 ${dPool.weightGiB.toFixed(1)}G · KV ${dPool.kvGiB.toFixed(1)}G · 运行 ${dPool.runtimeGiB.toFixed(1)}G`,true),
   makeStat('KV 通道映射',conn.tpMap,true),
   makeStat('传输方向',conn.isPush?'P 逐层推送 → D 预分配':'D 主动 RDMA 拉取',!(Number.isFinite(deploySession.singleReqTransferMiB)&&deploySession.singleReqTransferMiB>0))
  );
  if(Number.isFinite(deploySession.singleReqTransferMiB)&&deploySession.singleReqTransferMiB>0){
   grid.append(makeStat('单请求 KV 传输',`${deploySession.singleReqTransferMiB.toFixed(1)} MiB`));
  }
  box.append(grid);
  box.append(buildDeployLegendEl([
   ['#c78300','权重','box'],
   ['#4c65b6','KV Cache','box'],
   ['#9a4b86','运行态/图/HCCL','box'],
   [deploySession.pdCrossBlocked?'#b54237':'#087f73',deploySession.pdCrossBlocked?'RDMA 阻断通道':'RDMA KV 走廊（点击左右池钻入）','arc']
  ]));
  return;
 }

 if(level!=='cluster'&&currentModel!==plan.targetModel){
  const targetInfo=MODELS[plan.targetModel];
  const head=document.createElement('div');head.className='deploy-panel-head';
  const ttl=document.createElement('b');ttl.textContent='部署显存透视已暂停';
  const badge=document.createElement('span');badge.className='deploy-panel-badge is-warn';badge.textContent='硬件对比中';
  head.append(ttl,badge);
  box.append(head);
  appendAlerts([{text:`当前浏览 ${MODELS[currentModel].name}；原部署方案针对 ${targetInfo.name}，点顶部胶囊可一键切回。`,isOom:false}]);
  return;
 }

 const safeNode=Math.max(0,Math.min(plan.nodeCount-1,selectedDeployNode));
 const nStart=safeNode*plan.ranksPerNode;
 const nEnd=Math.min(plan.totalRanks,nStart+plan.ranksPerNode);
 const health=evaluateDeployPlanHealth(plan);

 const head=document.createElement('div');head.className='deploy-panel-head';
 const ttl=document.createElement('b');
 ttl.textContent=level==='cluster'
  ?'多机集群显存总账'
  :(deploySession.mode==='pd'?(activeDeployPoolRole==='decode'?'Decode 池单机显存总账':'Prefill 池单机显存总账'):'单卡显存与并行总账');
 const badge=document.createElement('span');
 badge.className='deploy-panel-badge'+(health.isOom||plan.q1Blocked?' is-oom':(health.isWarn?' is-warn':''));
 badge.textContent=plan.q1Blocked?'配置阻断':(health.isOom?'OOM 超支':(health.isWarn?'容量告警':'装得下'));
 head.append(ttl,badge);
 box.append(head);
 appendAlerts(health.alerts);

 const grid=document.createElement('div');grid.className='deploy-panel-grid';
 const dualTxt=plan.diesPerSlot>1?` · 单槽双${plan.dieWord}`:'';
 const mapText=plan.totalRanks>plan.ranksPerNode
  ?(level==='cluster'?`${plan.nodeCount} 台整机 · 共 ${plan.totalRanks} Ranks`:`Node #${safeNode} · R${nStart}–R${nEnd-1} / ${plan.totalRanks}R`)
  :`${plan.totalRanks}/${plan.ranksPerNode}R · 激活 ${plan.activePhysicalSlots}/${plan.physicalSlots} 槽${dualTxt}`;
 grid.append(
  makeStat(plan.totalDeviceGiB!==undefined?'单 Rank 可见容量':'单 Rank 容量',`${plan.totalDeviceGiB??plan.cardGiB} GiB (u=${plan.u.toFixed(2)})`),
  makeStat('常驻权重',`${plan.weightGiB.toFixed(2)} GiB`),
  makeStat('可用 KV Cache',`${plan.kvGiB.toFixed(2)} GiB`),
  makeStat('运行态/图/HCCL',`${plan.runtimeGiB.toFixed(2)} GiB${plan.postKvGiB===undefined?'':`（含录图和裕度 ${plan.postKvGiB.toFixed(2)} GiB）`}`),
  makeStat('物理余量',`${health.headroom.toFixed(2)} GiB`),
  makeStat('卡槽与 Rank 映射',mapText)
 );
 box.append(grid);

 if(level!=='cluster'){
  const ranksWrap=document.createElement('div');
  ranksWrap.className='deploy-panel-ranks';
  ranksWrap.dataset.testid='deploy-rank-selector';
  const rLabel=document.createElement('div');
  rLabel.className='deploy-rank-bar-label';
  const hintTxt=selectedDeployRank===null?'点选 Rank 查看切分卡':`已展开 Rank ${selectedDeployRank}`;
  rLabel.innerHTML=`<span>单卡切分透视 (Node #${safeNode})</span><span>${hintTxt}</span>`;
  const rBar=document.createElement('div');
  rBar.className='deploy-rank-bar';
  const useShortPill=(nEnd-nStart)>8||plan.nodeCount>1;
  for(let r=nStart;r<nEnd;r++){
   const rb=document.createElement('button');
   rb.type='button';
   rb.className='deploy-rank-pill'+(selectedDeployRank===r?' is-active':'');
   rb.dataset.testid=`deploy-rank-pill-${r}`;
   rb.dataset.rank=String(r);
   rb.setAttribute('aria-label',`Rank ${r}`);
   rb.setAttribute('aria-pressed',String(selectedDeployRank===r));
   rb.textContent=useShortPill?`R${r}`:`Rank ${r}`;
   rb.onclick=()=>selectDeployRank(selectedDeployRank===r?null:r);
   rBar.append(rb);
  }
  ranksWrap.append(rLabel,rBar);
  box.append(ranksWrap);
 }

 const items=[['#c78300','权重','box'],['#9a4b86','运行态/录图/HCCL','box'],['#4c65b6','KV Cache','box'],['','1−u 预留虚框','u']];
 if(level==='cluster'){
  const cSpec=resolveCustomSpecOverride(DEPLOY_MODEL_SPECS[plan.modelKey]||DEPLOY_MODEL_SPECS['qwen3-8b']);
  const isMoeFlatDp=Boolean(cSpec.moe&&plan.dp>1&&!plan.ep);
  if(plan.pp>1)items.push(['#9a4b86','跨机 PP 紫线','arc']);
  if(plan.ep||isMoeFlatDp||plan.tp*plan.pcp>plan.ranksPerNode)items.push(['#087f73',isMoeFlatDp?'跨机 MoE DP/TP 青线':'跨机 EP/TP 青线','arc']);
  if(plan.dp>1&&!plan.ep&&!isMoeFlatDp)items.push(['#5b75a6','跨机 DP 蓝虚线','arc']);
 }else{
  if(plan.tp>1)items.push(['#087f73',plan.pcp>1?'TP/PCP 组内通信':'TP 组内通信','arc']);
  else if(plan.pcp>1)items.push(['#087f73','PCP 上下文组通信','arc']);
  if(plan.pp>1||(plan.dp>1&&plan.ep))items.push(['#9a4b86','PP/EP 跨组互联','arc']);
  if(plan.dp>1&&!plan.ep)items.push(['#5b75a6','DP 副本分组','arc']);
  if(plan.pp>1)items.push(['#c78300',plan.ppStageBars?.length?'按各 PP 段显存估算':'PP>1 柱高=瓶颈段峰值','box']);
 }
 if(health.isOom)items.push(['#b54237',health.physOver?'超出物理显存 OOM':'越过 u 预算上限警示','box']);
 box.append(buildDeployLegendEl(items));
}

const WEIGHT_ANATOMY_BUCKETS=[
 ['attn','Attention','#0B877D'],
 ['dense','稠密 FFN','#4a7c6f'],
 ['routed','路由专家','#c78300'],
 ['eplb','EPLB 冗余','#d95f02'],
 ['shared','共享专家','#8c6d1f'],
 ['embed','词表/LM Head','#4c65b6'],
 ['norm','Norm/Router','#7a8580'],
 ['scale','量化 Scale','#9a4b86'],
 ['nz','NZ 对齐','#b54237'],
 ['engram','Engram HBM','#5b75a6']
];
function buildWeightAnatomyEl(anatomy,stageW){
 if(!anatomy)return null;
 const nonZero=WEIGHT_ANATOMY_BUCKETS.map(([k,lbl,col])=>({k,lbl,col,val:anatomy[k]||0})).filter(x=>x.val>0.0005);
 const sum=nonZero.reduce((acc,x)=>acc+x.val,0);
 if(!nonZero.length||sum<=0)return null;
 const box=document.createElement('div');
 box.className='deploy-anatomy-box';
 box.dataset.testid='deploy-weight-anatomy';
 const hd=document.createElement('div');
 hd.className='deploy-anatomy-head';
 hd.innerHTML=`<b>单卡权重解剖 (GiB)</b><span>合计 ${(stageW??sum).toFixed(2)} GiB</span>`;
 const bar=document.createElement('div');
 bar.className='deploy-anatomy-bar';
 const leg=document.createElement('div');
 leg.className='deploy-anatomy-legend';
 for(const item of nonZero){
  const pct=Math.max(1,(item.val/sum)*100);
  const seg=document.createElement('span');
  seg.className='deploy-anatomy-seg';
  seg.style.width=`${pct.toFixed(2)}%`;
  seg.style.background=item.col;
  seg.title=`${item.lbl}: ${item.val.toFixed(3)} GiB`;
  bar.append(seg);
  const li=document.createElement('span');
  li.className='deploy-anatomy-item';
  li.innerHTML=`<i style="background:${item.col}"></i>${item.lbl} ${item.val.toFixed(2)}G`;
  leg.append(li);
 }
 box.append(hd,bar,leg);
 return box;
}
function updateDeployShardCard(){
 if(opts.embedded)return;
 const panelEl=$('.panel');
 if(!panelEl)return;
 let card=$('#deploy-shard-card');
 const plan=getActiveDeployPlan();
 if(!plan||currentModel!==plan.targetModel||level!==2||selectedDeployRank===null){
  if(card){card.hidden=true;card.replaceChildren();}
  return;
 }
 ensureDeployShardStyles();
 if(!card){
  card=document.createElement('section');
  card.id='deploy-shard-card';
  card.dataset.testid='deploy-rank-shard-card';
  card.setAttribute('aria-label','单卡权重与缓存切分卡');
  panelEl.prepend(card);
 }
 const info=computeDeployRankShard(plan,selectedDeployRank,selectedDeployNode);
 card.hidden=false;
 card.replaceChildren();
 const head=document.createElement('div');head.className='deploy-shard-head';
 const title=document.createElement('b');title.textContent=`单卡权重与缓存切分卡 · Rank ${info.rank}`;
 const closeBtn=document.createElement('button');
 closeBtn.type='button';closeBtn.className='deploy-shard-close';closeBtn.dataset.testid='deploy-shard-close';
 closeBtn.textContent='收起 ×';
 closeBtn.onclick=()=>selectDeployRank(null);
 head.append(title,closeBtn);

 const badges=document.createElement('div');badges.className='deploy-shard-badges';
 const bGroup=document.createElement('span');bGroup.className='deploy-shard-badge';bGroup.textContent=info.groupBadge;
 const bSlot=document.createElement('span');bSlot.className='deploy-shard-badge is-slot';bSlot.textContent=info.slotLabel;
 badges.append(bGroup,bSlot);
 if(info.kvWarnBadge){
  const bKv=document.createElement('span');bKv.className='deploy-shard-badge is-warn';bKv.textContent=info.kvWarnBadge;
  badges.append(bKv);
 }
 if(info.multiNodeNote){
  const bNode=document.createElement('span');bNode.className='deploy-shard-badge is-warn';bNode.textContent=info.multiNodeNote;
  badges.append(bNode);
 }

 const anatomyEl=buildWeightAnatomyEl(info.anatomy,info.stageBar?info.stageBar.wGiB:plan.weightGiB);

 const rows=document.createElement('div');rows.className='deploy-shard-rows';
 const addRow=(cls,lbl,val)=>{
  const row=document.createElement('div');row.className='deploy-shard-row'+(cls?' '+cls:'');
  const sm=document.createElement('small');sm.textContent=lbl;
  const sp=document.createElement('span');sp.textContent=val;
  row.append(sm,sp);rows.append(row);
 };
 addRow('','PP 流水层区间',info.ppText);
 addRow('is-kv','TP 矩阵切分与 KV 头归属',`${info.tpText}；${info.kvText}`);
 addRow('is-moe','MoE 专家 / FFN 驻留',info.moeText);
 addRow('is-comm','组内与跨段通信角色',info.commText);

 const foot=document.createElement('div');foot.className='deploy-shard-foot';
 if(info.ppBudgetNote){
  const ppNote=document.createElement('small');ppNote.textContent=info.ppBudgetNote;
  foot.append(ppNote);
 }
 const note=document.createElement('small');note.textContent=info.boundaryNote;
 foot.append(note);
 if(info.isLocal){
  const tdBtn=document.createElement('button');
  tdBtn.type='button';tdBtn.className='deploy-shard-teardown';
  tdBtn.textContent='独立拆解此物理模组 →';
  tdBtn.onclick=()=>{
   const col=deployColEntries.find(c=>c.active&&c.rank===info.rank);
   if(col?.part){selection=col.part;setLevel(3);}
  };
  foot.append(tdBtn);
 }
 if(anatomyEl)card.append(head,badges,anatomyEl,rows,foot);
 else card.append(head,badges,rows,foot);
 panelEl.scrollTop=0;
}

function rebuild(){
 clearHover();
 deployMacro.clear();
 hasSyncedDeployMats=false;
 disposeGroup(cabinetRoot);
 disposeGroup(serverRoot);
 disposeGroup(focusRoot);
 disposeGroup(overlayRoot);
 disposeGroup(dieFlowRoot);
 dieFlowEntries=[];
 dieFlowSpec=null;
 dieFlowPhase=DIE_FLOW_REDUCE_MOTION?.52:0;
 dieFlowLastTs=0;
 dieFlowPlaying=dieFlowMode!=='off'&&!DIE_FLOW_REDUCE_MOTION;
 clearDeployLabels();
 deployColEntries=[];deployArcEntries=[];deployRearExits=[];activeDeployPartSet=new Set();deployPickables=[];
 if(guideDotsMesh)guideDotsMesh.visible=false;
 if(guideLinesObj)guideLinesObj.visible=false;
 const p=MODELS[currentModel];
 cabinet=configure(templates.cabinet.clone(true),true);
 cabinetRoot.add(cabinet);
 cabinetDoor=null;
 cabinet.traverse(o=>{if(o.userData.kind==='door')cabinetDoor=o;});
 doorOpen=false;doorAngle=0;doorMotion=null;
 doorButton.textContent='打开柜门';
 doorButton.setAttribute('aria-expanded','false');

 const servers=new THREE.Group();
 cabinetRoot.add(servers);
 for(let i=0;i<p.slots;i++){
  const shell=pruneShell(templates[currentModel].clone(true),p.file==='gb200-nvl72');
  const trayY=p.file==='gb200-nvl72'
   ?(i<10?0.75+i*0.56:11.45+(i-10)*0.56)
   :(0.75+i*p.u*.4445);
  shell.position.set(0,trayY,0);
  configure(shell,true);
  servers.add(shell);
 }
 cabinetRoot.add(buildRackAccessories(p));

 server=configure(templates[currentModel].clone(true),true);
 server.position.y=.23;
 serverRoot.add(server);
 collect();
 buildDeployOverlay();
 defaultModule();
 applyLevel();
}

function defaultModule(){
 const p=MODELS[currentModel];
 selection=parts.find(o=>o.userData.kind===p.chip.toLowerCase())||parts[0];
}

function applySpread(){
 invalidate(true);
 if(!server)return;
 server.traverse(o=>{
  const u=o.userData;
  if(!u.kind||!u.home)return;
  o.position.copy(u.home);
  o.rotation.x=u.homeRotX||0;
  o.visible=true;
  if(level===2&&!(opts.embedded&&MODELS[currentModel].file!=='atlas-800-3000')){
   const isRearBay=(u.kind==='psu'||u.kind==='network'||(u.kind==='nvswitch'&&currentModel==='gb200-nvl72'))&&(u.explodeY||0)>0;
   if(isRearBay){
    const p1=0.40,z1=0.72;
    const zFrac=spread<=p1?(spread/p1)*z1:z1+(1-z1)*((spread-p1)/(1-p1));
    const yFrac=spread<=p1?0:(spread-p1)/(1-p1);
    o.position.y+=(u.explodeZ||0)*yFrac;
    o.position.z-=(u.explodeY||0)*zFrac;
   }else{
    o.position.y+=(u.explodeZ||0)*spread;
    o.position.z-=(u.explodeY||0)*spread;
   }
   if(isDeployOverlayActive()&&MODELS[currentModel]?.u>=8&&(u.kind==='npu'||u.kind==='board')){
    o.position.y+=1.35*spread;
   }
  }
  if(u.kind==='lid')o.visible=level!==2;
 });
 isolateBoard();
 rebuildGuides();
 updateDeployOverlayPositions();

 if(focused){
  focused.traverse(o=>{
   const u=o.userData;
   if(!u.home)return;
   if(u.kind==='cooler'){
    o.visible=level!==4;
    o.position.copy(u.home);
    if(level===3)o.position.y+=Math.min(1,spread/.62)*.92;
   }else if(u.kind==='ihs'){
    o.visible=level!==4;
    o.position.copy(u.home);
    o.rotation.x=u.homeRotX||0;
    if(level===3){
     o.position.y+=Math.max(0,(spread-.48)/.52)*.42;
    }
   }
  });
 }
}

function setFocus(part){
 selection=part;
 disposeGroup(focusRoot);
 focused=configure(part.clone(true),true);
 focused.position.set(0,.23,0);
 focusRoot.add(focused);
 focused.traverse(o=>{
  if(o.isMesh){
   o.userData.ownGeo=false;
   if(o.userData.ownMat){
    o.material=o.material.clone();
    if(o.userData.origEmissive!==undefined)o.material.emissive?.setHex(o.userData.origEmissive);
   }
  }
  if(o.userData.kind==='cooler'||o.userData.kind==='ihs'){
   o.userData.home=o.position.clone();
   o.userData.homeRotX=o.rotation.x;
  }
 });
 applySpread();
}

function buildDieCallouts(){
 const p=MODELS[currentModel];
 const tagsHost=$('#callout-tags');
 const linesSvg=$('#callout-lines');
 tagsHost.replaceChildren();
 linesSvg.replaceChildren();
 activeCallouts=[];
 if(level!==4||!showCallouts||!focused){
  $('#callouts').hidden=true;
  return;
 }
 $('#callouts').hidden=false;
 for(const item of p.dieCallouts){
  const tag=document.createElement('div');
  tag.className='callout-tag';
  tag.innerHTML=`<b>${item.title}</b><small>${item.sub}</small>`;
  tagsHost.append(tag);
  const path=document.createElementNS(NS,'path');
  path.setAttribute('fill','none');
  path.setAttribute('stroke','#7b5b3e');
  path.setAttribute('stroke-width','1.4');
  path.setAttribute('stroke-dasharray','3 2.5');
  const dot=document.createElementNS(NS,'circle');
  dot.setAttribute('r','3.2');
  dot.setAttribute('fill','#a9553e');
  dot.setAttribute('stroke','#faf7ef');
  dot.setAttribute('stroke-width','1.2');
  linesSvg.append(path,dot);
  activeCallouts.push({item,tag,path,dot});
 }
 projectCallouts();
}

function projectCallouts(){
 if(level!==4||!showCallouts||!activeCallouts.length||!focused)return;
 const rect=$('#stage').getBoundingClientRect();
 const w=rect.width||1,h=rect.height||1;
 const linesSvg=$('#callout-lines');
 linesSvg.setAttribute('viewBox',`0 0 ${w} ${h}`);
 focused.updateMatrixWorld(true);
 for(const entryItem of activeCallouts){
  const {item,tag,path,dot}=entryItem;
  const world=new THREE.Vector3(...item.pos).applyMatrix4(focused.matrixWorld);
  const ndc=world.clone().project(camera);
  const sx=(ndc.x*.5+.5)*w;
  const sy=(-ndc.y*.5+.5)*h;
  const [dx,dy]=item.side;
  const tx=THREE.MathUtils.clamp(w*.5+dx*Math.min(w*.32,215),95,w-95);
  const ty=THREE.MathUtils.clamp(h*.5+dy*Math.min(h*.27,138),54,h-42);
  tag.style.left=`${tx}px`;
  tag.style.top=`${ty}px`;
  const elbowX=tx-dx*58;
  path.setAttribute('d',`M${sx.toFixed(1)},${sy.toFixed(1)} L${elbowX.toFixed(1)},${ty.toFixed(1)} L${tx.toFixed(1)},${ty.toFixed(1)}`);
  dot.setAttribute('cx',sx.toFixed(1));
  dot.setAttribute('cy',sy.toFixed(1));
 }
}

function getDieFlowSpec(modelKey,mode){
 if(mode==='off')return null;
 const pz=modelKey==='h100-nvl-pcie'?-.10:-.02;
 const yS=modelKey==='atlas-800-3000'?.092:(modelKey==='h100-nvl-pcie'?.115:.127);
 const yM=modelKey==='atlas-800-3000'?.075:(modelKey==='h100-nvl-pcie'?.114:.126);
 const yE=.132;
 const yR=.110;
 const seg=(from,to,kind,stage,arch=.022,count=2)=>({from,to,kind,stage,arch,count});
 const legendOf=tracks=>[...new Set(tracks.map(t=>t.kind))];

 if(modelKey==='ascend-950dt'){
  const hbms=[[-.168,yM,pz-.082],[.168,yM,pz-.082],[-.168,yM,pz+.082],[.168,yM,pz+.082]];
  const dies=[[0,yS,pz-.082],[0,yS,pz+.082]];
  const cores=[[-.072,yS,pz-.082],[.072,yS,pz-.082],[-.072,yS,pz+.082],[.072,yS,pz+.082]];
  const ios=[[0,yM,pz-.205],[0,yM,pz+.205]];
  if(mode==='decode'){
   const tracks=[
    seg(hbms[0],dies[0],'weight',0,.020),seg(hbms[1],dies[0],'weight',0,.020),
    seg(hbms[2],dies[1],'weight',0,.020),seg(hbms[3],dies[1],'kv',0,.020),
    seg(dies[0],cores[0],'act',1,.016),seg(dies[0],cores[1],'act',1,.016),
    seg(dies[1],cores[2],'act',1,.016),seg(dies[1],cores[3],'act',1,.016),
    seg(cores[1],dies[0],'act',2,.018,1),seg(cores[3],dies[1],'kv',2,.018,1)
   ];
   return {tracks,legend:legendOf(tracks),stages:[
    '① 4 栈 UMA 高速内存（4 TB/s）经硅中介层向双 AI Die 128 MB 全芯片 L2 灌入权重与 KV',
    '② 数据落稳后由 L2 分发至双 AI Die Cube/Vector 阵列并行计算',
    '③ 计算结果落回 L2 并同步写回本步新增 KV 状态'
   ]};
  }
  if(mode==='l2'){
   const tracks=[
    seg(dies[0],cores[0],'weight',0,.016),seg(dies[0],cores[1],'weight',0,.016),
    seg(dies[1],cores[2],'weight',0,.016),seg(dies[1],cores[3],'weight',0,.016),
    seg(cores[0],cores[1],'act',1,.024,2),seg(cores[2],cores[3],'act',1,.024,2),
    seg(dies[0],dies[1],'kv',2,.022,2),seg(hbms[0],dies[0],'weight',2,.016,1)
   ];
   return {tracks,legend:legendOf(tracks),stages:[
    '① 热门权重与前缀块直接命中 128 MB 全芯片共享 L2，显著减少外圈 HBM 访问',
    '② 950 CV 融合子系统走核内 L0C→UB 片上直通，中间激活不再绕回 HBM',
    '③ 双 AI Die 间维持片上共享 L2 一致性，仅对未命中冷块低频补齐 HBM'
   ]};
  }
  const tracks=[
   seg(dies[0],ios[0],'comm',0,.022),seg(dies[1],ios[1],'comm',0,.022),
   seg(dies[0],dies[1],'comm',0,.024,2),
   seg(ios[1],[-.255,yE,.62],'comm',1,.034),seg(ios[1],[.255,yE,.62],'comm',1,.034),
   seg(ios[0],[-.22,yR,-.62],'comm',2,.028,1),seg(ios[0],[.22,yR,-.62],'comm',2,.028,1)
  ];
  return {tracks,legend:legendOf(tracks),stages:[
   '① 双 AI Die 计算分片经片间互联汇入南北 2 颗专用 IO Die',
   '② IO Die 汇聚 72×112G HiLink（18 口 Unified Bus，双向 2016 GB/s）出卡',
   '③ 跨卡集合通信与 UBoE / PCIe 5.0 流量经 IO Die 统一卸载转发'
  ]};
 }

 if(modelKey==='atlas-800t-a2'){
  const hbms=[[-.155,yM,pz-.082],[.155,yM,pz-.082],[-.155,yM,pz+.082],[.155,yM,pz+.082]];
  const l2=[[0,yS,pz-.06],[0,yS,pz+.06]];
  const cores=[[-.068,yS,pz-.07],[.068,yS,pz-.07],[-.068,yS,pz+.07],[.068,yS,pz+.07]];
  if(mode==='decode'){
   const tracks=[
    seg(hbms[0],l2[0],'weight',0,.020),seg(hbms[1],l2[0],'weight',0,.020),
    seg(hbms[2],l2[1],'weight',0,.020),seg(hbms[3],l2[1],'kv',0,.020),
    seg(l2[0],cores[0],'act',1,.015),seg(l2[0],cores[1],'act',1,.015),
    seg(l2[1],cores[2],'act',1,.015),seg(l2[1],cores[3],'act',1,.015),
    seg(cores[3],hbms[3],'kv',2,.024,1),seg(cores[0],l2[0],'act',2,.018,1)
   ];
   return {tracks,legend:legendOf(tracks),stages:[
    '① 4 颗 HBM（64 GB · 1.6 TB/s）将本层权重与历史 KV 经硅中介层读入片上 L2',
    '② 经 MTE2 搬入 AI Core 核内 L1/UB 后，Cube 与 Vector 完成当前步计算',
    '③ 910B 分离核将中间结果落回 GM/L2 交接，并把本步新 KV 写回 HBM'
   ]};
  }
  if(mode==='l2'){
   const tracks=[
    seg(l2[0],cores[0],'weight',0,.016),seg(l2[0],cores[1],'weight',0,.016),
    seg(l2[1],cores[2],'weight',0,.016),seg(l2[1],cores[3],'weight',0,.016),
    seg(cores[0],l2[0],'act',1,.018),seg(cores[3],l2[1],'act',1,.018),
    seg(l2[0],l2[1],'kv',2,.018,2),seg(hbms[0],l2[0],'weight',2,.016,1)
   ];
   return {tracks,legend:legendOf(tracks),stages:[
    '① 批内共享权重与公共前缀 KV 命中片上 L2，多核直接就近读取',
    '② 核内计算与 L2 间短距高频往返，吸收重复访存请求',
    '③ 仅对未命中冷块触发外圈 HBM 低频补齐，缓解 HBM 带宽压力'
   ]};
  }
  const tracks=[
   seg(l2[1],[-.255,yE,.62],'comm',0,.036),seg(l2[1],[.255,yE,.62],'comm',0,.036),
   seg(cores[2],l2[1],'act',1,.016),seg(cores[3],l2[1],'act',1,.016),
   seg([.255,yE,.62],l2[1],'comm',2,.038,2)
  ];
  return {tracks,legend:legendOf(tracks),stages:[
   '① SoC 本卡部分和经高速板间连接器发往载板 7 路 HCCS Full Mesh（392 GB/s）',
   '② 机内 8 卡并列完成 TP All-Reduce / All-Gather 分片归约',
   '③ 归约结果经板间连接器回落本卡片上 L2，供下一层残差直接读取'
  ]};
 }

 if(modelKey==='atlas-800i-a3'||modelKey==='dgx-b200'||modelKey==='gb200-nvl72'){
  const isA3=modelKey==='atlas-800i-a3';
  const isGb=modelKey==='gb200-nvl72';
  const hx=isA3?.168:.172;
  const hzs=isA3?[-.173,-.071,.031,.133]:[-.176,-.072,.032,.136];
  const d0=[0,yS,isA3?pz-.105:pz-.108],d1=[0,yS,isA3?pz+.105:pz+.108],br=[0,yS+.002,pz];
  const connL=isGb?[-.22,yR,-.62]:[-.255,yE,isA3?.62:.795];
  const connR=isGb?[.22,yR,-.62]:[.255,yE,isA3?.62:.795];
  if(mode==='decode'){
   const tracks=[
    seg([-hx,yM,hzs[0]],d0,'weight',0,.020),seg([-hx,yM,hzs[1]],d0,'kv',0,.020),
    seg([hx,yM,hzs[0]],d0,'weight',0,.020),seg([hx,yM,hzs[1]],d0,'weight',0,.020),
    seg([-hx,yM,hzs[2]],d1,'weight',0,.020),seg([-hx,yM,hzs[3]],d1,'weight',0,.020),
    seg([hx,yM,hzs[2]],d1,'weight',0,.020),seg([hx,yM,hzs[3]],d1,'kv',0,.020),
    seg(d0,[-.068,yS,d0[2]],'act',1,.016),seg(d0,[.068,yS,d0[2]],'act',1,.016),
    seg(d1,[-.068,yS,d1[2]],'act',1,.016),seg(d1,[.068,yS,d1[2]],'act',1,.016),
    seg(d0,d1,'comm',2,.022,1),
    seg(d0,[-hx,yM,hzs[1]],'kv',2,.020,1),seg(d1,[hx,yM,hzs[3]],'kv',2,.020,1)
   ];
   return {tracks,legend:legendOf(tracks),stages:[
    isA3?'① 两侧 8 栈高带宽显存（128 GB · 3.2 TB/s）并行向双计算晶粒灌入权重与 KV':'① 两侧 8 栈 HBM3e（180 GB · 8 TB/s）经 CoWoS-L 并行喂给双光罩计算晶粒',
    '② 双晶粒内计算阵列同步完成当前 Decode 步的矩阵与注意力计算',
    isA3?'③ 双晶粒按需经中央 D2D 桥做显式协同，并将本步 KV 写回各自本地 HBM':'③ 双光罩晶粒经 10 TB/s NV-HBI 桥维护统一缓存一致性，并将本步 KV 写回 HBM3e'
   ]};
  }
  if(mode==='l2'){
   if(isA3){
    const tracks=[
     seg(d0,[-.070,yS,d0[2]],'weight',0,.016),seg(d0,[.070,yS,d0[2]],'weight',0,.016),
     seg(d1,[-.070,yS,d1[2]],'weight',0,.016),seg(d1,[.070,yS,d1[2]],'weight',0,.016),
     seg([-.070,yS,d0[2]],d0,'act',1,.018),seg([.070,yS,d0[2]],d0,'act',1,.018),
     seg([-.070,yS,d1[2]],d1,'act',1,.018),seg([.070,yS,d1[2]],d1,'act',1,.018),
     seg([-hx,yM,hzs[0]],d0,'weight',2,.016,1),seg([hx,yM,hzs[3]],d1,'weight',2,.016,1)
    ];
    return {tracks,legend:legendOf(tracks),stages:[
     '① 双裸片热门权重与激活分别命中各自片上 L2，就近向本 Die AI Core 供数',
     '② 双裸片在软件侧对应 2 个独立逻辑 NPU，各自在本 Die 片上 L2 域内闭环复用（不同于 B200 统一 L2）',
     '③ 仅未命中冷块分别穿透至各自归属侧的 64 GB HBM 堆栈低频补齐'
    ]};
   }
   const tracks=[
    seg(d0,[-.070,yS,d0[2]],'weight',0,.016),seg(d0,[.070,yS,d0[2]],'weight',0,.016),
    seg(d1,[-.070,yS,d1[2]],'weight',0,.016),seg(d1,[.070,yS,d1[2]],'weight',0,.016),
    seg(d0,d1,'comm',1,.024,2),
    seg(d1,d0,'act',2,.024,1),seg([-hx,yM,hzs[0]],d0,'weight',2,.016,1)
   ];
   return {tracks,legend:legendOf(tracks),stages:[
    '① 热门权重与激活命中双光罩片上共享 L2，多 SM 阵列就近短距复用',
    '② 双光罩统一视图经 10 TB/s NV-HBI 桥接缝零软件干预直通同步缓存',
    '③ 绝大部分访存在封装内闭环吸收，仅极少冷未命中穿透至外侧 8 栈 HBM3e'
   ]};
  }
  const tracks=[
   seg(d0,br,'comm',0,.018,2),seg(d1,br,'comm',0,.018,2),
   seg(isGb?d0:d1,connL,'comm',1,.036,2),seg(isGb?d0:d1,connR,'comm',1,.036,2),
   ...(isGb?[seg(d1,[0,yE,.62],'kv',2,.032,2)]:[seg(connR,d1,'comm',2,.038,2)])
  ];
  return {tracks,legend:legendOf(tracks),stages:[
   isA3?'① 双计算晶粒先经中央 D2D 桥汇聚片间张量':'① 双光罩晶粒经 10 TB/s NV-HBI 桥完成片内汇合',
   isA3?'② 经高速模组连接器汇入 7 路灵衢 (UB) + 1 路 RoCE（双向 784 GB/s）':(isGb?'② 经背部盲插 NVLink 5 接口汇入机柜 9 台 NVLink Switch 72 卡域':'② 经 SXM NVLink 5 引出端直通基板 2 颗 NVSwitch（单卡 1.8 TB/s）'),
   isGb?'③ 同时经前侧 900 GB/s NVLink-C2C 与同托盘 Grace CPU 交换主机内存数据（如 KV 卸载）':'③ 对端归约结果回流封装并落入片上缓存继续下一层前向'
  ]};
 }

 if(modelKey==='atlas-800-3000'){
  const d0=[.06,yS,-.48],d1=[.06,yS,.36],br=[-.22,.090,-.06],pcie=[-.46,.052,.22];
  if(mode==='decode'){
   const tracks=[
    seg([-.18,yM,-.57],d0,'weight',0,.018),seg([.30,yM,-.39],d0,'kv',0,.018),
    seg([-.18,yM,.27],d1,'weight',0,.018),seg([.30,yM,.45],d1,'kv',0,.018),
    seg(d0,[.06,yS+.012,-.42],'act',1,.015),seg(d1,[.06,yS+.012,.42],'act',1,.015),
    seg(d0,[.30,yM,-.57],'kv',2,.018,1),seg(d1,[.30,yM,.27],'kv',2,.018,1)
   ];
   return {tracks,legend:legendOf(tracks),stages:[
    '① 8 颗 LPDDR4X（整卡 408 GB/s）分别向两颗独立昇腾推理芯片供给权重与 KV',
    '② 芯片 0 与芯片 1 在运行时为 2 个独立可见 Device，各自片内并行推理',
    '③ 计算完成写回各自本地 LPDDR4X 通道，双芯内存物理隔离不共享'
   ]};
  }
  if(mode==='l2'){
   const tracks=[
    seg([.02,yS,-.52],[.10,yS,-.44],'weight',0,.016),seg([.02,yS,.32],[.10,yS,.40],'weight',0,.016),
    seg([.10,yS,-.44],[.02,yS,-.44],'act',1,.018),seg([.10,yS,.40],[.02,yS,.40],'act',1,.018),
    seg([-.18,yM,-.39],d0,'weight',2,.016,1),seg([-.18,yM,.45],d1,'weight',2,.016,1)
   ];
   return {tracks,legend:legendOf(tracks),stages:[
    '① 芯片 0 与芯片 1 各自命中片上缓存，消化本地热点复用',
    '② 片内高复用计算闭环减少 LPDDR4X 往返（带宽低于 HBM 卡，局部性更敏感）',
    '③ 未命中块再回落各自专属的 4 颗 LPDDR4X 颗粒补齐'
   ]};
  }
  const tracks=[
   seg(pcie,br,'comm',0,.024,2),
   seg(br,d0,'comm',1,.028,2),seg(br,d1,'comm',1,.028,2),
   seg(d0,br,'comm',2,.024,1),seg(d1,br,'comm',2,.024,1)
  ];
  return {tracks,legend:legendOf(tracks),stages:[
   '① 宿主机权重与请求经 PCIe 4.0×16 金手指进入板载 PCIe 桥片',
   '② 桥片按独立 Device 路由将 DMA 流量分发至芯片 0 与芯片 1',
   '③ 双芯跨设备通信同样需经 PCIe 桥片或主机总线转发，无专用板内全互联'
  ]};
 }

 // dgx-h100 (5 ACTIVE + 1 SPARE HBM3) & h100-nvl-pcie (ALL 6 ACTIVE HBM3)
 const isNvl=modelKey==='h100-nvl-pcie';
 const hx=isNvl?.155:.165,hzStep=isNvl?.11:.115;
 const hbms=[
  [-hx,yM,pz-hzStep],[-hx,yM,pz],[-hx,yM,pz+hzStep],
  [hx,yM,pz-hzStep],[hx,yM,pz],
  ...(isNvl?[[hx,yM,pz+hzStep]]:[]) // H100 SXM5 skips spare 6th HBM site!
 ];
 const l2=[[0,yS,pz-.06],[0,yS,pz+.06]];
 const gpcs=[[-.068,yS,pz-.08],[.068,yS,pz-.08],[-.068,yS,pz+.08],[.068,yS,pz+.08]];
 if(mode==='decode'){
  const tracks=[
   seg(hbms[0],l2[0],'weight',0,.020),seg(hbms[1],l2[0],'weight',0,.020),
   seg(hbms[2],l2[1],'kv',0,.020),seg(hbms[3],l2[0],'weight',0,.020),
   seg(hbms[4],l2[1],'weight',0,.020),
   ...(isNvl?[seg(hbms[5],l2[1],'kv',0,.020)]:[]),
   seg(l2[0],gpcs[0],'act',1,.015),seg(l2[0],gpcs[1],'act',1,.015),
   seg(l2[1],gpcs[2],'act',1,.015),seg(l2[1],gpcs[3],'act',1,.015),
   seg(gpcs[2],hbms[2],'kv',2,.022,1)
  ];
  return {tracks,legend:legendOf(tracks),stages:[
   isNvl?'① 6 栈全启用 HBM3（94 GB · 3.9 TB/s）经 CoWoS 向 GH100 50 MB L2 灌入权重与 KV':'① 5 颗启用 HBM3 堆栈（80 GB · 3.35 TB/s，跳过右下冗余位）向 50 MB 共享 L2 灌入权重与 KV',
   '② L2 扇出至 8×GPC 的 SM / Tensor Core，核内 Shared Memory 承接分块乘加',
   '③ Decode 新 token 激活输出并写回本步 KV 状态'
  ]};
 }
 if(mode==='l2'){
  const tracks=[
   seg(l2[0],gpcs[0],'weight',0,.016),seg(l2[0],gpcs[1],'weight',0,.016),
   seg(l2[1],gpcs[2],'weight',0,.016),seg(l2[1],gpcs[3],'weight',0,.016),
   seg(gpcs[0],l2[0],'act',1,.018),seg(gpcs[3],l2[1],'act',1,.018),
   seg(l2[0],l2[1],'kv',2,.018,2),seg(hbms[0],l2[0],'weight',2,.016,1)
  ];
  return {tracks,legend:legendOf(tracks),stages:[
   '① 共享权重与热门 KV 块命中 GH100 50 MB 全片 L2，多 GPC 就近复用',
   '② SM 核内 Shared Memory（每 SM 最高 228 KB）与 L2 构成片上高速工作区',
   '③ 仅未命中块穿透至启用 HBM3 堆栈，大幅压低外部显存访存次数'
  ]};
 }
 if(isNvl){
  const tracks=[
   seg([-.46,.052,.20],l2[1],'weight',0,.032,2),
   seg(l2[0],[.46,.052,-.42],'comm',1,.034,2),
   seg(l2[0],[.46,.052,-.10],'comm',1,.032,2),
   seg(l2[1],[.46,.052,.22],'comm',1,.034,2),
   seg([.46,.052,-.10],l2[0],'comm',2,.036,2)
  ];
  return {tracks,legend:legendOf(tracks),stages:[
   '① Host 权重与输入经底部 PCIe 5.0×16 金手指 DMA 进入板卡显存与 L2',
   '② 成对卡间同步改走顶部 3 组 NVLink 4 桥接金手指（600 GB/s 双向）',
   '③ 邻卡归约结果经 NVLink 桥直接回落本卡，避免跨 PCIe 抢主机带宽'
  ]};
 }
 const tracks=[
  seg(l2[1],[-.255,yE,.795],'comm',0,.038,2),seg(l2[1],[.255,yE,.795],'comm',0,.038,2),
  seg(gpcs[2],l2[1],'act',1,.016),seg(gpcs[3],l2[1],'act',1,.016),
  seg([.255,yE,.795],l2[1],'comm',2,.040,2)
 ];
 return {tracks,legend:legendOf(tracks),stages:[
  '① GH100 分片张量经 SXM5 高密连接器发往基板 4 颗第三代 NVSwitch（单卡 900 GB/s）',
  '② 机内 8 卡并列执行高带宽集合通信（All-Reduce / All-To-All）',
  '③ 归约结果回流 SXM5 落入 GH100 共享 L2，衔接下一层前向计算'
 ]};
}

function rebuildDieFlow(){
 disposeGroup(dieFlowRoot);
 dieFlowEntries=[];
 dieFlowSpec=null;
 dieFlowLastTs=0;
 if(level!==4||dieFlowMode==='off'||!focused){
  dieFlowRoot.visible=false;
  return;
 }
 dieFlowSpec=getDieFlowSpec(currentModel,dieFlowMode);
 if(!dieFlowSpec){
  dieFlowRoot.visible=false;
  return;
 }
 dieFlowRoot.visible=true;
 for(const tr of dieFlowSpec.tracks){
  const p0=new THREE.Vector3(...tr.from),p2=new THREE.Vector3(...tr.to);
  const mid=p0.clone().lerp(p2,.5);
  mid.y=Math.max(p0.y,p2.y)+tr.arch;
  const curve=new THREE.CatmullRomCurve3([p0,mid,p2]);
  const color=DIE_FLOW_COLORS[tr.kind]||0x286151;
  const tubeGeo=new THREE.TubeGeometry(curve,18,.0046,8,false);
  const tubeMat=new THREE.MeshBasicMaterial({color,transparent:true,opacity:.26,depthWrite:false});
  const tube=new THREE.Mesh(tubeGeo,tubeMat);
  tube.userData.ownGeo=true;
  tube.userData.ownMat=true;
  tube.renderOrder=4;
  dieFlowRoot.add(tube);

  const ringMat=new THREE.MeshBasicMaterial({color,transparent:true,opacity:.22,side:THREE.DoubleSide,depthWrite:false});
  const dstRing=new THREE.Mesh(DIE_FLOW_RING_GEO,ringMat);
  dstRing.position.set(p2.x,p2.y+.0035,p2.z);
  dstRing.userData.ownGeo=false;
  dstRing.userData.ownMat=true;
  dstRing.renderOrder=5;
  dieFlowRoot.add(dstRing);

  const pkts=[];
  const nPkt=Math.max(1,tr.count||1);
  for(let k=0;k<nPkt;k++){
   const pktMat=new THREE.MeshBasicMaterial({color,transparent:true,opacity:0,depthWrite:false});
   const pkt=new THREE.Mesh(DIE_FLOW_PKT_GEO,pktMat);
   pkt.visible=false;
   pkt.userData.ownGeo=false;
   pkt.userData.ownMat=true;
   pkt.renderOrder=6;
   dieFlowRoot.add(pkt);
   pkts.push({mesh:pkt,mat:pktMat,offset:nPkt>1?k*.24:0});
  }
  dieFlowEntries.push({tr,curve,tubeMat,dstRing,ringMat,pkts});
 }
 updateDieFlowFrame(dieFlowPhase);
 if(dieFlowPlaying)invalidate();
}

const DIE_STAGE_WINDOWS=[[0,.34],[.34,.68],[.68,1.0]];
function updateDieFlowFrame(phase){
 if(!dieFlowSpec||!dieFlowEntries.length)return;
 const p=phase>=1?1:((phase%1)+1)%1;
 const activeStage=p<.34?0:(p<.68?1:2);
 for(const item of dieFlowEntries){
  const st=item.tr.stage;
  const [w0,w1]=DIE_STAGE_WINDOWS[st]||[0,1];
  const isActive=st===activeStage;
  const isDone=st<activeStage;
  const local=THREE.MathUtils.clamp((p-w0)/Math.max(.001,w1-w0),0,1);
  item.tubeMat.opacity=isActive?.88:(isDone?.42:.20);
  // Pre-announce receiving target slightly before packet arrives, pulse gently on landing
  const preRing=p>=Math.max(0,w0-.05)&&p<=w1;
  const ringPulse=isActive?(1+.32*Math.sin(local*Math.PI)):(isDone?1.08:.92);
  item.dstRing.scale.setScalar(ringPulse);
  item.ringMat.opacity=preRing?(.40+.48*Math.sin(Math.min(1,local)*Math.PI)):(isDone?.38:.14);
  for(const pk of item.pkts){
   const u=(local-pk.offset)/Math.max(.001,1-pk.offset);
   if(isActive&&u>=0&&u<=1){
    const eased=u*u*(3-2*u);
    item.curve.getPointAt(eased,pk.mesh.position);
    const fade=Math.min(1,u*5)*Math.min(1,(1-u)*5);
    pk.mat.opacity=.95*fade;
    pk.mesh.scale.setScalar(.82+.32*fade);
    pk.mesh.visible=true;
   }else{
    pk.mesh.visible=false;
   }
  }
 }
 const stageEl=$('#dieflowstage');
 if(stageEl)stageEl.textContent=dieFlowSpec.stages[activeStage]||'';
 const scrubEl=$('#dieflowscrub');
 const pct=Math.round(p*100);
 if(scrubEl&&shadowRoot.activeElement!==scrubEl)scrubEl.value=String(pct);
 const pctEl=$('#dieflowpct');
 if(pctEl)pctEl.textContent=`${pct}%`;
}

function renderDieFlowUI(){
 const bar=$('#dieflowbar');
 if(!bar)return;
 const show=level===4;
 bar.hidden=!show;
 if(!show)return;
 const is950=currentModel==='ascend-950dt';
 const modeDefs=[
  ['off','静态结构'],
  ['decode','Decode 读权重'],
  ['l2',is950?'L2 复用 + CV 直通':'L2 缓存复用'],
  ['interconnect','跨晶粒 / 互联']
 ];
 const host=$('#dieflowmodes');
 host.replaceChildren();
 for(const [id,lbl] of modeDefs){
  const b=document.createElement('button');
  b.type='button';
  b.textContent=lbl;
  b.dataset.flowMode=id;
  const on=dieFlowMode===id;
  b.classList.toggle('active',on);
  b.setAttribute('aria-pressed',String(on));
  b.onclick=()=>setDieFlowMode(id);
  host.append(b);
 }
 const active=dieFlowMode!=='off';
 $('#dieflowctrl').hidden=!active;
 $('#dieflowmeta').hidden=!active;
 const playBtn=$('#dieflowplay');
 if(playBtn){
  playBtn.textContent=dieFlowPlaying?'暂停':'播放';
 }
 const legHost=$('#dieflowlegend');
 if(legHost){
  legHost.replaceChildren();
  if(active&&dieFlowSpec){
   for(const k of dieFlowSpec.legend){
    const sp=document.createElement('span');
    sp.className='die-flow-dot';
    sp.innerHTML=`<i style="background:${DIE_FLOW_CSS[k]}"></i>${DIE_FLOW_LABELS[k]}`;
    legHost.append(sp);
   }
  }
 }
 if(active)updateDieFlowFrame(dieFlowPhase);
}

function setDieFlowMode(mode){
 const next=DIE_FLOW_MODES.includes(mode)?mode:'off';
 dieFlowMode=next;
 dieFlowPhase=DIE_FLOW_REDUCE_MOTION?.52:0;
 dieFlowLastTs=0;
 dieFlowPlaying=next!=='off'&&!DIE_FLOW_REDUCE_MOTION;
 rebuildDieFlow();
 renderDieFlowUI();
 invalidate();
}

const dieFlowPlayBtn=$('#dieflowplay');
if(dieFlowPlayBtn)dieFlowPlayBtn.onclick=()=>{
 if(dieFlowMode==='off')return;
 dieFlowPlaying=!dieFlowPlaying;
 if(dieFlowPlaying&&dieFlowPhase>=1)dieFlowPhase=0;
 dieFlowLastTs=0;
 renderDieFlowUI();
 invalidate();
};
const dieFlowScrubEl=$('#dieflowscrub');
if(dieFlowScrubEl)dieFlowScrubEl.oninput=e=>{
 if(dieFlowMode==='off')return;
 dieFlowPlaying=false;
 dieFlowLastTs=0;
 dieFlowPhase=Math.max(0,Math.min(1,Number(e.target.value)/100));
 const playBtn=$('#dieflowplay');
 if(playBtn)playBtn.textContent='播放';
 updateDieFlowFrame(dieFlowPhase);
 invalidate();
};

function updatePresets(){
 const host=$('#presets');
 host.replaceChildren();
 if(level===2){
  for(const [lbl,val] of [['收拢',0],['标准',.65],['全展开',1]]){
   const b=document.createElement('button');
   b.type='button';
   b.textContent=lbl;
   b.onclick=()=>{spread=val;$('#spread').value=String(val);$('#amount').textContent=Math.round(val*100)+'%';applySpread();};
   host.append(b);
  }
 }else if(level===3){
  const isAccel=['npu','gpu'].includes(selection?.userData.kind);
  const items=isAccel?[['合拢',0],['抬散热器',.52],['开盖看晶粒',1]]:[['复位',0],['抬起散热',1]];
  for(const [lbl,val] of items){
   const b=document.createElement('button');
   b.type='button';
   b.textContent=lbl;
   b.onclick=()=>{spread=val;$('#spread').value=String(val);$('#amount').textContent=Math.round(val*100)+'%';applySpread();};
   host.append(b);
  }
 }
}

function applyLevel(){
 opts.onLevel?.(level);
 clearHover();
 deployMacro.clearHover();
 if(level===4&&!['npu','gpu'].includes(selection?.userData.kind)){
  defaultModule();
 }
 if(isMacroLevel()){
  cabinetRoot.visible=false;
  serverRoot.visible=false;
  guideRoot.visible=false;
  focusRoot.visible=false;
  overlayRoot.visible=false;
  dieFlowRoot.visible=false;
  doorButton.hidden=true;
  plinth.visible=false;
  syncDeployServerMaterials(false);
  const spec=deploySession?resolveCustomSpecOverride(DEPLOY_MODEL_SPECS[deploySession.modelKey]||DEPLOY_MODEL_SPECS['qwen3-8b']):null;
  if(level==='cluster'&&deploySession?.mode==='single'){
   deployMacro.buildCluster(deploySession.pool,templates,spec);
   deployMacro.tick(0,DIE_FLOW_REDUCE_MOTION);
   macroAnimLastTs=0;
  }else if(level==='pd-overview'&&deploySession?.mode==='pd'){
   deployMacro.buildPdOverview(deploySession,templates,spec);
   deployMacro.tick(0,DIE_FLOW_REDUCE_MOTION);
   macroAnimLastTs=0;
  }
  buildDieCallouts();
  rebuildDieFlow();
  frame();
  updateUI();
  deployMacro.projectLabels();
  return;
 }
 deployMacro.clear();
 if(!SITE)plinth.visible=true;
 cabinetRoot.visible=level===0;
 serverRoot.visible=level===1||level===2;
 guideRoot.visible=level===2&&!opts.embedded;
 focusRoot.visible=level===3||level===4;
 doorButton.hidden=level!==0;
 plinth.scale.setScalar(level===0?.7:level>=3?.22:1);
 if(level!==2)syncDeployServerMaterials(false);
 if(level===2&&isDeployOverlayActive())buildDeployOverlay();
 if((level===3||level===4)&&selection)setFocus(selection);
 applySpread();
 buildDieCallouts();
 rebuildDieFlow();
 frame();
 updateUI();
}

function setLevel(n){
 if(n==='cluster'||n==='pd-overview'){
  level=n;
 }else{
  level=Math.max(0,Math.min(4,Number(n)||0));
 }
 applyLevel();
}

function updateUI(){
 const p=MODELS[currentModel];
 const activePlan=getActiveDeployPlan();
 const macro=isMacroLevel();
 const numLvl=macro?0:level;
 platform=p.vendor;
 $$('[data-level]').forEach(b=>{
  const on=!macro&&+b.dataset.level===level;
  b.classList.toggle('active',on);
  b.setAttribute('aria-current',on?'step':'false');
 });
 $$('[data-vendor]').forEach(b=>{
  const on=b.dataset.vendor===platform;
  b.classList.toggle('active',on);
  b.setAttribute('aria-pressed',String(on));
 });
 renderModelGrid(platform);
 $('#modelpicker').hidden=false;
 $$('[data-model-key]').forEach(b=>{
  const on=b.dataset.modelKey===currentModel;
  b.classList.toggle('active',on);
  b.setAttribute('aria-pressed',String(on));
 });

 $('#modulelabel').textContent=p.moduleNav;
 $('#formfactor').textContent=level==='pd-overview'?'PD 分离双池全景':(level==='cluster'?'多机集群全景':p.badge);
 $('#source').href=p.url;
 $('#download').href=assetUrl(p.file);
 $('#previous').disabled=!macro&&level===0;
 $('#next').disabled=!macro&&level===4;
 $('#next').textContent=level==='pd-overview'
  ?'钻入 P 池单机 →'
  :(level==='cluster'
   ?'钻入 Node #0 →'
   :['抽出服务器 →','打开机箱 →','查看'+p.chip+' →','透视封装晶粒 →','已至晶粒层'][numLvl]);

 $('#title').textContent=
  level==='pd-overview'?`${deploySession?.modelName||p.name} · PD 双池协同`:
  level==='cluster'?`${activePlan?.modelName||p.name} · ${activePlan?.nodeCount||2} 节点集群`:
  level===0?p.name:
  level===1?p.name:
  level===2?'整机内部结构':
  level===3?(selection?.userData.label||p.moduleNav):
  p.dieTitle;

 $('#description').textContent=level==='pd-overview'
  ?`左侧为 Prefill 池（kv_producer，${MODELS[deploySession.prefill.targetModel]?.short||''}），右侧为 Decode 池（kv_consumer，${MODELS[deploySession.decode.targetModel]?.short||''}），中间经 ${deploySession.connector||'MooncakeConnectorV1'} RDMA 通道搬运 KV 块。点击任意一侧机箱即可钻入对应单机 8/16 卡内部拆解。`
  :(level==='cluster'
   ?`在标准 42U 机柜中真实堆叠 ${activePlan?.nodeCount||2} 台 ${p.short} 整机，每台机前缘挂载 HBM 状态条，后部经 RoCE 光口拉出跨机 PP/EP/DP 管线。点击任意机箱即可钻入该节点查看其真实全局 Rank 与每卡显存分布。`
   :[
    `通用 42U 标准机柜示意（含打孔网门、EIA 立柱、竖装双路 PDU、ToR 交换机与光纤理线）。当前编排 ${p.slots} 台 ${p.u}U 整机，可抽出单台逐级拆解。`,
    `保留 ${p.u}U 整机外形比例、前面板进风导流格栅与背部高速光口/冗余电源细节。点击“背板接口”可环绕查看机箱尾部端口阵列。`,
    'CPU 主板、加速载板/Riser、散热系统、内存、风扇与电源分层展开，虚线标示部件原位归属。悬停或点击任意部件可独立观察。',
    selection?.userData.description||'独立观察部件；拖动下方滑杆可分段抬起散热器与金属封装顶盖。',
    p.dieDesc
   ][numLvl]);

 const connShortMap={MooncakeConnectorV1:'Mooncake V1',MooncakeLayerwiseConnector:'Mooncake LW',NixlConnector:'NIXL'};
 const factRows=(level==='pd-overview'&&deploySession?.mode==='pd'
  ?[
   ['P 池规格',`${deploySession.prefill.instanceCount}P · TP${deploySession.prefill.tp}`],
   ['D 池规格',`${deploySession.decode.instanceCount}D · TP${deploySession.decode.tp}`],
   ['连接器',connShortMap[deploySession.connector]||'Mooncake V1']
  ]
  :(level==='cluster'&&activePlan
   ?[
    ['集群节点',`${activePlan.nodeCount} 台整机`],
    ['逻辑 Ranks',`${activePlan.totalRanks} Ranks`],
    ['节点机型',`${p.short} (${p.u}U)`]
   ]
   :(level===0?p.rackFacts:p.serverFacts))).map(([k,v])=>
  activePlan&&activePlan.targetModel===currentModel&&activePlan.cardId==='a2-32g'&&k==='单卡显存'
   ?[k,'32 GB HBM (910B4 档)']
   :[k,v]
 );
 $('#facts').innerHTML=factRows.map(([k,v])=>`<div><small>${k}</small><b>${v}</b></div>`).join('');

 $('#boundary').textContent=macro
  ?'集群与 PD 双池布局复用实机 3D 外壳（pruneShell）表达节点数量、异构机型、HBM 状态与逻辑通信通道，不代表实际机房布线图或交换机物理端口编号。'
  :(level===0
   ?'机柜装机台数、顶部交换机与线束为空间尺度示意，不代表厂商整柜交付、供电密度或认证液冷机房方案。'
   :p.boundary);

 $('#stagecode').textContent=level==='pd-overview'?'00 / PD DUAL-POOL':(level==='cluster'?'00 / CLUSTER':['01 / CABINET','02 / SERVER','03 / SUBASSEMBLIES','04 / MODULE','05 / SILICON'][numLvl]);
 $('#stepnote').textContent=level==='pd-overview'
  ?'点击左侧 P 池或右侧 D 池实机，钻入对应单机主板拆解。'
  :(level==='cluster'
   ?'点击机柜内任意实机钻入单机主板；点击“背面 RoCE”观察跨机互联管线。'
   :[
    '从一座机柜，走进计算发生的地方。',
    '观察前后面板与端口细节，再打开机箱上盖。',
    '调节展开距离，悬停或点击部件进入独立拆解。',
    '分段抬起散热器与顶盖，或继续进入封装晶粒透视。',
    '微距观察封装基板上的计算晶粒、片上分区与高速显存堆栈。'
   ][numLvl]);

 // Dynamic secondary view button (#rearview)
 const rv=$('#rearview');
 if(level==='cluster'){
  rv.hidden=false;rv.textContent='背面 RoCE';rv.setAttribute('aria-pressed',String(isRearView));rv.classList.toggle('active',isRearView);
 }else if(level==='pd-overview'){
  rv.hidden=false;rv.textContent='背面走廊';rv.setAttribute('aria-pressed',String(isRearView));rv.classList.toggle('active',isRearView);
 }else if(level===0){
  rv.hidden=false;rv.textContent='背面理线';rv.setAttribute('aria-pressed',String(isRearView));rv.classList.toggle('active',isRearView);
 }else if(level===1||level===2){
  rv.hidden=false;rv.textContent='背板接口';rv.setAttribute('aria-pressed',String(isRearView));rv.classList.toggle('active',isRearView);
 }else if(level===4){
  rv.hidden=false;rv.textContent=showCallouts?'隐藏标注':'显示标注';rv.setAttribute('aria-pressed',String(showCallouts));rv.classList.toggle('active',showCallouts);
 }else{
  rv.hidden=true;rv.setAttribute('aria-pressed','false');rv.classList.remove('active');
 }

 $('#transport').hidden=level!==2&&level!==3;
 $('#spreadlabel').textContent=level===3?'拆解深度':'展开距离';
 updatePresets();

 $('#components').replaceChildren();
 if(!macro&&level>=2){
  const choices=parts.filter(o=>['board','gpu','npu','cooling','nvswitch','bus','host','cpu','fans','drives','network','psu'].includes(o.userData.kind));
  for(const o of choices){
   const b=document.createElement('button');
   b.type='button';
   b.textContent=o.userData.label;
   b.classList.toggle('active',(level===3||level===4)&&o===selection);
   b.onclick=()=>{
    selection=o;
    setLevel(level===4&&['npu','gpu'].includes(o.userData.kind)?4:3);
   };
   $('#components').append(b);
  }
 }

 // Wiki deep-links
 const wikiHost=$('#wikilinks');
 wikiHost.replaceChildren();
 for(const [slug,label] of p.wiki||[]){
  const a=document.createElement('a');
  a.href=`/#/wiki/${slug}`;
  a.textContent=`↗ ${label}`;
  a.onclick=e=>{
   e.preventDefault();
   if(typeof opts?.onNavigate==='function'){
    opts.onNavigate(`/wiki/${slug}`);
   }else{
    window.location.hash=`#/wiki/${slug}`;
   }
  };
  wikiHost.append(a);
 }

 $('#status').textContent=level==='pd-overview'
  ?`${deploySession?.modelName||p.name} · PD 双池全景`
  :(level==='cluster'
   ?`${activePlan?.modelName||p.name} · ${activePlan?.nodeCount||2} 机集群全景`
   :`${p.name} · ${['整柜','整机','内部','部件','晶粒'][numLvl]}`);
 rootEl.dataset.level=String(level);
 rootEl.dataset.platform=platform;
 rootEl.dataset.model=currentModel;
 updateDeployBanner();
 updateDeployPanelSummary();
 updateDeployShardCard();
 renderDieFlowUI();
 updateDiagram();
}

$('#next').onclick=()=>{
 if(level==='pd-overview'){enterDeployPoolSingleNode('prefill',0);return;}
 if(level==='cluster'){enterDeployClusterNode(selectedDeployNode);return;}
 if(level===2)defaultModule();
 if(level===3&&!['npu','gpu'].includes(selection?.userData.kind))defaultModule();
 setLevel(Math.min(level+1,4));
};
$('#previous').onclick=()=>{
 if(isMacroLevel())return;
 if(level===2&&deploySession&&(deploySession.mode==='pd'||deploySession.pool.nodeCount>1)){
  enterMacroOverview();
  return;
 }
 setLevel(Math.max(level-1,0));
};

$$('[data-level]').forEach(b=>b.onclick=()=>{
 const targetLevel=+b.dataset.level;
 if((targetLevel===3||targetLevel===4)&&!['npu','gpu'].includes(selection?.userData.kind))defaultModule();
 setLevel(targetLevel);
});

$$('[data-vendor]').forEach(b=>b.onclick=()=>{
 const v=b.dataset.vendor;
 if(isMacroLevel())level=0;
 loadModel(v==='nvidia'?lastNvidiaModel:lastAscendModel);
});

$('#spread').oninput=e=>{
 spread=+e.target.value;
 $('#amount').textContent=Math.round(spread*100)+'%';
 applySpread();
};

function getRearViewPose(){
 const p=MODELS[currentModel];
 let toT,to;
 if(isMacroLevel()&&deployMacro?.cameraPose){
  return {to:deployMacro.cameraPose.rearPos.clone(),toT:deployMacro.cameraPose.rearTarget.clone()};
 }
 if(level===0){
  toT=new THREE.Vector3(0,9.2,-1.0);
  to=new THREE.Vector3(-15.5,15.8,-33.5);
 }else if(level===2){
  const s=p.u>=8?1.18:1.05;
  toT=new THREE.Vector3(0,Math.max(1.6,p.height*.52+.65),-1.5*spread);
  to=new THREE.Vector3(-11.2*s,(12.6+spread*2.2)*s,(-19.6-spread*2.8)*s);
 }else{
  const s=p.u>=8?1.16:1;
  toT=new THREE.Vector3(0,p.height*.48+.25,-1.0);
  to=new THREE.Vector3(-9.2*s,(6.4+p.height*.45)*s,-16.6*s);
 }
 return {to,toT};
}

function applyRearView(immediate=false){
 if(!isMacroLevel()&&level>2)return;
 const {to,toT}=getRearViewPose();
 isRearView=true;
 const rv=$('#rearview');
 if(rv){rv.setAttribute('aria-pressed','true');rv.classList.add('active');}
 updateShadowFrustum(toT);
 if(immediate){
  animation=null;
  camera.position.copy(to);
  controls.target.copy(toT);
  controls.update();
  renderer.render(scene,camera);
 }else{
  animation={from:camera.position.clone(),to,fromT:controls.target.clone(),toT,start:performance.now()};
 }
 invalidate();
}

$('#reset').onclick=()=>frame();
$('#top').onclick=()=>{
 invalidate();
 animation=null;
 isRearView=false;
 if(isMacroLevel()||level<=2){
  const rv=$('#rearview');
  if(rv){rv.setAttribute('aria-pressed','false');rv.classList.remove('active');}
 }
 const dist=isMacroLevel()?(deployMacro?.cameraPose?.topDist||36):(level===0?40:level===4?2.2:level===3?Math.max(4.5,new THREE.Box3().setFromObject(focused).getSize(new THREE.Vector3()).length()*2):(level===2?22+spread*3:19));
 camera.position.copy(controls.target).add(new THREE.Vector3(.01,dist,.08));
};
$('#rearview').onclick=()=>{
 if(level===4){
  showCallouts=!showCallouts;
  buildDieCallouts();
  updateUI();
  invalidate();
  return;
 }
 if(!isMacroLevel()&&level>2)return;
 if(isRearView)frame(true);
 else applyRearView(false);
};
$('#rotate').onclick=()=>{
 controls.autoRotate=!controls.autoRotate;
 invalidate();
 $('#rotate').setAttribute('aria-pressed',String(controls.autoRotate));
};
const onControlsStart=()=>animation=null;
controls.addEventListener('start',onControlsStart);

const ray=new THREE.Raycaster();
function raycastPart(e){
 const rect=renderer.domElement.getBoundingClientRect();
 ray.setFromCamera(
  new THREE.Vector2(
   ((e.clientX-rect.left)/rect.width)*2-1,
   -((e.clientY-rect.top)/rect.height)*2+1
  ),
  camera
 );
 for(const hit of ray.intersectObjects(pickables,false)){
  let o=hit.object;
  while(o&&!o.userData.kind)o=o.parent;
  while(o&&['cooler','ihs','memory'].includes(o.userData.kind))o=o.parent;
  if(o&&parts.includes(o))return o;
 }
 return null;
}

function raycastDeployRank(e){
 if(!isDeployOverlayActive())return null;
 const rect=renderer.domElement.getBoundingClientRect();
 ray.setFromCamera(
  new THREE.Vector2(
   ((e.clientX-rect.left)/rect.width)*2-1,
   -((e.clientY-rect.top)/rect.height)*2+1
  ),
  camera
 );
 if(deployPickables.length&&(deploymentLayer==='memory'||deploymentLayer==='all')){
  const colHits=ray.intersectObjects(deployPickables,false);
  if(colHits.length){
   const r=colHits[0].object.userData.deployRank;
   if(Number.isInteger(r)){
    const col=deployColEntries.find(c=>c.active&&c.rank===r);
    return {rank:r,part:col?.part||null};
   }
  }
 }
 for(const hit of ray.intersectObjects(pickables,false)){
  let o=hit.object;
  while(o&&!o.userData.kind)o=o.parent;
  while(o&&['cooler','ihs','memory'].includes(o.userData.kind))o=o.parent;
  if(o&&activeDeployPartSet.has(o)){
   const cols=deployColEntries.filter(c=>c.active&&c.part===o);
   if(!cols.length)return null;
   if(cols.length===1)return {rank:cols[0].rank,part:o};
   const lp=o.worldToLocal(hit.point.clone());
   const die=cols[0].isPcie?(lp.z<-.05?0:1):(lp.x<0?0:1);
   const pickedCol=cols.find(c=>c.rank%2===die)||cols[0];
   return {rank:pickedCol.rank,part:o};
  }
 }
 return null;
}

function raycastMacroAt(e){
 const rect=renderer.domElement.getBoundingClientRect();
 ray.setFromCamera(
  new THREE.Vector2(
   ((e.clientX-rect.left)/rect.width)*2-1,
   -((e.clientY-rect.top)/rect.height)*2+1
  ),
  camera
 );
 return deployMacro.raycastMacro(ray);
}

const onPointerDown=e=>{down=[e.clientX,e.clientY];};
const onPointerMove=e=>{
 if(viewerDisposed||!ready||down)return;
 if(isMacroLevel()){
  const hit=raycastMacroAt(e);
  const changed=deployMacro.setHoverEntry(hit);
  const pill=$('#hover-pill');
  if(hit){
   renderer.domElement.style.cursor='pointer';
   if(pill){
    const rect=$('#stage').getBoundingClientRect();
    pill.textContent=hit.hoverText;
    pill.style.left=`${e.clientX-rect.left}px`;
    pill.style.top=`${e.clientY-rect.top}px`;
    pill.hidden=false;
   }
  }else{
   renderer.domElement.style.cursor='';
   if(pill)pill.hidden=true;
  }
  if(changed)invalidate();
  return;
 }
 if(level!==2)return;
 const dr=raycastDeployRank(e);
 const activePlan=getActiveDeployPlan();
 if(dr){
  setHover(dr.part,e.clientX,e.clientY);
  const pill=$('#hover-pill');
  if(pill&&activePlan){
   const sub=activePlan.diesPerSlot>1?` · ${activePlan.dieWord} ${dr.rank%2}`:'';
   pill.textContent=`Rank ${dr.rank} (${dr.part?.userData.label||'NPU'}${sub}) · 点击查看单卡切分`;
   pill.hidden=false;
  }
  return;
 }
 setHover(raycastPart(e),e.clientX,e.clientY);
};
const onPointerLeave=()=>{clearHover();deployMacro.clearHover();};
const onPointerUp=e=>{
 const start=down;
 down=null;
 if(viewerDisposed||!ready||!start||Math.hypot(e.clientX-start[0],e.clientY-start[1])>5)return;
 if(isMacroLevel()){
  const hit=raycastMacroAt(e);
  if(hit){
   if(hit.kind==='node')enterDeployClusterNode(hit.nodeIdx);
   else if(hit.kind==='pool')enterDeployPoolSingleNode(hit.poolRole,0);
  }
  return;
 }
 if(level!==2)return;
 const dr=raycastDeployRank(e);
 if(dr){
  selectDeployRank(selectedDeployRank===dr.rank?null:dr.rank);
  return;
 }
 const picked=raycastPart(e);
 if(picked){
  selection=picked;
  setLevel(3);
 }
};
renderer.domElement.addEventListener('pointerdown',onPointerDown,{signal});
renderer.domElement.addEventListener('pointermove',onPointerMove,{signal});
renderer.domElement.addEventListener('pointerleave',onPointerLeave,{signal});
renderer.domElement.addEventListener('pointerup',onPointerUp,{signal});

function resize(){
 if(viewerDisposed)return;
 const stageEl=$('#stage');
 if(!stageEl)return;
 const box=stageEl.getBoundingClientRect();
 const w=Math.max(1,box.width),h=Math.max(1,box.height);
 const reframing=opts.embedded&&parts.length>0&&Math.abs(camera.aspect-w/h)>.002;
 renderer.setPixelRatio(Math.min(Math.max(opts.embedded?1.35:1,window.devicePixelRatio||1),2));
 renderer.setSize(w,h,false);
 camera.aspect=w/h;
 camera.updateProjectionMatrix();
 if(reframing)frame();
 projectCallouts();
 if(isMacroLevel())deployMacro.projectLabels();
 else projectDeployLabels();
 invalidate();
}
let stageResizeObserver=new ResizeObserver(resize);
stageResizeObserver.observe($('#stage'));
window.addEventListener('resize',resize,{signal});
resize();
camera.position.set(24.5,21.5,35.5);
controls.target.set(0,9.2,0);

const MAX_VIEWER_TEMPLATES=(typeof navigator!=='undefined'&&typeof navigator.deviceMemory==='number'&&navigator.deviceMemory<=4)?4:9;
const gltfHandle=createConfiguredGLTFLoader({baseUrl}),pendingTemplates=new Map();
let loadingDelayTimer=0;
function touchTemplateLru(keyName){
 const idx=templateLru.indexOf(keyName);
 if(idx!==-1)templateLru.splice(idx,1);
 templateLru.push(keyName);
}
function evictViewerTemplates(pinnedKeys){
 let keys=Object.keys(templates);
 if(keys.length<=MAX_VIEWER_TEMPLATES)return;
 for(let i=0;i<templateLru.length&&keys.length>MAX_VIEWER_TEMPLATES;){
  const k=templateLru[i];
  if(k==='cabinet'||pinnedKeys.has(k)||pendingTemplates.has(k)||!templates[k]){
   i+=1;
   continue;
  }
  templateLru.splice(i,1);
  const victim=templates[k];
  delete templates[k];
  disposeGroup(victim,true);
  keys=Object.keys(templates);
 }
}
const retryLoad=document.createElement('button');
retryLoad.textContent='重试加载';
retryLoad.hidden=true;
$('#loading').append(retryLoad);

function loadTemplate(keyName){
 if(viewerDisposed)return Promise.resolve(null);
 if(templates[keyName]){
  touchTemplateLru(keyName);
  return Promise.resolve(templates[keyName]);
 }
 if(!pendingTemplates.has(keyName)){
  const file=keyName==='cabinet'?'cabinet-42u':MODELS[keyName].file;
  pendingTemplates.set(
   keyName,
   gltfHandle.loadAsync(assetUrl(file)).then(gltf=>{
    const mesh=gltf.scene.children[0];
    pendingTemplates.delete(keyName);
    if(viewerDisposed){
     disposeGroup(mesh,true);
     return null;
    }
    enhanceTemplateMaterials(mesh);
    templates[keyName]=mesh;
    touchTemplateLru(keyName);
    return templates[keyName];
   }).catch(error=>{
    pendingTemplates.delete(keyName);
    throw error;
   })
  );
 }
 return pendingTemplates.get(keyName);
}

async function loadModel(nextKey){
 if(viewerDisposed||!MODELS[nextKey])return;
 const needed=new Set(['cabinet',nextKey]);
 if(deploySession?.mode==='pd'&&level==='pd-overview'){
  if(MODELS[deploySession.prefill.targetModel])needed.add(deploySession.prefill.targetModel);
  if(MODELS[deploySession.decode.targetModel])needed.add(deploySession.decode.targetModel);
 }
 const cached=[...needed].every(k=>Boolean(templates[k]));
 if(ready&&nextKey===currentModel&&cached)return;
 const request=++modelLoadSeq;
 const loadingEl=$('#loading');
 ready=false;
 if(loadingDelayTimer){clearTimeout(loadingDelayTimer);loadingDelayTimer=0;}
 if(!cached){
  const showLoading=()=>{
   if(viewerDisposed||request!==modelLoadSeq)return;
   loadingEl.dataset.mode=hasLoadedOnce?'switching':'initial';
   loadingEl.hidden=false;
   $('#loading b').textContent=hasLoadedOnce?'正在切换硬件':'正在载入硬件';
   $('#loading span').textContent=MODELS[nextKey].name;
   retryLoad.hidden=true;
  };
  if(hasLoadedOnce){
   loadingDelayTimer=setTimeout(()=>{loadingDelayTimer=0;showLoading();},90);
  }else{
   showLoading();
  }
 }
 try{
  if(!cached)await Promise.all([...needed].map(k=>loadTemplate(k)));
  if(viewerDisposed||request!==modelLoadSeq)return;
  if(loadingDelayTimer){clearTimeout(loadingDelayTimer);loadingDelayTimer=0;}
  for(const k of needed)touchTemplateLru(k);
  evictViewerTemplates(needed);
  currentModel=nextKey;
  if(MODELS[nextKey].vendor==='ascend')lastAscendModel=nextKey;
  else lastNvidiaModel=nextKey;
  platform=MODELS[nextKey].vendor;
  rebuild();
  const useRear=pendingRearView;
  pendingRearView=false;
  if(useRear&&(isMacroLevel()||level<=2)){
   applyRearView(true);
  }
  ready=true;
  hasLoadedOnce=true;
  delete loadingEl.dataset.mode;
  loadingEl.hidden=true;
  renderer.render(scene,camera);
  if(!opts.embedded)window.__wholeReady=true;
  afterFirstDraw();
 }catch(error){
  if(viewerDisposed||request!==modelLoadSeq)return;
  if(loadingDelayTimer){clearTimeout(loadingDelayTimer);loadingDelayTimer=0;}
  loadingEl.dataset.mode='error';
  loadingEl.hidden=false;
  $('#loading b').textContent='模型载入失败';
  $('#loading span').textContent=error.message;
  retryLoad.hidden=false;
  retryLoad.onclick=()=>loadModel(nextKey);
  ready=false;
  if(opts.embedded)opts.onModelError?.();
  else notifyReadyOnce();
  console.error(error);
 }
}
loadModel(currentModel);

function draw(now){
 renderRequest=0;
 if(viewerDisposed)return;
 const targetAngle=doorOpen?-Math.PI*.42:0;
 if(doorMotion){
  const t=Math.min((now-doorMotion.start)/650,1);
  doorAngle=THREE.MathUtils.lerp(doorMotion.from,targetAngle,1-(1-t)**3);
  if(t===1)doorMotion=null;
  renderer.shadowMap.needsUpdate=true;
 }else doorAngle=targetAngle;
 if(cabinetDoor)cabinetDoor.rotation.y=doorAngle;
 if(animation){
  const t=Math.min((performance.now()-animation.start)/820,1),s=t*t*(3-2*t);
  camera.position.lerpVectors(animation.from,animation.to,s);
  controls.target.lerpVectors(animation.fromT,animation.toT,s);
  if(t===1)animation=null;
 }
 const changed=controls.update();
 const flowActive=level===4&&dieFlowMode!=='off'&&dieFlowEntries.length>0;
 if(flowActive&&dieFlowPlaying&&!document.hidden){
  const dt=dieFlowLastTs?Math.min(80,Math.max(0,now-dieFlowLastTs)):0;
  dieFlowLastTs=now;
  dieFlowPhase=(dieFlowPhase+dt/6400)%1;
  updateDieFlowFrame(dieFlowPhase);
 }else{
  dieFlowLastTs=0;
 }
 const macroAnimating=isMacroLevel()&&deployMacro.hasAnimation&&!DIE_FLOW_REDUCE_MOTION&&!document.hidden;
 if(macroAnimating){
  const dtSec=macroAnimLastTs?Math.min(0.08,Math.max(0,(now-macroAnimLastTs)/1000)):0;
  macroAnimLastTs=now;
  deployMacro.tick(dtSec,false);
 }else{
  macroAnimLastTs=0;
 }
 if(level===4&&showCallouts)projectCallouts();
 if(isMacroLevel())deployMacro.projectLabels();
 else if(level===2)projectDeployLabels();
 renderer.render(scene,camera);
 if(animation||doorMotion||controls.autoRotate||changed||macroAnimating||(flowActive&&dieFlowPlaying&&!document.hidden))invalidate();
}

function updateDiagram(){
 const p=MODELS[currentModel];
 hardwareDiagram(
  $('#diagram'),
  {platform,model:currentModel,level:isMacroLevel()?0:level,spec:p,selected:selection?.userData},
  id=>{
   if(id.startsWith('level:')){
    const n=Number(id.split(':')[1]);
    if((n===3||n===4)&&!['npu','gpu'].includes(selection?.userData.kind))defaultModule();
    setLevel(n);
    return;
   }
   if(id==='cooler'){
    spread=.52;$('#spread').value='.52';$('#amount').textContent='52%';applySpread();return;
   }
   if(id==='ihs'){
    spread=1;$('#spread').value='1';$('#amount').textContent='100%';applySpread();return;
   }
   if(id.startsWith('die:')){
    frame();return;
   }
   const kind=id==='board'?'board':id.split(':')[1];
   const part=parts.find(o=>o.userData.kind===kind);
   if(part){selection=part;setLevel(3);}
  }
 );
}

function setTheme(nextTheme){
 if(viewerDisposed)return;
 currentTheme=nextTheme==='basalt'?'basalt':'porcelain';
 const isBasalt=currentTheme==='basalt';
 rootEl.dataset.theme=currentTheme;
 rootEl.style.colorScheme=isBasalt?'dark':'light';
 const bgHex=isBasalt?'#0F1117':'#F7F6F2';
 scene.background?.set(bgHex);
 scene.fog.color.set(bgHex);
 scene.environmentIntensity=isBasalt?0.54:0.38;
 const prevAoTex=contactAoTex;
 contactAoTex=createContactAoTexture(isBasalt?'#05070b':'#181b20');
 groundMat.map=contactAoTex;
 groundMat.needsUpdate=true;
 prevAoTex?.dispose?.();
 syncContactAo();
 DEPLOY_MATS.uCollar.color.set(isBasalt?'#E6E8EC':'#111315');
 DEPLOY_MATS.uFrame.color.set(isBasalt?'#939BA8':'#4E555E');
 DEPLOY_MATS.outerFrame.color.set(isBasalt?'#666F7D':'#848C96');
 deployMacro.setTheme(currentTheme);
 invalidate(false);
}
setTheme(currentTheme);

const syncFromHostTheme=()=>{
 const attr=typeof document!=='undefined'?document.documentElement?.dataset?.theme:undefined;
 if(attr==='basalt'||attr==='porcelain')setTheme(attr);
};
if(typeof window!=='undefined'&&typeof window.addEventListener==='function'){
 window.addEventListener('infer-theme-change',syncFromHostTheme,{signal});
}
let themeObserver=null;
if(typeof MutationObserver==='function'&&typeof document!=='undefined'&&document.documentElement){
 themeObserver=new MutationObserver(syncFromHostTheme);
 themeObserver.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
}

function onPageHide(e){if(!e.persisted)disposeViewer();}

function disposeViewer(){
 if(viewerDisposed)return;
 viewerDisposed=true;
 ready=false;
 modelLoadSeq+=1;
 abortController.abort();
 cancelAnimationFrame(renderRequest);
 cancelFirstFrame();
 renderRequest=0;
 stageResizeObserver?.disconnect();
 stageResizeObserver=null;
 themeObserver?.disconnect();
 themeObserver=null;
 controls.removeEventListener('change',onControlsChange);
 controls.removeEventListener('start',onControlsStart);
 controls.dispose();
 deployMacro.dispose();
 disposeGroup(cabinetRoot);
 disposeGroup(serverRoot);
 disposeGroup(guideRoot);
 disposeGroup(focusRoot);
 disposeGroup(overlayRoot);
 disposeGroup(dieFlowRoot);
 dieFlowEntries=[];
 dieFlowSpec=null;
 dieFlowPlaying=false;
 dieFlowLastTs=0;
 clearDeployLabels();
 $('#deploy-shard-card')?.remove();
 $('#deploy-panel-summary')?.remove();
 deployShardStyleEl?.remove();
 deployShardStyleEl=null;
 selectedDeployRank=null;
 deployColEntries=[];deployArcEntries=[];deployRearExits=[];activeDeployPartSet=new Set();deployPickables=[];
 for(const tpl of Object.values(templates))disposeGroup(tpl,true);
 templates={};
 templateLru.length=0;
 pendingTemplates.clear();
 if(loadingDelayTimer){clearTimeout(loadingDelayTimer);loadingDelayTimer=0;}
 gltfHandle.release();
 UNIT_BOX.dispose();
 GUIDE_DOT_GEO.dispose();
 GUIDE_DOT_MAT.dispose();
 GUIDE_LINE_MAT.dispose();
 DEPLOY_PORT_GEO.dispose();
 DIE_FLOW_PKT_GEO.dispose();
 DIE_FLOW_RING_GEO.dispose();
 for(const mat of Object.values(RACK_MATS))mat.dispose();
 for(const mat of Object.values(DEPLOY_MATS))mat.dispose();
 for(const tex of PROCEDURAL_TEXTURES)tex.dispose();
 PROCEDURAL_TEXTURES.length=0;
 contactAoTex?.dispose?.();
 ground.geometry?.dispose();
 key.shadow.dispose();
 ground.material?.dispose();
 plinth.geometry?.dispose();
 plinth.material?.dispose();
 scene.environment=null;
 envRT.dispose();
 renderer.forceContextLoss?.();
 renderer.dispose();
 styleEl?.remove();
 rootEl.remove();
 if(window.__viewer===viewerApi){
  window.__wholeReady=false;
  delete window.__viewer;
 }
}
window.addEventListener('pagehide',onPageHide,{signal});
const viewerApi={
 dispose:disposeViewer,
 setTheme,
 get envRT(){return envRT;},
 get rendererMemory(){return renderer.info.memory;},
 get cameraPosition(){return camera.position.toArray();},
 get animationActive(){return Boolean(animation);},
 get dieFlowMode(){return dieFlowMode;},
 get dieFlowPhase(){return dieFlowPhase;},
 get dieFlowPlaying(){return dieFlowPlaying;},
 get level(){return level;},
 get selectedDeployNode(){return selectedDeployNode;},
 get activeDeployPoolRole(){return activeDeployPoolRole;},
 selectDeployNode,
 enterMacroOverview,
 enterDeployClusterNode,
 enterDeployPoolSingleNode,
 setDieFlow(mode,phase,playing){
  if(mode!==undefined&&DIE_FLOW_MODES.includes(mode)){dieFlowMode=mode;rebuildDieFlow();}
  if(typeof playing==='boolean'){dieFlowPlaying=playing;dieFlowLastTs=0;}
  if(typeof phase==='number'&&Number.isFinite(phase)){dieFlowPhase=phase>=1?1:((phase%1)+1)%1;updateDieFlowFrame(dieFlowPhase);}
  renderDieFlowUI();
  renderer.render(scene,camera);
 }
};
// The app controls the selection. Changing parallelism should not fetch a
// second GLB, rebuild the renderer, or reset a user's orbit.
function updateDeployment(params,rank){
 if(viewerDisposed)return false;
 const previous=entry;
 entry=params;
 const next=parseDeployParam(params.get('deploy'));
 if(!next){entry=previous;return false;}
 const role=next.mode==='pd'?(params.get('pool')==='decode'?'decode':'prefill'):'single';
 const changed=previous.get('deploy')!==params.get('deploy')||previous.get('customModel')!==params.get('customModel')||activeDeployPoolRole!==role;
 const previousNode=selectedDeployNode;
 deploySession=next;
 activeDeployPoolRole=role;
 const plan=getActiveDeployPlan();
 selectedDeployRank=Math.max(0,Math.min(rank,plan.totalRanks-1));
 selectedDeployNode=Math.floor(selectedDeployRank/plan.ranksPerNode);
 if(!ready)return true;
 if(changed||previousNode!==selectedDeployNode){
  const macro=isMacroLevel();
  if(macro)level=next.mode==='pd'?'pd-overview':plan.nodeCount>1?'cluster':2;
  if(currentModel!==plan.targetModel)loadModel(plan.targetModel);
  else if(macro)applyLevel();
  else if(level===2){
   buildDeployOverlay();
   updateDeployOverlayPositions();
   updateUI();
   if(opts.embedded&&deploymentLayer!=='placement')frame(true,true);
  }else applyLevel();
 }
 syncDeploySelectionVisuals();
 invalidate(true);
 return true;
}
function showLevel(next){
 if(!ready)return;
 if((next===3||next===4)&&selectedDeployRank!==null){
  selection=deployColEntries.find(c=>c.active&&c.rank===selectedDeployRank)?.part||selection;
 }
 if(next==='cluster'||next==='pd-overview')enterMacroOverview();
 else setLevel(next);
}
function zoom(factor){
 const offset=camera.position.clone().sub(controls.target);
 offset.setLength(THREE.MathUtils.clamp(offset.length()/factor,controls.minDistance,controls.maxDistance));
 animation=null;
 camera.position.copy(controls.target).add(offset);
 controls.update();
 invalidate();
}
function setDeploymentLayer(next){
 if(!opts.embedded||deploymentLayer===next||!['placement','memory','communication'].includes(next))return;
 deploymentLayer=next;
 rootEl.dataset.layer=next;
 if(!isDeployOverlayActive())return;
 for(const item of deployColEntries)item.colGroup.visible=next==='memory';
 updateDeployOverlayPositions();
 frame(true,true);
 invalidate();
}
if(!opts.embedded)window.__viewer=viewerApi;
return {setTheme,dispose:disposeViewer,updateDeployment,selectRank:rank=>selectDeployRank(rank,false),showLevel,setDeploymentLayer,resetView:()=>frame(),zoom};
}
