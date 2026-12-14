# Wiki 索引

派生文件，由 `pnpm wiki:build` 生成，勿手改。共 206 页。

## 概念（concept）
- [AI Core：计算单元与数据搬运](concepts/ai-core.md) — 昇腾 AI Core 怎样算完一层？先把输入和权重搬到芯片上的缓冲区，矩阵单元做乘加，向量单元逐项处理结果。两者怎样交接，决定了多少搬运时间能被计算覆盖。 `04`
- [AISBench 与 EvalScope 实战：压测模式、指标口径对齐与精度基线评测](concepts/aisbench-and-evalscope.md) — 昇腾 vLLM Ascend 上用 AISBench、EvalScope 与 vllm bench serve 做性能压测与精度验收的实战指南：讲清三套工具分工、闭环与开环发压差异、双端 TTFT/TPOT/ITL 对齐、四类污染隔离与四类精度掉点排查。 `08`
- [API server 入口：一个 HTTP 请求怎样变成引擎里的请求](concepts/api-server-entry.md) — 追踪一条 HTTP 请求在 vLLM 前端进程里变成引擎请求的全过程：校验字段、套聊天模板、分词、核算长度与采样参数、先在本进程登记回程接收点，再挑一个数据并行组发往 EngineCore。同时理清流式与非流式的报错时机、独立 CPU 渲染服务，以及多组部署下的单前端与工具解析边界。 `10`
- [昇腾 950：一块数据怎样少绕路、少等候](concepts/ascend-950-architecture.md) — 从 Atlas A2/A3 分离核绕行主存、离散切片搬运与 FP8 反量化的痛点出发，顺着矩阵结果交给向量计算的小例，讲清昇腾 950 的 CV 片上直通、NDDMA 多维搬运、Buffer ID 同步、SIMD+SIMT 与原生 MXFP8/MXFP4。 `07 19`
- [昇腾 950：两张卡怎样接着把工作做完](concepts/ascend-950-execution-interconnect.md) — 从 Atlas A2/A3 多卡解码下发气泡、集合通信抢占向量核及机内机间协议割裂的痛点出发，顺着两卡求和实例讲清昇腾 950 的 STARS 2.0 硬件调度、CCU 专用通信卸载与 Unified Bus 2.0（URMA / UB Memory / UBoE）。 `16`
- [容器镜像、核心环境变量与 vllm serve 最小起服务清单](concepts/ascend-env-and-serve.md) — 按宿主机设备直通、环境变量四层甄别、最小起服务命令与三步冒烟的真实上线顺序，打通昇腾 A2/A3/310P/950DT 容器挂载、6 项退役旧开关排雷、910B3 显存余量与双机最小增补。 `07`
- [FlashAttention 与昇腾注意力算子族：片上 Tiling、Online Softmax 与 FA / FIA / PA / FA3 选路](concepts/ascend-flash-attention.md) — 从 Qwen3-8B 32K 注意力中间矩阵开销出发，拆解片上分块（Tiling）与在线 Softmax 动态重标定怎样做到零近似且免把 N×N 分数表写回设备显存，再厘清 v0.30.0 昇腾算子族（FIA、PA、早期 PFA/IFA 与训推一致 FA3）的选路条件、PIECEWISE 图模式边界与页交错 KV 拷贝开销。 `04`
- [新模型上线标准流程：核对兼容版本、识别仍维护的部署指南与权重选型](concepts/ascend-model-onboarding.md) — 在昇腾上把新模型跑通须依次过四道准入关：按硬件族对齐 vllm、vllm-ascend、CANN 与 torch_npu 五维配套，从 52 篇指南中筛出 25 篇仍维护指南并避开停护与分叉坑，理清三路模型注册解析，再按卡型选对权重格式、避开 A2/A3 原生分块 FP8 显存翻倍与 910B3 录图 OOM 陷阱。 `07`
- [昇腾算子下发流水与运行时调优：TASK_QUEUE_ENABLE、跨流显存复用与容器设备栈](concepts/ascend-runtime-and-tuning.md) — 按五层系统栈拆解昇腾 Python 层之下的运行时调优：宿主机内核、容器设备栈与 npu-smi 判读、算子下发队列与 910B3 冷启动实测、NPU 显存分配器时序，以及 HCCL 展开与三层超时边界。 `08`
- [注意力后端：模型机制、状态布局与设备实现的连接](concepts/attention-backend-family.md) — 注意力后端连接模型层与设备算子：每层声明自己的注意力机制，平台选择树决定状态布局、元数据格式与底层算子选路。标准 Qwen3-8B 全 36 层分组查询注意力统一绑定 AscendAttentionBackend 并共用一份元数据；混合架构则按「后端类名 + 缓存规格」归组并行协同。 `03`
- [注意力代价：容量、计算与访存](concepts/attention-cost.md) — 历史变长时，密集注意力每步读取随长度线性增长，内容选取型稀疏注意力主读封顶但打分与缓存仍线性增长，滑动窗口与线性固定状态则把读写封在常数上界；以 Qwen3-8B 与 Qwen3-30B-A3B 核算四项开销与 Roofline 算术强度。 `04`
- [Attention 与 Q/K/V：当前位置怎样从历史里取信息](concepts/attention-qkv.md) — attention 让每个位置按内容相关度从自己和前面的位置取信息。本页先用 3 位置 4 维小例手算 Q/K/V 打分、1/√d 缩放、softmax、因果掩码与多头， 再通过八位置二维交互机制图与标准 Qwen3-8B（32Q:8KV、head_dim=128、逐头 QK-Norm）走通全链路。 `01`
- [Block Table：请求里的第几个位置，落在缓存池的哪一格](concepts/block-table.md) — 块表的每一行都记着一条请求按顺序使用的缓存块号。即使这些块在显存里互不相邻，读旧位置和写新位置时也能查表找到对应的格子。 `02`
- [CANN 与 HCCL：计算、通信和物理链路](concepts/cann-hccl.md) — CANN 提供昇腾计算软件能力，HCCL 负责组内集合通信；先沿单机 Qwen3-8B TP=2 的 All-Reduce 走通框架请求、通信库与物理链路四层，再系统拆解四层软件栈配套、多机多通信域分工、四步设备网络预检、HIXL 端点资源与 AI QoS 流量调度边界。 `05`
- [大规模推理集群基础设施：机柜、双平面网络、共享存储与权重分发](concepts/cluster-infrastructure-and-storage.md) — 补齐大模型推理集群的机房物理底座：从 42U 机柜功耗墙、Scale-up 与 RoCEv2 Rail-Optimized Clos 三平面隔离、昇腾 A2/A3/950DT 跨机预检与 RoCE MoE 约束，讲到四类存储惊群量化、910B3 冷启动实测及 NetLoader/RFork/拓扑调度闭环。 `05`
- [昇腾多实例集群部署与路由：DP 外部拉起、前缀感知分发与优雅摘流](concepts/cluster-serving.md) — 用白话讲清昇腾多实例推理集群为什么不能按无状态微服务直接上 Kubernetes：对比外部 DP 协同与独立多实例代理的故障边界，拆解前缀感知路由、/load 负载探测与 ZMQ KV 事件如何保住缓存命中率，并对齐冷启动录图探针窗口与 --shutdown-timeout 优雅摘流时序。 `08`
- [通信基础：rank 之间怎样交换和归约张量](concepts/collective-communication.md) — 集合通信规定一组参与者怎样交换数据以及结束后每张卡持有什么：用 2 卡与 4 卡分格图及二维交互机制图演示八种原语与 ring All-Reduce，区分逻辑载荷与链路传输量、机内 HCCS/UB 与跨机 RoCE 带宽悬崖，并结合 Ascend 910B3 真机微基准拆解 MC2 与 AllGather 通信路径。 `05`
- [多条请求：在官方双机部署上一步怎样装下它们](concepts/concurrent-requests.md) — 沿混合并发场景 M（执行组 DP0 跑 12 条生成请求并新接 1 条 6000 token 请求，DP1 跑 7 条生成）与 DP1 空闲变体 M′，展示选组、分预算、抢占、图尺寸补齐与跨组对齐、专家通信切换及空闲陪跑。 `09`
- [Continuous Batching：每步退旧补新、一维紧拼，打破静态批等待](concepts/continuous-batching.md) — 摒弃整批对齐补零与慢请求锁死，按单步迭代动态挑选请求、一维无填充拼接 token，并在每步末尾对完结请求即退即释块；配合 waiting 与 running 两队列、三道预算闸门及 LIFO 抢占重算，撑起高吞吐低延迟在线服务。 `02`
- [昇腾 vllm serve 调参全景指南：五步参数决策地图、显存实测明细与源码排雷](concepts/core-cli-params.md) — 按真实上线顺序建立昇腾 vllm serve 完整参数决策地图：从量化与 TP/EP/PP 并行、910B3 60.96 GiB 稠密与 MoE 显存实测明细、图编译融合、批预算 6 分支求值，到静默失效与 P/D 联检排雷。 `08`
- [DeepSeek 生产实践：一条请求怎样走过整套服务](concepts/deepseek-serving-case.md) — 从长输入挤停在线吐字的真实痛点出发，一步步推演为什么把图片编码（E）、预填充（P）、逐字解码（D）和共享存储（3FS）拆成独立资源池，拆清缓存命中却首字仍慢的计时明细与分流维度，并对照昇腾 A2/A3/950DT 落地边界。 `09`
- [DeepSeek-V4.1-Flash：长历史怎样少存、少重算](concepts/deepseek-v4-1-flash.md) — 为什么 40 层模型读百万级长文不必把历史算 40 遍、存 40 份？顺着前半层编码、后半层共享全局键值历史与交界截断走一遍，分清少算、少存与少读，核对配置、三项独立内存开销与昇腾跨代部署。 `09`
- [新模型适配与自定义算子开发实战：权重映射、量化注册与三条 NPU 算子路径](concepts/dev-new-model-and-custom-op.md) — 当一个新模型刚开源，或某层算子成为推理瓶颈时，千万别急着复制整份模型代码、从头写 C++ 核函数。本页从“优先复用、按需定制”的工程思路出发，带你走通架构注册、权重键名映射、量化方案登记、树外算子拦截，以及三条算子开发路径与跨代硬件能力门控。 `07`
- [主机内存与显存：数据现在放在哪](concepts/device-memory.md) — CPU 主机内存与昇腾 NPU HBM 显存各自独立管理，本页讲清权重一次 H2D 常驻、NPUCachingAllocator 分层管理、910B3 真机 60.96 GiB 可见基数与 non_torch 跳变，以及容器 cgroup v2 与设备 OOM 双侧分诊。 `04`
- [DP 请求路由：新请求派给哪一个 DP 组](concepts/dp-request-routing.md) — 开启数据并行（DP）后，前端服务进程为每条新请求选定归属的 DP 组：请求头指定组号则直接派往并计入本前端在途数，否则综合在途请求兜底、队列条数与 KV 缓存占用率斜坡罚分挑出分数最小的组。本文基于 v0.30.0 主基线拆解选组优先级、计数同步滞后、偏斜代价、三种部署模式与运行边界。 `13`
- [Embedding：按编号查表取出 token 的向量](concepts/embedding.md) — Embedding（嵌入）把词表编号换成向量。编号决定去表里取哪一行，模型学到的那一行数，才是后面各层计算的起点。 `01`
- [引擎有哪几个进程：API server、EngineCore 与 Worker](concepts/engine-processes.md) — vLLM 把推理服务分成 API server、EngineCore 与 Worker 三类角色：客户端模式决定前端与引擎是否分进程，executor 决定 Worker 是否独立成进程。进程内存彼此隔离，请求状态、补丁与 Ascend 配置缓存均按进程独立维护。 `10`
- [Engram 条件记忆：N-gram 哈希查表与 Host DRAM / RDMA 共享](concepts/engram-conditional-memory.md) — Engram（条件记忆表）把海量只读短语知识放进按相邻词元（N-gram）哈希检索的巨型查表层里：单步推理只触达极少数命中行，昇腾因此能将数百 GiB 静态大表卸载到宿主机主存（Host DRAM）甚至跨实例共享池，把昂贵的 NPU 板载显存（HBM）留给主干权重与动态 KV cache。 `09`
- [认识 GLM-5.3-Flash：模型长什么样，每种层从哪里来](concepts/glm-5-3-flash.md) — GLM-5.3-Flash 模型形状的唯一出处：主干 45 层含 34 层线性注意力（KDA）与 11 层稀疏注意力（MLA），配四路残差、3 层稠密前馈与 42 层 288 选 8 混合专家（MoE），外加 1 个多 token 预测（MTP）草稿层。 `09`
- [GLM-5.3-Flash 分册六：昇腾平台接线、运行器两步步进与图编译实录](concepts/glm-5-3-flash-ascend-runtime.md) — 解剖双机 16 卡 GLM-5.3-Flash 在 vllm-ascend 昇腾执行层的端到端运行时账本，涵盖 640 块豁免与 19 进程 Patch、双试跑显存三扣减、R1 两步步进、34 层 KDA 与 11 层稀疏 MLA 算子及 7 档 ACLGraph。 `09`
- [GLM-5.3-Flash 分册一：稀疏 MLA、KDA 线性状态与 Lightning Indexer 选块](concepts/glm-5-3-flash-attention-and-dsa.md) — 集中解剖双机 16 卡 GLM-5.3-Flash 的异构混合注意力架构：34 层 KDA 门控增量线性注意力、11+1 层零维 NoPE 稀疏 MLA 潜向量吸收、Lightning Indexer 与 kpool 四合一压池选块、133K 满长访存账本及后端三条目分组注册。 `09`
- [GLM-5.3-Flash 分册三：异构双池 KV 状态、稀疏读取与 MTP 验稿回退](concepts/glm-5-3-flash-kv-and-mtp.md) — 解剖双机 16 卡 GLM-5.3-Flash 将 34 层 KDA 线性状态、12 层稀疏 MLA 潜向量与 MTP 候选槽位装进同一个缓存池的完整账本：逐项核算按位置与按请求字节账、640→5×128 双尺度分块、A6 验稿回退闭环，以及 v0.30.0+ glm5next 规格演进。 `09`
- [GLM-5.3-Flash 分册二：mHC 四流残差、限幅 SwiGLU、288 专家与 W8A8 量化](concepts/glm-5-3-flash-mhc-and-moe.md) — 集中解剖双机 16 卡 GLM-5.3-Flash 的骨干计算与量化账本：154,880 词表 TP8 并行与 MTP 共享 lm_head、mHC 四流残差与 20 轮 Sinkhorn 双随机混合、限幅 10 SwiGLU 前馈、288 选 8 Sigmoid 偏置 MoE 路由、W8A8 按层混合精度双账本及异步 MTP 位掩码边界。 `09`
- [GLM-5.3-Flash 分册四：双机 TP8/DP2/EP16 组网、通信账与并行耦合](concepts/glm-5-3-flash-parallel-comm.md) — 解剖双机 16 卡 GLM-5.3-Flash 的多卡通信与并行耦合全账本，涵盖三大 HCCL 通信域、218 个同步边界、TP8/DP2/EP16 协同、128 门槛 MC2 切换、EPLB 冗余账及 SP/PP/DCP/KVPP 约束。 `09`
- [GLM-5.3-Flash 分册五：非对称 PD 分离、分级卸载与跨实例缓存算例](concepts/glm-5-3-flash-pd-and-offload.md) — 解剖双机 16 卡 GLM-5.3-Flash 面对 PD 分离、本机三级卸载与跨实例缓存池的五组状态账本，涵盖硬拆 1P1D 退回 EP8、旧版 V1 full 组误乘、CPU/Layerwise/Sparse 门禁及 KV Pool/UCM 对齐。 `09`
- [GQA：几个查询头共读一组 K、V，省下什么、付出什么](concepts/gqa.md) — GQA 把查询头等分成若干组共读同一组 K、V，使 K/V 投影与 KV cache 按头数比同比例缩小，而逐头打分、汇合与输出投影不变；本页结合 Qwen3-8B（4:1）与 Qwen3-30B-A3B（8:1 及 TP=8 复制拐点）算清开销，并拆解昇腾 FIA 直读与 Mooncake+C8 边界。 `01`
- [昇腾四族硬件体系：NPU、板卡、服务器与超节点](concepts/hardware-devices.md) — 分清昇腾 NPU 裸片、加速板卡、服务器与超节点机柜四级物理结构及运行时逻辑 Device 边界，掌握 v0.30.0 四族硬件能力档案（A2/A3/310P/A5）、主机内存与设备显存独立边界以及机内 HCCS/UB 与跨机 RoCE 带宽差距。 `04`
- [HCCL buffer：通信缓冲怎样配置与占用显存](concepts/hccl-buffer.md) — HCCL 是昇腾的集合通信库。它为跨卡交换预留显存，这部分空间越大，留给请求历史的空间就越少。 `13`
- [读懂 HuggingFace 模型目录与 config.json：从字段认清架构、显存与坑点](concepts/hf-model-anatomy.md) — 下载几十 GiB 权重前先读懂 HF 目录五类轻量文件：分清 ModelConfig、API Server 与 NPUWorker 职责，结合 Qwen3 与 910B3 真机核算权重与 KV 显存开销，提前排掉 A2/A3 原生 FP8 静默反量化、head_dim、截断与采样暗坑。 `07`
- [主机内存与大页：为什么同样的缓存会有不同的访问开销](concepts/host-memory-and-hugepages.md) — 主机替推理卡保存大量历史数据时，查找内存地址也会消耗时间。大页能减少地址映射的数量，代价是更难分配和灵活回收。 `07 11`
- [推理测量：怎样知道服务真的变快了](concepts/inference-benchmarking.md) — 同一次请求，服务器报出首词、客户端收到数据和读者看见第一个字，可能相隔很久。先选好计时起点和终点，再用相同负载比较延迟、吞吐和达标请求数。 `08`
- [容量与恢复：平时够用，为什么出故障就排长队](concepts/inference-capacity-and-reliability.md) — 用单实例在延迟目标内能完成的请求数，估计正常运行和故障期间各要留多少实例，以及恢复后还要多久才能清空积压。 `08`
- [输出异常排查：同样的问题，回答为什么变了](concepts/inference-correctness-troubleshooting.md) — 沿着输入编号对齐、贪心锁定首次分歧、五路单变量隔离到离线 MSProbe 与线上 Runtime Guard 取证，把模板/采样等前后处理失误与真正的数值溢出、量化掉点、静态图回放和多卡并行分歧彻底拆开。 `08`
- [性能分析：设备到底在算，还是在等](concepts/inference-performance-analysis.md) — 从关键路径与屋顶线（Roofline）算术强度出发，用 msprof、torch_npu.profiler 与 MindStudio Insight 时间轴解剖主机下发、算力、显存带宽与跨卡通信四类气泡，对齐 TTFT/TTFB/TTFC 边界与 Prometheus/OTLP 监控口径。 `08`
- [性能排障：找到等待以后，怎样选优化办法](concepts/inference-performance-troubleshooting.md) — 从排队、长执行步、主机空隙、缓存抢占风暴、多卡掉队与返回等待六条证据路径定位推理变慢的真实根因，对齐首响与词间尺子，并给出昇腾现场取证命令与单变量对照优化法。 `08`
- [推理性能分析：为什么回答到一半会停顿](concepts/inference-performance-walkthrough.md) — 跟着正在流式回答的请求 D 抓出一次 240 ms 中途停顿：理清 TTFT/ITL/TPOT 业界口径，对齐客户端、调度器与芯片时间轴，做完长提示词分块 A/B 对照实验并算清首字与吐字之间的硬取舍。 `08`
- [推理排障入口：先找到问题发生在哪一步](concepts/inference-troubleshooting.md) — 面向昇腾推理服务的启动失败、崩溃强杀、显存溢出、多卡通信超时、输出异常与配置不生效等故障，先定界「最后正常点」并揪出首错 Rank，再借交互式排障工作台与最小取证命令分诊止损（纯性能慢单链性能排障专页）。 `08`
- [KV cache：新 token 留下历史，下一步接着读](concepts/kv-cache.md) — 每生成一个新 token，都要把前面的位置重新算一遍吗？模型把各层算过的键和值（K、V）保存在显存里，下一步直接读取，只为新位置计算这一份。下面的例子里，需要投影的位置从累计 18 个减到 6 个。 `02`
- [KV cache 显存预算：启动时怎样一项项扣出来](concepts/kv-cache-memory-profiling.md) — NPUWorker 用一次试跑估计计算峰值，扣除权重和运行时开销，再决定能给 KV cache 留多少显存。 `07`
- [KV cache 规格：每层的状态怎样换算成页、编进缓存组](concepts/kv-cache-spec.md) — KV cache 规格（KVCacheSpec）是每个要存状态的层在启动时交给缓存管理器的说明：一块覆盖多少个位置、每个位置或每份状态占多少字节。管理器据此算出一页多大，再把管理方式兼容的层编成缓存组；标准 Qwen3-8B 全 36 层归为单一缓存组并 1:1 映射，异构混合模型则需跨档页对齐与多组拆分。 `02`
- [层与隐藏表示：hidden 如何沿残差流穿过每一层](concepts/layers-and-hidden.md) — hidden 是模型为每个输入位置维护、逐层改写的向量。本页先讲清多层串联与残差累加机制，用 4 维手算走完单层两段计算，再落到标准主基线 Qwen3-8B 的 36 层同构单流残差（[T, 4096]、73 次主干 RMSNorm + 72 次残差相加），分清本轮 hidden、KV cache 与权重的边界。 `01`
- [线性注意力与门控增量法则：用定长矩阵状态替代逐词 KV 历史](concepts/linear-attention.md) — 线性注意力去掉逐位置 Softmax，借核特征映射与矩阵乘法结合律把历史压进固定形状的状态矩阵，在 Prefill 走分块并行、Decode 走逐词递推。本页用同一套二维算例推演纯累加、DeltaNet 误差擦写、Qwen3-Next 的 Gated DeltaNet 到 KDA，并核算 MambaSpec 双状态规格与显存边界。 `02`
- [lm_head：把最后的隐藏向量变成每个 token 的分数](concepts/lm-head.md) — lm_head 把末层隐藏向量投影到词表空间得到 logits。本页沿用全廊统一的 6 词教学词表与「我喜欢 → 猫」算例演示点积打分与 Softmax， 再落到标准主基线 Qwen3-8B 的末层 RMSNorm、独立 lm_head [4096, 151936]、TP2 列切打分与 All-Gather 拼齐，最后交代多卡通信变体边界。 `01`
- [BF16、INT8、FP8 与 FP4：位数一样，数值为什么不一样](concepts/low-precision-formats.md) — 从 FP32、FP16、BF16 与 INT8 出发，拆解 FP8、HiF8、NF4、MXFP8、MXFP4 与 NVFP4 的位域分配和块级缩放；区分权重文件精度、加载后 HBM 驻留格式与 Cube 实际计算类型，对照 vllm-ascend v0.30.0 下 A2/A3、310P 与 Ascend 950 的四族选路边界。 `04`
- [矩阵乘与权重：从输入向量到输出表示](concepts/matmul-and-weights.md) — 权重是模型训练学到、推理时只读的一张数表，每一列是一个配方；矩阵乘就是照配方把一个位置的几个数重组成新的一排。本页先用示意数演一个输出数与一批 token 怎么算，再分清参数量、计算量、容量与访存，最后落到标准 Qwen3-8B 单层七投影与张量并行切分规则。 `01`
- [存储层级与数据搬运：从 SSD、DRAM、HBM 到 L2 与片上 SRAM](concepts/memory-hierarchy-and-data-movement.md) — 从容量–带宽–延迟物理权衡出发，讲透 NVMe SSD、主机 DDR DRAM、片旁 3D 堆叠 HBM、片上共享 L2 Cache 与核内 Scratchpad SRAM 的工作原理，追踪模型冷启动（Page Cache / Pinned Memory / PCIe DMA）与单步前向（GM / L2 / MTE 双缓冲 / Cube-Vector）两条完整数据搬运链路。 `04`
- [MLA：多个注意力头怎样共用一条压缩后的历史向量](concepts/mla.md) — MLA（Multi-head Latent Attention，多头潜在注意力）把每个位置的多头 K、V 压成一条共享低秩潜向量存入 KV cache，解码时通过矩阵吸收与解耦 RoPE 避免逐位置展开，并在昇腾 NPU 上结合 MLAPO 融合前处理与分形 NZ 优化访存。 `02`
- [MLP、residual 与 RMSNorm：一个子层怎样更新 hidden](concepts/mlp-residual-norm.md) — 以单条残差连接、Pre-RMSNorm 与 SwiGLU 为主线，讲清「旁路保留输入 + 支路计算改变量 + 两路相加」。本页先用 2→4→2 手算建立直觉，再在标准主基线 Qwen3-8B（eps=1e-6、4096 → 12288 → 4096 无偏置 SwiGLU）中用交互 3D 走通全链路，最后对照 LayerNorm/Post-Norm 与异构架构变体。 `01`
- [Model Runner V2：常驻设备缓冲、异步调度与从可选到统一的执行引擎演进](concepts/model-runner-v2.md) — Model Runner V2 把每步状态从主机重排迁往固定请求行与常驻设备缓冲：以 AscendInputBuffers 预留步内切片空间、用 UVA 承载请求历史 token 编号并按索引异步收集，模块化承接 PCP 与上游控面 EPLB；v0.30.0 按环境变量开启，v0.32.0rc 切为默认并留 V1 兜底，v0.34.0 起物理移除 V1 统一为唯一路径。 `03`
- [MoE：一层里放很多专家，每个 token 只用几个](concepts/moe.md) — 混合专家模型（MoE）把一层里的前馈计算分给多个专家。以 Qwen3-30B-A3B 为例，路由器为每个词元给 128 个候选专家打分，只运行选中的 8 个，再按权重合并结果。增加候选数会增加参数和打分开销。 `06`
- [MoE 通信调度状态机与运行期权重重切分：AllGather / MC2 / Fused MC2 / MegaMoe / AllToAll 与 WeightSwitchMixin](concepts/moe-comm-dispatch.md) — vllm-ascend v0.30.0 将四族昇腾硬件的 MoE 通信收拢进 HardwareProfile 与 select_moe_comm_method 状态机，依动态 mc2_tokens_capacity 切换 AllGather / MC2 / MegaMoe / AllToAll，并以 WeightSwitchMixin 实现运行期权重零拷贝重切分。 `14`
- [msprobe 逐层精度对齐与输出异常定位：从张量转储到算子分歧隔离](concepts/msprobe-accuracy-debug.md) — 用白话讲清如何借助昇腾 MindStudio msprobe 在 CPU/GPU 标杆与 NPU 推理之间做逐层张量比对：先靠轻量统计摘要锁定第一处数值断崖层，再只针对单层单步落盘原始张量，结合余弦相似度、最大绝对误差与 NaN/Inf 精准定位首个出错算子，避免动辄数百 GB 的全量转储拖垮磁盘。 `08`
- [多模态推理与视觉编码基础：Patch 展开、M-RoPE、ViT 数据并行与两级编码缓存](concepts/multimodal-inference.md) — 多模态推理先在前端完成媒体下载、CPU 预处理与占位展开，再经 ViT 编码原地覆写进文本嵌入并以三维 M-RoPE 注入时空坐标；本页讲清前端预处理、四级缓存分工、ViT --mm-encoder-tp-mode data 并行与 v0.30.0 两级 ScoreEncoderCacheManager。 `01`
- [NPUModelRunner：每张卡上把一步计划跑成 token 的执行者](concepts/npu-model-runner.md) — model runner（昇腾 v0.30.0 默认为 MRV1 的 NPUModelRunner）是每张卡 Worker 内执行一步的核心对象：先对照持久批次拼好本步输入并跑前向，只取需预测的行算出词表分数暂存进单槽位执行状态，引擎第二次调用时再取出完成采样与按需草拟。 `03`
- [一条请求：在官方双机部署上从提示词走到回答结束](concepts/one-request.md) — 沿 4 个 token 的示例请求 R1，在两台 Atlas 800 A2（双机数据并行 DP2 × 机内张量并行 TP8、16 卡专家并行 EP16、多 token 预测 MTP 草拟 3 个）部署上走完七站，给出每张卡的形状、通信次数与字节数。 `09`
- [从算子到 AI Core：分工、融合与分块](concepts/op-to-ai-core.md) — 逐层前向中，算子怎样拆成矩阵（Cube）与向量（Vector）执行段、主机侧（Host）怎样制定分块规划（tiling）、设备核怎样搬入计算并写回；以 v0.30.0 标准 Qwen3-8B 残差融合均方根归一化对照单参归一化路径说明。 `16`
- [PagedAttention：把 KV 显存切成等长物理块](concepts/paged-attention.md) — vLLM 把 KV 缓存池划成等长的物理块，昇腾默认块长 block_size 为 128 个 token。请求按需借还，注意力算子查块表就能跨块读取。这样能消除块间外部碎片，让相同前缀共享完整块，每条请求只在尾块留下未用空间。 `02`
- [生成、池化与语音转写分别走哪条计算路径](concepts/pooling-and-non-ar.md) — 同样是处理一段输入，有的任务要接着写，有的只要一个向量或分数。看输出怎样产生，就能判断模型是否需要一轮轮解码。 `05`
- [Prefill 与 Decode：提示词怎样处理，回答怎样接着往下写](concepts/prefill.md) — 模型读完提示词时，就能选出回答的第一个词。要选第二个词，才需要把第一个词送回模型。理解这次交接，就能算出生成一段回答需要多少步。 `02`
- [准备输入：把一步的请求计划拼成模型能吃的几张表](concepts/prepare-inputs-flow.md) — 调度器每步只给「哪些请求、各算几个 token、新借了哪些块」；Worker 里的 model runner 把这些 token 首尾紧排成一维序列，逐个配上词表编号、请求内位置与 KV 写入槽位，再按请求记下边界、长度与选行并组装注意力元数据。批次行号、位置、槽位是三套不同的编号。 `03`
- [量化验收：怎样判断省了内存、保住质量、真正提速](concepts/quantization-evaluation.md) — 把量化验收拆成产物一致性、中间数值、任务质量、四项显存指标与达标吞吐；基于 v0.30.0 Qwen3 标尺与 910B3 微基准解释为什么文件变小不等于显存同比例下降、也不等于推理翻倍提速，并给出可复核的五步对照验收流程。 `04`
- [量化方法与校准：PTQ、QAT、AWQ、GPTQ 怎样选择](concepts/quantization-methods.md) — 从权重、激活、键值缓存分别量化出发，解释 W4A16、W8A8、分组粒度和校准，再比较 PTQ、QAT、RTN、AWQ、GPTQ、SmoothQuant 的目标与代价；用等价缩放手算例串联算法、ModelSlim 离线制包与 v0.30.0 昇腾加载契约，并厘清加载时量化、工具导出格式与 GGUF/bitsandbytes 插件边界。 `04`
- [怎样读 vllm-ascend 源码：先抓请求主线，再带着问题追到实现](concepts/reading-vllm-ascend.md) — vllm-ascend 是挂在 vLLM 上的昇腾硬件插件，一条推理请求跑的是两个仓库拼装起来的代码。本页用白话讲清为什么不能按目录硬啃、怎样先抓稳七站请求主线，再沿数据流、配置流、实现流三条路线追查源码，并给出异步报错定界与跨版本行为比对的实操方法。 `07`
- [一条请求的代码路径：七站各在哪个进程、经过哪些函数](concepts/request-call-chain.md) — 把单条生成请求的七站落回代码：前端注册输出队列与反分词器后经 ZMQ 提交给 EngineCore，EngineCore 排步并驱动 Worker 准备输入、跑前向、在前向返回空值时采样并回传 token；结合日志前缀、traceback 与三层超时定位故障站点。 `03`
- [敲下回车之后：一条真实聊天请求怎样穿过 API Server、并发排班与显存池流式回到屏幕](concepts/request-journey.md) — 把单条请求放进真实在线并发推理服务：追踪一次 POST /v1/chat/completions 如何依次穿过 vLLM API Server、排班队列、分页 KV 显存池、同车逐词解码与 SSE 流式回传，理清 TTFB、TTFT、TTFC/TTFVT 与 TTFA 口径及四大并发痛点。 `02`
- [穿过模型全景：一句文字怎样在模型内部算完两轮、选出下一个词](concepts/request-overview.md) — 不引入多机并行与混合模型术语，用一个 6 词教学小词表从头到尾跟完一条请求「我喜欢 → 猫。」的两轮（Prefill 与 Decode）、四件事，以及「Host CPU — HBM 显存 — AI Core」三块硬件地盘的配合。 `01`
- [请求收尾：一条请求结束或被中止后，它占的东西怎样一件件还回去](concepts/request-teardown.md) — 请求收尾是一条请求停下后，前端、引擎与 worker 各自删掉记录并归还 KV 块引用的过程：理清正常判停、停止串命中与客户端断连 abort 的释放次序，分清还块（引用计数减 1）、抢占与清空前缀缓存，以及异步调度、多 DP 路由与 PD 分离延迟还块边界。 `02`
- [Roofline 模型与性能三角：算力墙 vs 带宽墙与算术强度拐点](concepts/roofline-and-metrics.md) — 连接第三章的请求调度与第四章的昇腾硬件：先拆清首字时延 TTFT、流式间隔 ITL、每词均值 TPOT 与系统吞吐组成的性能三角，再用算术强度与 Roofline 折线解释为什么单请求 Decode 卡在 HBM 带宽斜坡、Prefill 撞上 Cube 算力屋顶，以及批处理与 W8A8 量化如何移动工作点。 `04`
- [RoPE：用旋转编码位置，让位置影响只取决于相隔多远](concepts/rope.md) — RoPE 在 q、k 点积前按各自位置编号旋转二维分量对；固定内容向量时，位置对点积的影响只取决于两者相隔多远，频率基数与 YaRN 等缩放决定可覆盖的长度范围。本页结合标准主基线 Qwen3-8B（128 维全维旋转、rope_theta = 1,000,000）讲清旋转原理、写缓存边界与长上下文扩展。 `01`
- [Sampling：从词表分数里定下一个 token](concepts/sampling.md) — 模型给词表里每个词打完分，sampling（采样）按请求设置从中定下一个 token。本页沿用全廊统一的 6 词教学词表手算 temperature、softmax、top-k、top-p 与设备端指数噪声抽取，走通标准主基线 Qwen3-8B（[B, 151936]）单 token 采样、参数覆盖优先级与停止判停全链路。 `01`
- [高阶采样、惩罚项、Beam Search 与 Logprobs：vLLM V1 采样流水线与昇腾快慢路径](concepts/sampling-advanced.md) — 本页讲清 vLLM V1 Sampler 的 9 步严格顺序、白名单/禁词/偏置、三类重复惩罚、自定义 LogitsProcessor、Top-k/Top-p/min_p 重归一差异、思考预算、四模式 Logprobs 与外置 Beam Search，以及 vllm-ascend v0.30.0 昇腾快慢路径分流与 MRV2 演进。 `05`
- [稀疏注意力：先挑位置，再只读这些位置](concepts/sparse-attention.md) — 稀疏注意力把「找相关历史」与「精算主注意力」拆成两步：每个查询先从因果历史中挑出少量关键位置（如 DeepSeek-V3.2 的 DSA 用轻量 indexer 选 top-k），再只在入围位置上打分、重归一化与汇合，将主注意力开销从 O(L²) 压到 O(Lk)；落选历史仍须留在缓存中备选。 `02`
- [流式输出：token 编号怎样变成一段段推给客户端的文字](concepts/streaming-output.md) — 流式输出让客户端边生成边看到文字：引擎每步交回新 token 编号，前端 OutputProcessor 先停表记录（服务端 TTFT），再经增量反分词补齐 UTF-8 字节、按停止串扣字并由单槽收集器拼成 SSE 帧推出；理清 TTFB/TTFT/TTFC/TTFA 与 ITL/TPOT 指标边界及思考过滤副作用。 `02`
- [ND 与 NZ：张量的数值没变，内存里怎样重新排列](concepts/tensor-layout.md) — ND 是 N-Dimension（通用行优先多维格式），NZ（FRACTAL_NZ）按块间大 N、块内小 z 的遍历形状命名；用同一张矩阵演示分块重排、补齐和地址变化，再区分 shape、stride、dtype、量化打包与设备格式，核对 v0.30.0 昇腾权重与 KV cache 的布局边界。 `04`
- [Token 与分词：从文本消息、chat_template 到模型编号序列](concepts/token.md) — 模型用整数编号表示文本片段。输入时，分词器把一段话切成 token 并查出编号。输出时，几个编号有时要凑在一起才显示得出一个字。 `01`
- [v0.30.0 生产基线与四版本升级冲击波：从 v0.30.0 到 v0.32.0rc / v0.34.0 / main 避坑指南](concepts/v030-release-baseline.md) — 将 v0.30.0 立稳为全站唯一生产主基线：拆解旧脚本迁入时的配置收口、A2/A3 原生 FP8 静默反量化与 910B3 水位 0.92 录图余量，并按版本阶梯梳理升往 v0.32.0rc、v0.34.0 与 main 的五大冲击波。 `08`
- [vllm-ascend 如何接入 vLLM：两仓分工与五个扩展点](concepts/vllm-ascend-overview.md) — vllm-ascend 是让通用大模型推理引擎 vLLM 跑在昇腾 NPU 上的独立硬件插件包：收发请求、排队调度与缓存块分配沿用上游 vLLM，卡上算子、模型适配、显存管理与多卡通信由插件按五个扩展点接管。 `07`
- [源码目录地图：把文件放回推理架构](concepts/vllm-ascend-repo-map.md) — 按“想查什么问题”带你认识 vllm 与 vllm-ascend 的两仓目录分工：为什么插件要镜像上游目录结构、读 Qwen3-8B / Qwen3-30B-A3B 应该从哪四个文件起步，以及遇到异构自研模型时如何跨目录定位。 `07`
- [EngineCore：vLLM 里一圈一圈推着请求往前走的循环](concepts/vllm-engine-core.md) — EngineCore 是 vLLM 里驱动请求不断往前推进的主循环，归属同一实例的请求共用这一个循环。本页先按同步两圈示意拆解「收消息 → 调度 → 交出执行 → 更新」的四步骨架，再对照单实例 Qwen3-8B 与跨组 MoE 部署讲清批次队列重叠、单步产出数与空闲组陪跑通信。 `10`
- [KV 块分配：块从池里借出、共享、归还](concepts/vllm-kv-block-allocation.md) — 启动时切好的 KV 块由 BlockPool 管理：请求需要新空间时从空闲队头借块（ref_cnt 0 → 1），前缀命中的满块通过 touch 加计数共享；归还时带哈希的缓存块排回队尾保护前缀，无哈希或未开缓存的块插回队头优先重用。先以 Qwen3-8B（TP1、BF16，128 tok/块、18 MiB/块）走通单组流程，再拆解多缓存组共用同池的滑窗回收与抢占边界。 `11`
- [Platform：硬件适配的接口契约](concepts/vllm-platform-interface.md) — Platform 约定上游 vLLM 怎样询问硬件能力、校验配置并索要执行组件；本页以 v0.30.0 主基线沿服务启动全流程分清平台、Worker 与模型的职责，理清惰性仲裁规则及主机内存、设备显存与 token 预算的区别。 `07`
- [Scheduler：每一步给哪些请求算几个 token](concepts/vllm-scheduler.md) — Scheduler 在 EngineCore 每步开头按「应算位置 − 已算位置」统一混排 prefill 与 decode：先在双预算、请求数上限和空闲 KV 块内续排 running 并处理抢占，再用余量接纳 waiting、打包增量 SchedulerOutput 并在步末更新进度并归还空闲块。 `12`
- [vLLM V1 的形状：请求、调度计划和执行结果怎样在组件之间循环](concepts/vllm-v1-shape.md) — vLLM V1 把在线推理服务拆成前端、EngineCore、Worker 三类角色：前端管文本与分词，EngineCore 每步排定调度计划并更新进度，Executor 驱动各卡 Worker 执行前向与采样。本页以 v0.30.0 下的 Qwen3-8B 单组循环与 Qwen3-30B-A3B 多组 MoE 陪跑为主线，厘清两道跨进程边界与生产防坑要点。 `10`

## 特性（feature）
- [ACL Graph：捕获、批形状与重复执行](concepts/acl-graph.md) — ACL Graph 把一串设备任务录下来，以后遇到匹配的批次就能一次提交、整串回放，减少设备等主机发指令的时间。录下来的图也会占用显存。 `16`
- [AI QoS：共享链路拥塞时，哪类流量先走](concepts/ai-qos.md) — AI QoS 在受支持的 Atlas A3 网络上按搬运引擎（AIV / SDMA / PCIEDMA）给流量打源标签、映射虚拟通道并设置严格优先级，在共享出口拥塞时让关键通信先走；同时讲清端点与交换机两步配套、恢复边界及运维红线。 `07 09`
- [Ascend 配置：三个地方能写，哪个值真的生效](concepts/ascend-config-system.md) — 昇腾推理开关分散在通用命令行参数、--additional-config JSON 与环境变量三个入口，本页以 v0.30.0 主基线讲清 Pydantic 严格解析、进程单例缓存、平台角色改写与四版本收口演进。 `07`
- [Patch 机制：昇腾怎样在运行时换掉 vLLM 的函数和类](concepts/ascend-patch-system.md) — 当上游 vLLM 的正式插件口子还覆盖不到内部函数时，vllm-ascend 会在进程启动期修改内存里的模块符号表，把上游名字改指向昇腾实现。本页以 v0.30.0 为主基线，讲清运行时函数替换的原理、platform 与 worker 两类注入时机的生死界限、三层去重护栏，以及从 v0.30.0 到 v0.34.0/main 补丁数量持续瘦身的演进脉络。 `07`
- [Async scheduling：趁卡在算，先把下一步排好](concepts/async-scheduling.md) — 异步调度让 CPU 在 NPU 算这一步时提前排好下一步：调度器用输出占位记录尚未回传的 token，Worker 在设备侧原地补齐真值，结果回传后再核销占位。讲清重叠收益、跨进程占位回填协议、投机解码乐观计数、抢占过期输出、自定义调度器异步版要求及 DBO 昇腾边界。 `12`
- [Balance Scheduling：一组顶满，各组一起停收新请求](concepts/balance-scheduling.md) — Balance Scheduling 是 vllm-ascend 给多 DP 组 MoE 混部部署加的一道全局准入闸门：每步末尾各组经 CPU Gloo All-Gather 互报在算条数，只要任一组顶到上限，下一步全体暂停接纳排队请求。本文基于 v0.30.0 主基线拆解防滚雪球原理、主循环挂载防死锁原因、只数条数的步宽盲区，以及自 v0.33.0/v0.34.0 起的弃用演进。 `12`
- [批不变性：相同输入为何会随同批请求改变结果](concepts/batch-invariance.md) — 温度设为 0、输入完全一样，把线上请求单独拿出来重跑却在中途分叉——因为换了同批伙伴后，矩阵乘底层改变了浮点加法的分组次序，末位舍入误差翻转了相近候选词的排序。本页讲清浮点非结合律怎样触发分叉、VLLM_BATCH_INVARIANT=1 怎样以吞吐换取固定归约顺序，以及标准模型与异构模型的验证和覆盖边界。 `08`
- [Batch-Job-Aware Scheduler：先给正在生成的请求留块，再按作业接新请求](concepts/batch-job-aware-scheduler.md) — vllm-ascend 面向离线批处理的调度器：接新请求前先估算 running 下一步的新增 KV 块需求并从空闲块扣留，只拿余额接新请求；waiting 按请求 ID 中的作业标签分桶，用已自然结束请求的 EWMA 输出长度估计动态切换长/短作业优先（LPT / 短优先），桶内按 Best-Fit 选请求。 `12`
- [Chunked prefill：长提示词分几步算完，正在生成的请求不被卡住](concepts/chunked-prefill.md) — Chunked prefill 让调度器在长提示词装不下本步剩余预算时按预算分段计算、跨段延续 KV 历史或递推状态，仅最后一段产出首个输出 token；它在不拆实例的前提下压低同批 decode 停顿，代价是长请求首字更晚、前缀历史跨段重读与试跑激活峰值耦合。 `02`
- [上下文并行（CP）：怎样分位置，又怎样算完整 attention](concepts/context-parallel.md) — 长序列怎样分给多张卡，为什么会头尾配对；用同一组位置追踪 All-Gather、Ring Attention 和 Ulysses，演算局部结果怎样按 LSE 恢复完整 attention，再对照 v0.30.0 至 main 的 Ascend PCP/DCP 三条路径、权重切分与耦合边界。 `15`
- [CPU 绑核：线程亲和性与 NUMA 局部性](concepts/cpu-binding.md) — 从物理拓扑与主机喂活瓶颈讲起，拆解 Worker 启动收尾阶段的 CPU 绑核、硬件中断分核与 NUMA 内存页迁移机制：从就近亲和交集建池、单节点跨界补池与同池平分，到 Atlas A2/310P、A3 与 Ascend 950 差异化路径、910B3 回退标本及 migrate_memory 边界。 `08`
- [Data parallel：请求怎样分进两组，空闲的组为什么陪跑](concepts/data-parallel.md) — 拆解 vLLM 昇腾数据并行（DP）中独立多副本、稠密内置 DP 与 MoE 跨组 EP（含空闲组陪跑与步宽对齐）的本质区别，并对照 910B3 真机实测、排队阀门与跨机 RoCE 禁配边界。 `04`
- [DFlash 到 DSpark：从块扩散并行起草到马尔可夫修正与动态验证预算](concepts/dspark.md) — DFlash 靠块扩散一次前向并行吐出整块 K 个候选词，但词间缺乏自回归依赖导致尾部接受率陡降；DSpark 在块并行主干上叠轻量马尔可夫头恢复局部连贯性，并用置信头驱动动态验证预算砍掉低收益尾部批改。 `19`
- [动态分块流水线：按预计耗时切 prefill 块](concepts/dynamic-chunked-pp.md) — 开启流水线并行（PP）时，动态分块流水线（CPP）按「已算前缀长度与本块预计耗时」动态反推 prefill 分块大小，压平各块耗时差并减少后段空等气泡；以 Qwen3-8B / Qwen3-30B-A3B 全因果模型讲清二次曲线反解、开机试跑、在线校准及 v0.32.0rc 弃用至 v0.34.0/main 移除边界。 `13`
- [DyntraLB：D 端各 DP 组按 KV 块数换人，少等最重的组](concepts/dyntra-lb.md) — DyntraLB 是 vllm-ascend 为 PD 分离解码节点提供的 DP 组间动态负载均衡：各组每步按请求 token 数估计 KV 块数并经 All-Gather 互报，在本地通过暂停或接纳调整参与者，减少跨组专家通信前的注意力等待。请求不跨组迁移、暂停不归还 KV 块。 `12`
- [EPD 分离（多模态编码器 / Prefill / Decode 三池解耦）：ECConnector 缓存交接与独立扩缩](concepts/epd-disaggregation.md) — 把看图、读提示词和逐词回答分给三组机器。图片变多时，就能单独增加负责看图的机器，代价是要把图片编码结果传给下一组。 `18`
- [EPLB：按实测热度调整专家放在哪张卡](concepts/eplb.md) — EPLB 在推理运行期统计每个专家接到的 token–expert 配对数，按峰均比重排专家卡位并在支持硬件（Atlas A3 / 昇腾 950，Atlas A2 须保持冗余数为 0）上增设副本，再逐层异步搬运权重并原子换表，v0.34.0+ 进一步支持静态快照零迁移落位。 `14`
- [Expert parallel：16 张卡怎样分专家、发 token、收结果](concepts/expert-parallel.md) — 专家并行把一层的专家分放到多张卡上。每张卡少存了一部分权重，但词元选中的专家可能在别处，需要跨卡传送数据。 `04`
- [细粒度 TP：为特定模块选择分片组](concepts/fine-grained-tp.md) — 细粒度 TP 让词表嵌入、lm_head、attention 输出投影与稠密 MLP 沿数据并行（DP）方向把服务不同请求的卡临时编组、合存一份权重，代价是进出该层需收集输入与送回结果；以 Qwen3-30B-A3B 解码节点与官方实测对照收益与六道前提边界。 `13`
- [我们的部署：两台机器 16 张卡上的 GLM-5.3-Flash](concepts/glm-5-3-flash-two-node.md) — 官方双机配置下 16 张卡各放了什么、启动时按什么顺序做完哪几件事、关键参数分别管住主线的哪一步，以及这套部署给后面各章留下的后果。 `09`
- [graph mode：录一次执行次序，之后整串回放](concepts/graph-mode-layer.md) — 从主机 CPU 逐算子提交任务讲起，说明图模式（graph mode）录下的是执行次序与地址而非计算结果；以 v0.30.0 标准 Qwen3-8B 分段/整图预设与自动 35 档捕获宽度走通编译改写、图捕获、运行期回放判据、持久缓冲刷新与 Xlite 旁路。 `16`
- [KV cache CPU offload：缓存在主机内存多存一份，用到时搬回显存](concepts/kv-cache-cpu-offload.md) — 在宿主机内存里为已算好的 KV cache 多存一份冷前缀副本，显存页被淘汰后异步搬回以省掉重算。本页基于 v0.30.0 讲清搬回与重算的带宽盈亏核算、页与段切分、三流异步同步及私有锁页与共享 mmap 两种主机布局。 `11`
- [Layerwise KV offload：KV cache 一层一层搬，边算边搬](concepts/kv-cache-layerwise-offload.md) — 外部缓存命中了整段提示词，计算卡仍要等数据搬回来。逐层卸载让下一层提前取数据。传输若能赶在本层算完前结束，下一层就可以直接开算。 `11 18`
- [KV cache 量化：以 INT8 C8 为例，历史怎样存窄再读回](concepts/kv-cache-quantization.md) — KV cache 量化把每层历史 k、v（或潜向量）压缩成更窄的数值格式，以省下缓存显存与解码读取带宽。本页基于 v0.30.0 以 INT8 C8 为例演练写入量化与读取缩放，区分元素载荷、按页分配与整卡容量，并系统对照昇腾四条缓存量化路径、PD 分离传输守卫与可复用启动配方。 `04`
- [Sparse KV offload：历史放主机，每步只搬这次要读的几行](concepts/kv-cache-sparse-offload.md) — 把稀疏注意力的完整主 KV 历史常驻宿主机 DRAM，设备 HBM 只保留全量索引缓存（indexer cache）和一小块定额热缓冲；每步选出 top-k 位置后仅把热缓冲缺失行搬回设备。本页基于 v0.30.0 讲清命中换出机制、融合 LIM + Copy-SFA 路径、三路木桶容量规划与 Atlas A3 硬约束。 `11`
- [KV Pool：把算过的开头存进外部池，别的实例也能取回](concepts/kv-pool.md) — KV Pool（外部 KV 池）经 KV connector 把算完的整段前缀 KV 存入宿主机内存、SSD 或跨节点共享池；请求先查本地 prefix caching 命中，外部池只补多出的整段。讲清昇腾内置 AscendStore 的查询取整、显存登记直传、键名碰撞防坑、上游 MooncakeStoreConnector 资源归属及混合模型段长边界。 `11`
- [KVPP：KV cache 按层分给各卡常驻，算到时整层广播](concepts/kvpp.md) — TP 组里 MLA 的 KV cache 每张卡各存一份一样的；KVPP 把各层分给不同的卡长期保存，每卡另留 2 个暂存区，算到某层时由常驻卡提前一层整层广播。对照 GQA（如 Qwen3-8B）为何无需 KVPP，讲清分法、容量账、广播与等待，以及 v0.30.0 非混合 MLA 支持边界。 `13`
- [大规模 EP：请求路由、专家域与跨机通信](concepts/large-scale-ep.md) — 大规模 EP（wide-EP）把 MoE 模型的路由专家摊到多台服务器上；本页讲清跨机专家摊薄与 (M-1)/M 跨机代价、外置 DP 负载均衡与 P/D 独立专家域、8 台 A3 官方示例、Qwen3-30B-A3B 与 A2 MC2 规模门槛及分层通信与跳过 DP 同步边界。 `14`
- [LMCache：接在引擎外面的一层 KV 缓存](concepts/lmcache.md) — LMCache 是经 vLLM KV connector 接口挂接在推理引擎外侧的多级 KV 缓存系统：把算好的前缀按固定长度 chunk 写入主机内存、本地磁盘或远端共享存储，缓解显存淘汰与跨实例未命中。讲清引擎与外部包的交接边界、chunk 整块命中账、与 AscendStore KV Pool 的分工及 SupportsHMA 混合模型约束。 `11`
- [LoRA：低秩更新与多适配器推理](concepts/lora.md) — 多个业务可以共用一份模型权重。每个业务只在选中的线性层各加一对小矩阵，切换业务时换用对应的矩阵即可。 `08`
- [Mooncake 连接器：先对好块号，再按层搬历史状态](concepts/mooncake-connector.md) — 从 P/D 两套独立块池无法共享块号出发，讲清昇腾 Mooncake 连接器如何由调度侧管账押块、由 worker 侧按 base + block × stride 换算显存地址并驱动 TransferEngine 直传 KV 状态；对照 V1 整批拉、Layerwise 逐层推、V2 三线完成泳道、D2RH 两跳及 Ascend 910B3 真机实测边界。 `18`
- [多模态视觉编码与特征缓存：ViT 分块图捕获与 EncoderCacheManager](concepts/multimodal-encoder-cache.md) — 深入多模态请求的视觉词元膨胀开销、EncoderCacheManager 在多轮变前缀对话与抢占驱逐重算中如何独立于文本 Prefix Caching 复用视觉编码特征（含 MRV2 下 Score 两级缓存接线边界）、ViT 预算打包与昇腾 EncoderAclGraphManager 图捕获回放，以及 msmodelslim / msprobe 在多模态新模型上线中的分工。 `01 11 16`
- [Netloader Guide：新实例怎样从已有 NPU 接过权重](concepts/netloader-guide.md) — 当流量洪峰触发弹性扩容、几十个新 NPU 实例同时去共享存储拉取 60–600 GiB 权重时，存储带宽会被瞬间打满。本页讲清 NetLoader 如何让新实例直接从热实例的 NPU 显存点对点接过同分片权重、握手与 10 字节传输示例、量化布局三条缓存路径、主模型与草稿通道边界，以及与 RFork 的分工选型。 `08`
- [NPUPlatform：配置校验与设备实现选择](concepts/npu-platform.md) — NPUPlatform 是昇腾插件提供给 vLLM 的平台实现。它在启动时检查参数、补齐默认值，并根据硬件能力选择执行器、注意力后端和编译器。 `07`
- [NPUWorker 启动：一张卡按什么顺序准备好接请求](concepts/npu-worker-lifecycle.md) — 拆解每张昇腾 NPU 上 NPUWorker 的六步冷启动流水线、两道跨卡栅栏、模型四要素解析、ND→FRACTAL_NZ 重排与 7 类预热、Sleep 唤醒守卫，并对照 910B3 真机耗时与录图 OOM 实测。 `07`
- [编译图融合：把相邻两步合成一个算子，再分档复用执行](concepts/npugraph-ex.md) — 拆解昇腾编译期 FX 图融合与三级加速（npugraph_ex → static kernel → super kernel）：结合 910B3 量化链实测讲清显存往返因果、本地三类融合门槛、图模式与硬件/FA3/PCP 门控、v0.34.0 分段保留演进、缓存与视觉编码器编译边界。 `16`
- [算子与 kernel：从数学语义到设备实现](concepts/ops-and-kernels.md) — 模型里的一次运算如何经 CustomOp 方法分派、PluggableLayer 整层替换、量化方法或注意力后端落到 torch_npu 与自编译扩展，再经 CANN 下发成设备核函数。以 v0.30.0 标准 Qwen3 走通四层调用、三道关卡、vLLM IR 优先级与常见算子族选路。 `16`
- [PD 分离：prefill 与 decode 分给两组实例时怎样交接历史](concepts/pd-disaggregation.md) — PD 分离让一组机器处理提示词（Prefill）、另一组机器负责逐词续写（Decode），经连接器跨实例交接历史状态。本页通过二维交互块号映射与昇腾 910B3 真机反例，讲清交接点、租约释放与何时反而得不偿失。 `18`
- [流水线并行（PP）：层分段、状态交接与气泡](concepts/pipeline-parallel.md) — 拆解昇腾流水线并行（PP）的层分段、余层分配、段间 TP 切片交接与多微批填气泡机制，讲清非末段 PPMissingLayer 削峰放大批预算及 RoCE MoE PP×DP、Mooncake PP_D=1 与 PP+PCP 等边界。 `04`
- [插件发现与模型注册：装上昇腾包后 vLLM 怎样自动接上硬件](concepts/platform-plugin-registration.md) — 装上 vllm-ascend 后无需改写 vLLM 启动代码，vLLM 会在每个新进程启动时按约定的组名扫描安装元数据里的扩展清单，依次完成过滤、导入与执行，从而选定昇腾硬件平台并登记定制模型、缓存搬运、权重加载与性能采集能力。 `07`
- [Prefix caching：相同的开头只算一次，靠什么认](concepts/prefix-caching.md) — 通过链式块指纹在单实例本地 HBM 复用相同开头已算好的 KV 块以省去重复 Prefill：讲清昇腾 128 块长对齐与静默重置、末词重算上限、引用计数与空闲队列 LRU 淘汰、与分块预填充及外部缓存池协同，以及混合注意力多组对齐边界。 `11`
- [W8A8 与 Ascend 量化：怎样压到 8 位、按层与硬件怎么选路](concepts/quantization.md) — W8A8 把矩阵乘的权重和激活压到 8 位。实际显存和速度还取决于哪些层参与量化、芯片支持哪些算子，以及运行时是否要还原成浮点数。 `04`
- [Recompute CPU Offload：D 节点被抢占的请求，KV 先存主机、排回来再搬回](concepts/recompute-cpu-offload.md) — Recompute CPU Offload（v0.30.0 起连接器名为 PreemptOffloadConnector）与 RecomputeScheduler 配合工作在 PD 分离 D 节点：续块失败抢占请求前，把该请求全部 KV 块同步拷往宿主机锁页 DRAM 暂存，排回来时同步搬回显存免重算恢复；主机装不下时按普通路径退回 P 重算（细粒度 TP>1 例外中止）。 `11 12`
- [RecomputeScheduler：解码端显存不足时，请求会怎样继续](concepts/recompute-scheduler.md) — 正在续写的请求有时必须让出显存。能暂存历史，就可以稍后接着算。存不下来时，能否退回预填充端重算还取决于并行配置。 `12`
- [RFork：权重远端复用机制与排错总览](concepts/rfork.md) — 弹性扩容新起 NPU 实例时，与其让每张卡再花几分钟从共享硬盘重读几百 GiB 权重，不如经高速网络直接从邻居实例的高带宽显存里按地址把现成字节抄过来（RFork）。本页用大白话讲清源实例（Seed）、防误删租约窗口（Lease）、五门校验与四种「成功」假象，是社区上游 main（9228f19e）RFork 专题入口。
- [RFork 配置：四类端口、各项超时与可复制的启动示例](concepts/rfork-config.md) — 线上扩容新起实例想从邻居显存里直读权重，启动命令里到底要多写什么、漏写或写错又会酿成什么事故？本页讲清社区上游 main（9228f19e）的十三项配置、四类独立端口与双槽分号公式、四条互不替代的时钟边界，以及可复制的启动与实测验收方法。
- [RFork 身份匹配：同模型、同布局，还要同一份分片](concepts/rfork-identity.md) — 跨卡直接把邻居显存里的裸字节抄过来，一旦借错切分、精度、排布或专家分片，轻则显存越界报错、重则静默吐出满屏乱码。本页用白话讲清社区上游 main（9228f19e）的 64 位身份配对键（seed_key）怎样由配置指纹、张量结构摘要与本卡分片角色三层合成，以及五种「没借到」的精确分诊顺序。
- [RFork 张量布局：先对齐算子要的形状，再决定搬什么](concepts/rfork-layout.md) — 跨卡按裸地址抄权重前，必须先弄清源卡高带宽显存里的权重此刻长什么样：开启量化或昇腾分形排布（FRACTAL_NZ）时，源卡早已完成转置、重排并派生新张量，新实例必须先对空骨架跑完后处理并等流同步再直读；否则先直读再补做适用后处理。本页用白话讲清两条布局路线、共享采集内核 weight_state.py 的两阶段广度优先扫描与三项运行期工作区排除规则。
- [RFork 生命周期：传完权重、交出模型、挂牌当源、接请求各是一步](concepts/rfork-lifecycle.md) — 跨卡直读时源实例绝不能半路释放高带宽显存，因此需要防误删租约窗口（Lease）护航。权重抄完后，新实例「传完权重、交出模型、挂牌当源、正式接请求」是四个错开的时刻。本页用白话讲清会话八状态、双线解耦与延期挂牌（DEFERRED）、先快后慢还租约、五个时钟与排空防死锁，以及失败回退和关停清理红线。
- [RFork 版本维护：四版本演进脉络、历史补丁归档与升级隔离](concepts/rfork-maintenance.md) — RFork 已完成从早期外部补丁链到社区上游 vllm-ascend main（9228f19e）的完整演进。本页用白话讲清 rfork/ 模块如何从 v0.30.0 一路演化到 v0.32.0rc、v0.34.0 与 main，早期七份补丁为何曾经分叉并退役归档，为什么升级代码不会自动改变 seed_key、必须靠更换部署策略名隔开新旧源池，以及本地静态门禁与真机现场验收的硬边界。
- [RFork 启动：准备模型以后才借源，失败后先清理再重建](concepts/rfork-startup.md) — 新实例用 RFork 启动时，每张卡的 Worker 不会一上来就向协调器抢租约，而是先把空模型搭好、该转的布局转完并向传输引擎预登记显存，最后才去借源实例与防误删租约；借不到或读失败时，必须先把旧登记和五项进程全局状态彻底拆干净，才允许回退从磁盘重新加载，防止两份权重同时撑爆高带宽显存。
- [RFork 传输：登记空位、核对清单、分批读字节](concepts/rfork-transfer.md) — 新实例先向传输引擎登记本地显存空位，再向协调器申请借用源实例。拿到租约后，还要核对两端张量清单，才能按批读取权重。
- [RFork 排错：从第一条异常还原版本、阶段与资源状态](concepts/rfork-troubleshooting.md) — 线上看到 RFork 告警或「传输失败、回退默认加载」时，最后一行汇总几乎永远不是根因。本页用白话拆解六类截然不同的失败与假成功出口——配置硬中止、借前登记失败、借源扑空、借后三步共用传输失败、回退双门拦停与还租约受阻——手把手教你按卡号、角色与时间倒查首错并快速定界。
- [序列并行（SP）：让局部激活按 token 分片](concepts/sequence-parallel.md) — Megatron SP 配合张量并行（TP），把归一化和残差区域从各卡重复计算改为按 token 分片；沿同一组数看清部分和归约、本卡逐行计算与收集衔接，并讲清与 CP、Ulysses 的区别及 v0.30.0 FlashComm1 接线约束。 `15`
- [短请求优先：等待顺序与长请求公平性](concepts/short-request-first.md) — vllm-ascend 面向在线服务的等待队列策略：未开算的新请求按提示词长度分进短、长两道，每步用剩余预算优先接纳短请求，被抢占或已算过一部分的请求走最高优先级恢复车道，并支持用 long_max_wait_ms 提升等待达标的长请求队头优先级；只替换 waiting 队列，不改调度预算与分块规则。 `12`
- [Sleep Mode：暂停推理时怎样把显存让给训练](concepts/sleep-mode.md) — Sleep Mode 在不杀推理进程的前提下通过虚实内存解绑归还物理显存：一级浅睡把权重暂存主机锁页内存以便秒级唤醒，二级深睡同时清空权重与键值缓存以便强化学习原地重载新权重，并拆解分配器互斥、分形排布守卫与 Ascend 910B3 实测明细。 `08`
- [Speculative decoding：先猜几个 token，再让主模型一次验完](concepts/speculative-decoding.md) — Speculative decoding（投机解码）先用低成本草稿猜出后面 K 个候选 token，再由主模型一次前向并行验证 1 + K 个位置：猜对的留下、首个分歧处改写主模型答案、其余作废。讲清贪心与拒绝采样保分布证明、三类草稿路线、被拒 KV 与递推状态收场、吞吐盈亏边界及昇腾执行链约束与开箱配置。 `17`
- [结构化输出：文法怎样在采样前屏蔽不合法的 token](concepts/structured-output.md) — 结构化输出在打分和采样之间加一道关卡：文法状态机在 CPU 上算出下一步允许的 token 位图（bitmask），将非法候选的 logits 置为 −∞ 再采样。本页以 v0.30.0 主基线与 Qwen3-8B 为例，讲清五步流水线、昇腾 V1 CPU 往返与 V2 NPU 原地 Triton 快路径、思考阶段与异步调度边界，以及六类约束配置入口。 `17`
- [SWA bounded replay：历史窗口丢了，为什么只重算一小段](concepts/swa-bounded-replay.md) — SWA bounded replay（滑动窗口注意力有界回放）在近期滑窗状态缺失时，只重算已命中前缀末尾一段固定长度的 token，用常数级有界开销恢复可继续生成的近似窗口状态；本页用窗口为 3 的教学算例推演误差为何跨层传播，并理清 128/134/140 三口径与 off/mask/compact 两层验收法。 `02`
- [Tensor Parallel：一台机器的 8 张卡怎样合算一层](concepts/tensor-parallel.md) — 张量并行让多张卡共同计算同一层。沿哪个方向切权重，决定了各卡算出的结果能直接拼接，还是要逐项相加。 `04`
- [UCM：前缀缓存怎样从显存搬到本机内存和共享存储](concepts/ucm.md) — 统一缓存管理器（UCM）让处理过的提示词前缀有机会跨实例、跨重启复用。缓存放得越远，能容纳的历史通常越多，取回它也需要时间。 `11`
- [vLLM-Ascend for RL：生成样本后，怎样安全换上新权重](concepts/vllm-ascend-for-rl.md) — 在线强化学习（verl / MindSpeed-RL / OpenRLHF）每隔几分钟就要在昇腾 NPU 上交替执行样本生成与梯度更新。本页讲清为什么不能靠重启服务换权重，拆解休眠让显存、权重重分片同步（npu_ipc / hccl）、统一 rl_config 护栏、训练信号返回，以及训推概率漂移的根因与排障入口。 `08`

## 参数（param）
- [absolute_balance_threshold](params/absolute-balance-threshold-71578a0c428d.md) — STAIR 判断某层是否重新规划的绝对滞回门槛：当前均衡度（平均峰均比的倒数）跌至本值（默认 0.90，约合峰均比 1.11，合法范围 (0, 1]）及以下即放行该层进入规划，与相对门槛为「或」关系。仅在 Model Runner V2 动态 STAIR 模式下生效。
- [combine_quant_mode](params/combine-quant-mode-2a3f7cd47997.md) — MoE MC2 combine 阶段通信量化覆盖开关：仅认整数 0/2/3/4，默认 0 表示让位给模型显式 comm_quant_mode，模型未提供时仅 W8A8MXFP 自动选 4；仅非融合 MC2CommImpl 的回传阶段消费，受硬件与驱动条件约束。 `14 17`
- [cross_node_transfer_limit](params/cross-node-transfer-limit-06ee92260b7a.md) — STAIR 单层一轮规划里每个节点跨节点发出与接收专家搬运的各自上限：-1 不限，0 禁止跨节点，正整数按节点双向封顶。声明默认 -1；未显式指定通信器而自动回退 torch_gloo 时，仅将未显式配置的限额收紧为 1。
- [enable_cpu_binding](params/enable-cpu-binding-f0fbd89fe35b.md) — 控制 NPU Worker 启动时是否执行基于硬件拓扑亲和或全局切片的 NUMA CPU 绑核（默认 True）；自动屏蔽上游 --numa-bind，并在开启 Engram 主机内存卸载时跳过跨节点内存页迁移。
- [enable_force_eplb](params/enable-force-eplb-b7ec3661121f.md) — 压测与性能上限分析专用开关：开启后丢弃 MoE 路由器算出的真实 topk_ids，改为按 ep_size / ep_rank 确定的轮转专家编号，保留原 topk_weights（模型精度完全失效，严禁用于生产或精度评测）。默认 false，四版本窗口均支持，v0.34.0 起移除旧 dynamic_eplb 互斥并新增 expert offload 互斥检查。 `14`
- [enable_fused_mc2](params/enable-fused-mc2-782bf6f2bf48.md) — 控制 MoE 层是否把 Dispatch 分发、路由专家 FFN 与 Combine 归约融合成单个通算融合大算子 FUSED_MC2（dispatch_ffn_combine 或 CANN MegaMoe）；取代旧环境变量 VLLM_ASCEND_ENABLE_FUSED_MC2，v0.30.0/v0.32.0rc 支持 0/1/2，v0.34.0/main 新增 3 档融合共享专家。
- [enable_mlapo](params/enable-mlapo-e6204d2b22cd.md) — 控制 DeepSeek MLA / SFA 注意力前序计算是否启用融合大算子 MLAPO（aclnnMlaProlog）；取代旧环境变量 VLLM_ASCEND_ENABLE_MLAPO，默认 True，在 Atlas A2/A3 上受 PD 分离纯 Decode 角色与量化权重格式门控。
- [enable_npugraph_ex](params/enable-npugraph-ex-ffc890dd7afe.md) — 控制图编译后端是否启用 NPUGraphEx（npugraph_ex）对 PyTorch FX 计算图做图级优化并与 ACLGraph 协同；默认 True，在 PIECEWISE / FULL_AND_PIECEWISE / NONE 图模式及不支持硬件上会被静默覆盖为 False。
- [enable_pcp_embedding_lmhead_weight_sharding](params/enable-pcp-embedding-lmhead-weight-sharding-91c5a17a08c9.md) — PCP>1 且模块匹配 embed_tokens/head 且未禁用 TP 时，按 TP×PCP 网格切分词表权重；默认 true，与同模块细粒度 TP 互斥，v0.32.0rc 起另与 enable_batch_sharded_sampling 互斥。
- [enable_pcp_o_proj_weight_sharding](params/enable-pcp-o-proj-weight-sharding-8528cf5af9c6.md) — PCP>1 时在加载期按 PCP 组切分输出投影权重，每卡常驻 1/pcp_size；prefill 临时 all-gather，decode 用本地片加 PCP all-reduce。默认 true，覆盖 SFA-PCP 与 DSA-PCP。 `15`
- [enable_static_kernel](params/enable-static-kernel-0a7b93dc8b97.md) — 控制是否在 ACLGraph 捕获编译期为固定解码批大小预编译 Static Kernel 静态算子二进制（默认 False）；依赖 enable_npugraph_ex=True，在 PIECEWISE / FULL_AND_PIECEWISE / NONE 图模式下会被静默清零，且省略 enable_super_kernel 时会自动联动开启超核。
- [enable_super_kernel](params/enable-super-kernel-ce990e186bfa.md) — ascend_compilation_config 中的第三级图编译优化开关（Super Kernel）：在编译与 ACL Graph 捕获期把符合条件的相邻静态子算子合并为单个超级核，省略时自动跟随 enable_static_kernel，仅在支持 NPUGRAPH_EX 的硬件配整图模式时生效。 `16`
- [expert_offload_config](params/expert-offload-config-5bf72137ecdd.md) — v0.34.0 起新增的单卡 MoE 专家权重卸载配置（ExpertOffloadConfig），折入 enabled、num_device_experts、protected_positions 与 suffix_experts 四个子键，支持 Ascend 950（A5）单卡无损精确专家卸载与可选的有损 DSpark 专家池路由。
- [expert_placement_path](params/expert-placement-path-0a04e2307bf9.md) — v0.34.0 起在 additional_config.eplb_config 下新增的专家摆放快照路径（str | None，默认 None，须以 .json 结尾）；在 mode="dynamic" 下自动原子导出全局峰均比最低的最优摆放，在 mode="static" 下作为必填输入快照驱动静态落位。
- [finegrained_tp_config](params/finegrained-tp-config-05b83fcdcf7d.md) — 面向 MoE 模型 PD 解码节点的细粒度按模块张量并行配置（FinegrainedTPConfig），在全局 TP=1 时沿数据并行（DP）轴独立切分注意力投影、稠密 MLP、词表头与共享专家权重；v0.30.0 含 4 个基础子键（默认 0），v0.32.0rc 将默认规范为 1，v0.34.0 起扩展至 7 个子键。
- [fp8_mode](params/fp8-mode-cc9d1189e501.md) — v0.34.0 起新增的原生分块 FP8 检查点执行模式开关（Literal["mxfp8", "native"]，默认 "mxfp8"）；仅在 Ascend 950 上对 quant_method="fp8" 生效，决定加载时重排为 MXFP8 还是保留原始 128×128 分块 FP8 缩放直接做矩阵乘。
- [fuse_norm_quant](params/fuse-norm-quant-65db0ee6a4f3.md) — 控制 PyTorch FX 图融合 Pass 是否将 AddRMSNorm 与紧随其后的激活量化（动态 INT8 / 静态 INT8 / MXFP）合并为单颗算子（默认 True）；消除独立动态量化的额外向量核启动与全局内存往返，v0.32.0rc+ 进一步锁定 INT8 目标类型并补齐无偏置 RMSNorm 分支。
- [gdn_internal_prefill_checkpoints](params/gdn-internal-prefill-checkpoints-50f5ac80d583.md) — v0.34.0 起新增的门控增量网络（GDN）Prefill 内部检查点开关（默认 false）：通过层能力校验的 GDN 层在非投机 Prefill 分支统一改走检查点版 Triton 递推算子；当本步 metadata.checkpoint 非空时，再按 64 token 对齐额外导出中间递推状态与短卷积窗口供前缀缓存复用。
- [kv_pool_range_debug](params/kv-pool-range-debug-83e8b165addd.md) — v0.32.0rc 起替代旧环境变量 VLLM_ASCEND_KVPOOL_RANGE_DEBUG 的 KV Pool 审计日志开关（默认 false）：设为 true 后对 Mooncake 后端整键读写及分层 KV 传输的逐层区间与提交动作输出 [KVPOOL_RANGE_DEBUG] JSON 日志。
- [kvpp_config](params/kvpp-config-0445bd352140.md) — AscendConfig 上的只读 KVPP 派生子配置，仅含 size 字段，由 enable_kvpp 与 TP×PCP 自动算出而非用户输入；直接写进 additional_config 会被静默剔除，v0.30.0 至 main 四版均支持。 `11`
- [load_risk_quantile](params/load-risk-quantile-d89a080ba048.md) — STAIR 评估专家与卡负载风险时所用的单侧标准正态分位数：把负载记为均值 + z × 标准差（卡级风险计入同卡专家协方差），默认 0.75（z ≈ 0.674），合法范围 (0.5, 1)。只影响候选生成（副本数与摆放），不影响滞回门槛和最终优胜筛选。
- [load_window_bins](params/load-window-bins-cc21068b082d.md) — STAIR 在分析上游 EPLB 负载窗口前按时间顺序压缩的最多分段数：默认 64，合法范围 2–256。每段保留段均负载与步数权重，后续均衡度、p95 峰均比、方差与协方差均基于压缩后的分段计算；v0.34.0 起支持按 1D slot_indices 索引直接分箱。
- [megamoe_shared_expert_fusion](params/megamoe-shared-expert-fusion-5a99901d47e6.md) — v0.34.0 与 main 新增的 AscendConfig 内部派生布尔标志（默认 False，不可直接配置）：由用户设置 enable_fused_mc2=3 自动推导置真，指示 Atlas A5 的 CANN MegaMoE 融合算子将共享专家一并并入算子内部执行，而非单独跑共享专家前向。
- [mode](params/mode-11ac6282423a.md) — v0.34.0 起在 additional_config.eplb_config 下新增的 EPLB 运行模式开关（Literal["dynamic", "static"]，默认 "dynamic"）；设为 "static" 时在加载权重阶段直接按离线快照摆放专家槽位，跳过运行期动态负载采集与在线专家迁移。
- [multistream_engram_overlap](params/multistream-engram-overlap-29113aa3f8fc.md) — 控制 Engram 模型是否在辅助流异步重叠哈希、查表与跨卡交换：Atlas A5 默认 true，A2 / A3 / 310P 默认 false；单步图模式为 NONE 或 FULL（含 FULL_DECODE_ONLY）时生效，PIECEWISE 分段步回退串行。
- [multistream_overlap_shared_expert](params/multistream-overlap-shared-expert-8d7558953faf.md) — 控制混合 MoE 模型是否把共享专家拆到独立辅助 NPU 流，与路由专家的跨卡通信并行掩盖延迟（默认 False）；与 enable_fused_mc2=1/2/3 互斥会被自动覆盖关闭，与 mix_placement 互斥则直接启动报错。
- [npu_op_timeout_seconds](params/npu-op-timeout-seconds-b0b26172f243.md) — main 分支起新增的 NPU 算子与集合通信超时秒数（int，默认 60，下限 1）；仅在开启 --enable-fault-tolerance 容错模式时生效，联动下发 torch.npu.set_op_timeout_ms(T×1000) 并覆盖 HCCL_EXEC_TIMEOUT=T 与 HCCL_EVENT_TIMEOUT=T+1。
- [placement_search_backtrack_limit](params/placement-search-backtrack-limit-82b03cef98b0.md) — STAIR 用带约束 LPT 为单个候选摆放专家副本时允许接受替代可行分支的回溯预算上限：默认 32，合法范围 0–64，每个候选单独计数；设为 0 只禁止接受替代可行选择，仍会执行首个可行选择及跳过来源不可行的试放。
- [动态切块配置（profiling_chunk_config）[v0.34+ 已移除]](params/profiling-chunk-config.md) — [v0.34+ 已移除] 动态切块配置（CPP）：启动期实测 prefill 延迟曲线，运行时按前缀长度反解每步 token 切块大小以缓解 PP 流水等待。v0.30.0 / v0.32.0rc 默认关闭、要求 PP>1 且互斥均衡调度，v0.34.0 与 main 已随 PR #21310 整体移除。 `12 13`
- [quantized_all_reduce_config](params/quantized-all-reduce-config-3cc69e492011.md) — v0.34.0 起新增的低精度规约配置（QuantizedAllReduceConfig），折入 enable、min_numel 与 quant_dtype 三个子键，支持 Atlas A2 默认对称 int8 规约与 Atlas A5 默认 MXFP8 AllToAll/AllGather 规约。
- [rank_transfer_limit](params/rank-transfer-limit-99529b37d91d.md) — STAIR 单层一轮规划里每张卡换入专家与充当搬运来源的次数上限（两方向分别计数），同时截断一轮副本数调整步数。声明默认 -1（不限），合法值为 -1 或正整数；未显式指定通信器而自动回退 torch_gloo 时，未显式填写的限额会自动收紧为 1。
- [relative_balance_threshold](params/relative-balance-threshold-bcbc40e7dc87.md) — STAIR 判断某层是否重新规划的相对滞回门槛：当前平衡度 ÷ 上次提交摆法时预测的平衡度 ≤ 本值（默认 0.95，合法范围 (0, 1]）即放行该层，与绝对门槛为「或」关系；从未提交过或锚点为空/NaN 的非零负载层直接放行。仅在 Model Runner V2 动态 STAIR 模式下生效。
- [replica_search_beam_size](params/replica-search-beam-size-6556d1650a62.md) — STAIR 副本数搜索的束宽：每段展开后保留的最多候选状态数、最终生成的目标副本数上限，以及真正进入带约束 LPT 摆放的候选上限；默认 64，合法范围 1–128。注意设为 1 时唯一位置会被强制保留的「份数不变」占满，等于关闭副本数调整。
- [replica_search_num_stages](params/replica-search-num-stages-e4b10925ff97.md) — STAIR 分阶段副本数搜索把按风险降序排列的专家切成的阶段组数：前面各组逐段探索额外副本预算，最后一组贪心补齐；默认 4，合法范围 1–8，实际组数取配置值与专家数的较小者，设为 1 时目标退化为纯贪心。
- [replica_search_radius](params/replica-search-radius-cd3118b5aae5.md) — STAIR 分阶段副本数搜索中每段的预算试探半径：以贪心分配给该组的额外副本位个数为中心，向少与多两侧各试至多本值个取值并按可行区间裁剪；默认 8，合法范围 0–32，设为 0 只试贪心中心预算（不关闭 EPLB）。
- [runtime_config](params/runtime-config-abb228bbf148.md) — v0.32.0rc 起新增的 Runtime Guard 在线控制面启动覆盖字典（additional_config.runtime_config），在进程启动时叠加到默认配置并覆写 runtime_config.json，统一管理异常检测器、水位线 dump、动态日志级别、指标粒度与事故报告；配套路径键 runtime_config_path 一并折入本页。
- [runtime_config_hot_reload](params/runtime-config-hot-reload-9c9ab794933a.md) — v0.32.0rc 起新增的 Runtime Guard 仅启动期热重载开关（默认 false）：设为 true（或 1）后以固定 3.0 秒周期监听 runtime_config.json 变更，并在末级 PP 的 TP 组内通过步进总线同步，无需重启即可动态切换日志、指标、检测器与手动 dump。
- [sfa_dcp_force_tmajor_restore](params/sfa-dcp-force-tmajor-restore-6d9c266d3ece.md) — SFA-DCP 解码路径上 query gather 后的布局对照与回退开关：默认 false 保留跨步视图（strided view），设 true 在恢复视图尚不连续时强制调用 .contiguous() 还原 t-major 连续存储；含 prefill 批次或开启 DSA-CP 时不生效。 `15`
- [shared_engram](params/shared-engram-31bf0d820403.md) — v0.34.0 起新增的跨实例共享主机 Engram 词表池配置（SharedEngramConfig），支持 Atlas A3（MemFabric BM 共享主机内存）与 Atlas A2 / A5（HIXL RDMA / UB 按需拉取选中行）两类后端，折入 backend、endpoint、capacity 等六个子键。
- [size](params/size-40a1c2ca47b8.md) — KVPPConfig 唯一字段：KVPP 将单个 PP stage 上的层缓存划分给多少张卡（int，默认 1 表示关闭）；开启 enable_kvpp 后按 TP × PCP 自动派生且对象只读冻结，用户不能直接手写，层归属按 pcp_rank × TP + tp_rank 切分。 `11`
- [stair_config](params/stair-config-cca9e594a052.md) — additional_config.eplb_config 下给 Model Runner V2 动态 EPLB 算法 STAIR（StairEplbPolicy）调参的嵌套字典，十个数值键分管负载窗口压缩、双门滞回重排、风险分位数、副本数搜索、搬运限流与有界回溯。默认参数适用于常规负载，未显式指定通信器而回退 torch_gloo 时会自动收紧未填写的搬运上限。
- [store_port_base](params/store-port-base-3f61bb2f7c15.md) — v0.34.0 起在 additional_config.sparse_kv_offload_config 下新增的 MemFabric 共享稀疏卸载存储基准 TCP 端口（int，默认 8500，范围 1–65535）；第 i 个数据并行组绑定 tcp://127.0.0.1:(store_port_base + i)，用于避免同主机网络命名空间下多实例端口争用。
- [use_fused_overlap](params/use-fused-overlap-75a180fff6ab.md) — Sparse KV Offload 的融合重叠 decode 开关，位于 additional_config.sparse_kv_offload_config，默认 false；开启后把未命中 KV 的主机到设备搬运与 SFA 注意力计算放进同一流水线，并自动切离默认的 Copy-SFA 路径。 `11`
- [use_layerwise](params/use-layerwise-b475778cd352.md) — AscendStoreConnector 的逐层 KV 存取开关，位于 --kv-transfer-config 的 kv_connector_extra_config，默认 false；开启后按层搬运 KV，并在含整图配置下改用 PIECEWISE。 `11`
- [weight_nz_mode](params/weight-nz-mode-b9cf06865b95.md) — 控制线性层与 MoE 权重是否转换为昇腾专用 FRACTAL_NZ 分形排布（0 禁用、1 仅量化权重、2 含浮点权重）；默认 1 在 Sleep Mode 唤醒或 RL 权重热更新时会触发报错，须显式设为 0。

## 来源（source）
- [问答记录：Block Table 里的块什么时候分配、什么时候回收](sources/answer-fbdf834736fd6584fd523555c449c21fa1c755b9e992cf949c98cd86e147a1ad.md) — 一次问答的归档：块表里既不分配也不回收，分配与回收在上游 EngineCore 进程的 KVCacheManager / BlockPool 里，块表只事后记账。算例是当时的 Qwen3-0.6B 单卡旧例，不是 GLM 双机实测；机制说法已按钉住源码补核。 `11`
- [Ascend 910B3 真机实测与六大劣化来源基线（v0.30.0）](sources/ascend-910b3-measured-baseline.md) — 归档单卡与八卡 Ascend 910B3（昇腾软件栈 CANN 9.1.0、vllm-ascend 0.30.0 正式版 c09d3e20）实测快照、算子与通信剖析、显存对账及六类劣化证据；历史 main 快照（8d6180e2）仅作局部源码对照。 `10 15`
- [GLM-5.3-Flash：模型配置与官方双机来源基线](sources/glm-5-3-flash-baseline.md) — 固定 GLM 主线的模型配置、双机教程、控制流与执行侧提交，区分配置、源码推导、量化假设和镜像证据；最终安装产物与权重配套仍待核实，尚未实机部署。
- [GLM 稠密 MLP 固定版本源码摘录](sources/glm-mlp-version-source.md) — 归档历史快照（baa023ad 与 7d825229）中 Glm5NextMLP 的固定源码摘录，记录激活限制与序列并行边界，并与显式例外 B 的 GLM 双机基线（db701c1f / 0fc695fc）明确区分；现行 v0.30.0（c09d3e20）起尚未补核，故 verified 留空。 `10`
- [RFork 官网核读：原图、核心章节与上游演进差异](sources/rfork-official-guide.md) — 对照社区上游 main（8d6180e2）官方指南、v0.30.0（c09d3e20）与历史旧指南快照（baa023ad），说明身份、端口、租约、绕过条件与布局协议的演进差异，避免把移动的 latest 或过时模型表当成现行验收证明。

## PR（pr）
- [PR #20097 与 #22244：彻底移除 Model Runner V1 及遗留 EPLB 实现](sources/pr-20097-remove-model-runner-v1.md) — 归档 vllm-ascend 退役一代模型运行器的两笔收官提交：PR #20097 物理删除 4.46 万行 V1 运行器与开关代码，PR #22244 清空 6,007 行遗留 V1 EPLB；梳理从 v0.30.0 默认 V1、v0.32.0rc 切默认留兜底到 v0.34.0 及 main 物理删除与启动硬报错的迁移边界。 `03 08`

## 按章节

### 10 引擎架构与插件机制
- [API server 入口：一个 HTTP 请求怎样变成引擎里的请求](concepts/api-server-entry.md)
- [Ascend 910B3 真机实测与六大劣化来源基线（v0.30.0）](sources/ascend-910b3-measured-baseline.md)
- [引擎有哪几个进程：API server、EngineCore 与 Worker](concepts/engine-processes.md)
- [GLM 稠密 MLP 固定版本源码摘录](sources/glm-mlp-version-source.md)
- [EngineCore：vLLM 里一圈一圈推着请求往前走的循环](concepts/vllm-engine-core.md)
- [vLLM V1 的形状：请求、调度计划和执行结果怎样在组件之间循环](concepts/vllm-v1-shape.md)

### 11 KV cache 内存系统
- [问答记录：Block Table 里的块什么时候分配、什么时候回收](sources/answer-fbdf834736fd6584fd523555c449c21fa1c755b9e992cf949c98cd86e147a1ad.md)
- [主机内存与大页：为什么同样的缓存会有不同的访问开销](concepts/host-memory-and-hugepages.md)
- [KV cache CPU offload：缓存在主机内存多存一份，用到时搬回显存](concepts/kv-cache-cpu-offload.md)
- [Layerwise KV offload：KV cache 一层一层搬，边算边搬](concepts/kv-cache-layerwise-offload.md)
- [Sparse KV offload：历史放主机，每步只搬这次要读的几行](concepts/kv-cache-sparse-offload.md)
- [KV Pool：把算过的开头存进外部池，别的实例也能取回](concepts/kv-pool.md)
- [kvpp_config](params/kvpp-config-0445bd352140.md)
- [LMCache：接在引擎外面的一层 KV 缓存](concepts/lmcache.md)
- [多模态视觉编码与特征缓存：ViT 分块图捕获与 EncoderCacheManager](concepts/multimodal-encoder-cache.md)
- [Prefix caching：相同的开头只算一次，靠什么认](concepts/prefix-caching.md)
- [Recompute CPU Offload：D 节点被抢占的请求，KV 先存主机、排回来再搬回](concepts/recompute-cpu-offload.md)
- [size](params/size-40a1c2ca47b8.md)
- [UCM：前缀缓存怎样从显存搬到本机内存和共享存储](concepts/ucm.md)
- [use_fused_overlap](params/use-fused-overlap-75a180fff6ab.md)
- [use_layerwise](params/use-layerwise-b475778cd352.md)
- [KV 块分配：块从池里借出、共享、归还](concepts/vllm-kv-block-allocation.md)

### 12 Scheduler 与调度策略
- [Async scheduling：趁卡在算，先把下一步排好](concepts/async-scheduling.md)
- [Balance Scheduling：一组顶满，各组一起停收新请求](concepts/balance-scheduling.md)
- [Batch-Job-Aware Scheduler：先给正在生成的请求留块，再按作业接新请求](concepts/batch-job-aware-scheduler.md)
- [DyntraLB：D 端各 DP 组按 KV 块数换人，少等最重的组](concepts/dyntra-lb.md)
- [动态切块配置（profiling_chunk_config）[v0.34+ 已移除]](params/profiling-chunk-config.md)
- [Recompute CPU Offload：D 节点被抢占的请求，KV 先存主机、排回来再搬回](concepts/recompute-cpu-offload.md)
- [RecomputeScheduler：解码端显存不足时，请求会怎样继续](concepts/recompute-scheduler.md)
- [短请求优先：等待顺序与长请求公平性](concepts/short-request-first.md)
- [Scheduler：每一步给哪些请求算几个 token](concepts/vllm-scheduler.md)

### 13 并行 I：TP / PP / DP
- [DP 请求路由：新请求派给哪一个 DP 组](concepts/dp-request-routing.md)
- [动态分块流水线：按预计耗时切 prefill 块](concepts/dynamic-chunked-pp.md)
- [细粒度 TP：为特定模块选择分片组](concepts/fine-grained-tp.md)
- [HCCL buffer：通信缓冲怎样配置与占用显存](concepts/hccl-buffer.md)
- [KVPP：KV cache 按层分给各卡常驻，算到时整层广播](concepts/kvpp.md)
- [动态切块配置（profiling_chunk_config）[v0.34+ 已移除]](params/profiling-chunk-config.md)

### 14 并行 II：EP / DPA / EPLB / large-scale EP
- [combine_quant_mode](params/combine-quant-mode-2a3f7cd47997.md)
- [enable_force_eplb](params/enable-force-eplb-b7ec3661121f.md)
- [EPLB：按实测热度调整专家放在哪张卡](concepts/eplb.md)
- [大规模 EP：请求路由、专家域与跨机通信](concepts/large-scale-ep.md)
- [MoE 通信调度状态机与运行期权重重切分：AllGather / MC2 / Fused MC2 / MegaMoe / AllToAll 与 WeightSwitchMixin](concepts/moe-comm-dispatch.md)

### 15 并行 III：SP / CP / PCP / DCP
- [Ascend 910B3 真机实测与六大劣化来源基线（v0.30.0）](sources/ascend-910b3-measured-baseline.md)
- [上下文并行（CP）：怎样分位置，又怎样算完整 attention](concepts/context-parallel.md)
- [enable_pcp_o_proj_weight_sharding](params/enable-pcp-o-proj-weight-sharding-8528cf5af9c6.md)
- [序列并行（SP）：让局部激活按 token 分片](concepts/sequence-parallel.md)
- [sfa_dcp_force_tmajor_restore](params/sfa-dcp-force-tmajor-restore-6d9c266d3ece.md)

### 16 Graph mode 与 kernel
- [ACL Graph：捕获、批形状与重复执行](concepts/acl-graph.md)
- [昇腾 950：两张卡怎样接着把工作做完](concepts/ascend-950-execution-interconnect.md)
- [enable_super_kernel](params/enable-super-kernel-ce990e186bfa.md)
- [graph mode：录一次执行次序，之后整串回放](concepts/graph-mode-layer.md)
- [多模态视觉编码与特征缓存：ViT 分块图捕获与 EncoderCacheManager](concepts/multimodal-encoder-cache.md)
- [编译图融合：把相邻两步合成一个算子，再分档复用执行](concepts/npugraph-ex.md)
- [从算子到 AI Core：分工、融合与分块](concepts/op-to-ai-core.md)
- [算子与 kernel：从数学语义到设备实现](concepts/ops-and-kernels.md)

### 17 量化与 speculative decoding
- [combine_quant_mode](params/combine-quant-mode-2a3f7cd47997.md)
- [Speculative decoding：先猜几个 token，再让主模型一次验完](concepts/speculative-decoding.md)
- [结构化输出：文法怎样在采样前屏蔽不合法的 token](concepts/structured-output.md)

### 18 PD / EPD 分离与 KV 传输
- [EPD 分离（多模态编码器 / Prefill / Decode 三池解耦）：ECConnector 缓存交接与独立扩缩](concepts/epd-disaggregation.md)
- [Layerwise KV offload：KV cache 一层一层搬，边算边搬](concepts/kv-cache-layerwise-offload.md)
- [Mooncake 连接器：先对好块号，再按层搬历史状态](concepts/mooncake-connector.md)
- [PD 分离：prefill 与 decode 分给两组实例时怎样交接历史](concepts/pd-disaggregation.md)

### 19 性能工程
- [昇腾 950：一块数据怎样少绕路、少等候](concepts/ascend-950-architecture.md)
- [DFlash 到 DSpark：从块扩散并行起草到马尔可夫修正与动态验证预算](concepts/dspark.md)

### 01 Token、Embedding 与向量
- [Attention 与 Q/K/V：当前位置怎样从历史里取信息](concepts/attention-qkv.md)
- [Embedding：按编号查表取出 token 的向量](concepts/embedding.md)
- [GQA：几个查询头共读一组 K、V，省下什么、付出什么](concepts/gqa.md)
- [层与隐藏表示：hidden 如何沿残差流穿过每一层](concepts/layers-and-hidden.md)
- [lm_head：把最后的隐藏向量变成每个 token 的分数](concepts/lm-head.md)
- [矩阵乘与权重：从输入向量到输出表示](concepts/matmul-and-weights.md)
- [MLP、residual 与 RMSNorm：一个子层怎样更新 hidden](concepts/mlp-residual-norm.md)
- [多模态视觉编码与特征缓存：ViT 分块图捕获与 EncoderCacheManager](concepts/multimodal-encoder-cache.md)
- [多模态推理与视觉编码基础：Patch 展开、M-RoPE、ViT 数据并行与两级编码缓存](concepts/multimodal-inference.md)
- [穿过模型全景：一句文字怎样在模型内部算完两轮、选出下一个词](concepts/request-overview.md)
- [RoPE：用旋转编码位置，让位置影响只取决于相隔多远](concepts/rope.md)
- [Sampling：从词表分数里定下一个 token](concepts/sampling.md)
- [Token 与分词：从文本消息、chat_template 到模型编号序列](concepts/token.md)

### 02 矩阵乘法与张量形状
- [Block Table：请求里的第几个位置，落在缓存池的哪一格](concepts/block-table.md)
- [Chunked prefill：长提示词分几步算完，正在生成的请求不被卡住](concepts/chunked-prefill.md)
- [Continuous Batching：每步退旧补新、一维紧拼，打破静态批等待](concepts/continuous-batching.md)
- [KV cache：新 token 留下历史，下一步接着读](concepts/kv-cache.md)
- [KV cache 规格：每层的状态怎样换算成页、编进缓存组](concepts/kv-cache-spec.md)
- [线性注意力与门控增量法则：用定长矩阵状态替代逐词 KV 历史](concepts/linear-attention.md)
- [MLA：多个注意力头怎样共用一条压缩后的历史向量](concepts/mla.md)
- [PagedAttention：把 KV 显存切成等长物理块](concepts/paged-attention.md)
- [Prefill 与 Decode：提示词怎样处理，回答怎样接着往下写](concepts/prefill.md)
- [敲下回车之后：一条真实聊天请求怎样穿过 API Server、并发排班与显存池流式回到屏幕](concepts/request-journey.md)
- [请求收尾：一条请求结束或被中止后，它占的东西怎样一件件还回去](concepts/request-teardown.md)
- [稀疏注意力：先挑位置，再只读这些位置](concepts/sparse-attention.md)
- [流式输出：token 编号怎样变成一段段推给客户端的文字](concepts/streaming-output.md)
- [SWA bounded replay：历史窗口丢了，为什么只重算一小段](concepts/swa-bounded-replay.md)

### 03 一层 Transformer 怎样更新表示
- [注意力后端：模型机制、状态布局与设备实现的连接](concepts/attention-backend-family.md)
- [Model Runner V2：常驻设备缓冲、异步调度与从可选到统一的执行引擎演进](concepts/model-runner-v2.md)
- [NPUModelRunner：每张卡上把一步计划跑成 token 的执行者](concepts/npu-model-runner.md)
- [PR #20097 与 #22244：彻底移除 Model Runner V1 及遗留 EPLB 实现](sources/pr-20097-remove-model-runner-v1.md)
- [准备输入：把一步的请求计划拼成模型能吃的几张表](concepts/prepare-inputs-flow.md)
- [一条请求的代码路径：七站各在哪个进程、经过哪些函数](concepts/request-call-chain.md)

### 04 Attention 深入
- [AI Core：计算单元与数据搬运](concepts/ai-core.md)
- [FlashAttention 与昇腾注意力算子族：片上 Tiling、Online Softmax 与 FA / FIA / PA / FA3 选路](concepts/ascend-flash-attention.md)
- [注意力代价：容量、计算与访存](concepts/attention-cost.md)
- [Data parallel：请求怎样分进两组，空闲的组为什么陪跑](concepts/data-parallel.md)
- [主机内存与显存：数据现在放在哪](concepts/device-memory.md)
- [Expert parallel：16 张卡怎样分专家、发 token、收结果](concepts/expert-parallel.md)
- [昇腾四族硬件体系：NPU、板卡、服务器与超节点](concepts/hardware-devices.md)
- [KV cache 量化：以 INT8 C8 为例，历史怎样存窄再读回](concepts/kv-cache-quantization.md)
- [BF16、INT8、FP8 与 FP4：位数一样，数值为什么不一样](concepts/low-precision-formats.md)
- [存储层级与数据搬运：从 SSD、DRAM、HBM 到 L2 与片上 SRAM](concepts/memory-hierarchy-and-data-movement.md)
- [流水线并行（PP）：层分段、状态交接与气泡](concepts/pipeline-parallel.md)
- [W8A8 与 Ascend 量化：怎样压到 8 位、按层与硬件怎么选路](concepts/quantization.md)
- [量化验收：怎样判断省了内存、保住质量、真正提速](concepts/quantization-evaluation.md)
- [量化方法与校准：PTQ、QAT、AWQ、GPTQ 怎样选择](concepts/quantization-methods.md)
- [Roofline 模型与性能三角：算力墙 vs 带宽墙与算术强度拐点](concepts/roofline-and-metrics.md)
- [ND 与 NZ：张量的数值没变，内存里怎样重新排列](concepts/tensor-layout.md)
- [Tensor Parallel：一台机器的 8 张卡怎样合算一层](concepts/tensor-parallel.md)

### 05 Prefill 与 Decode
- [CANN 与 HCCL：计算、通信和物理链路](concepts/cann-hccl.md)
- [大规模推理集群基础设施：机柜、双平面网络、共享存储与权重分发](concepts/cluster-infrastructure-and-storage.md)
- [通信基础：rank 之间怎样交换和归约张量](concepts/collective-communication.md)
- [生成、池化与语音转写分别走哪条计算路径](concepts/pooling-and-non-ar.md)
- [高阶采样、惩罚项、Beam Search 与 Logprobs：vLLM V1 采样流水线与昇腾快慢路径](concepts/sampling-advanced.md)

### 06 MoE
- [MoE：一层里放很多专家，每个 token 只用几个](concepts/moe.md)

### 07 昇腾 NPU 剖面
- [AI QoS：共享链路拥塞时，哪类流量先走](concepts/ai-qos.md)
- [昇腾 950：一块数据怎样少绕路、少等候](concepts/ascend-950-architecture.md)
- [Ascend 配置：三个地方能写，哪个值真的生效](concepts/ascend-config-system.md)
- [容器镜像、核心环境变量与 vllm serve 最小起服务清单](concepts/ascend-env-and-serve.md)
- [新模型上线标准流程：核对兼容版本、识别仍维护的部署指南与权重选型](concepts/ascend-model-onboarding.md)
- [Patch 机制：昇腾怎样在运行时换掉 vLLM 的函数和类](concepts/ascend-patch-system.md)
- [新模型适配与自定义算子开发实战：权重映射、量化注册与三条 NPU 算子路径](concepts/dev-new-model-and-custom-op.md)
- [读懂 HuggingFace 模型目录与 config.json：从字段认清架构、显存与坑点](concepts/hf-model-anatomy.md)
- [主机内存与大页：为什么同样的缓存会有不同的访问开销](concepts/host-memory-and-hugepages.md)
- [KV cache 显存预算：启动时怎样一项项扣出来](concepts/kv-cache-memory-profiling.md)
- [NPUPlatform：配置校验与设备实现选择](concepts/npu-platform.md)
- [NPUWorker 启动：一张卡按什么顺序准备好接请求](concepts/npu-worker-lifecycle.md)
- [插件发现与模型注册：装上昇腾包后 vLLM 怎样自动接上硬件](concepts/platform-plugin-registration.md)
- [怎样读 vllm-ascend 源码：先抓请求主线，再带着问题追到实现](concepts/reading-vllm-ascend.md)
- [vllm-ascend 如何接入 vLLM：两仓分工与五个扩展点](concepts/vllm-ascend-overview.md)
- [源码目录地图：把文件放回推理架构](concepts/vllm-ascend-repo-map.md)
- [Platform：硬件适配的接口契约](concepts/vllm-platform-interface.md)

### 08 服务器与机柜
- [AISBench 与 EvalScope 实战：压测模式、指标口径对齐与精度基线评测](concepts/aisbench-and-evalscope.md)
- [昇腾算子下发流水与运行时调优：TASK_QUEUE_ENABLE、跨流显存复用与容器设备栈](concepts/ascend-runtime-and-tuning.md)
- [批不变性：相同输入为何会随同批请求改变结果](concepts/batch-invariance.md)
- [昇腾多实例集群部署与路由：DP 外部拉起、前缀感知分发与优雅摘流](concepts/cluster-serving.md)
- [昇腾 vllm serve 调参全景指南：五步参数决策地图、显存实测明细与源码排雷](concepts/core-cli-params.md)
- [CPU 绑核：线程亲和性与 NUMA 局部性](concepts/cpu-binding.md)
- [推理测量：怎样知道服务真的变快了](concepts/inference-benchmarking.md)
- [容量与恢复：平时够用，为什么出故障就排长队](concepts/inference-capacity-and-reliability.md)
- [输出异常排查：同样的问题，回答为什么变了](concepts/inference-correctness-troubleshooting.md)
- [性能分析：设备到底在算，还是在等](concepts/inference-performance-analysis.md)
- [性能排障：找到等待以后，怎样选优化办法](concepts/inference-performance-troubleshooting.md)
- [推理性能分析：为什么回答到一半会停顿](concepts/inference-performance-walkthrough.md)
- [推理排障入口：先找到问题发生在哪一步](concepts/inference-troubleshooting.md)
- [LoRA：低秩更新与多适配器推理](concepts/lora.md)
- [msprobe 逐层精度对齐与输出异常定位：从张量转储到算子分歧隔离](concepts/msprobe-accuracy-debug.md)
- [Netloader Guide：新实例怎样从已有 NPU 接过权重](concepts/netloader-guide.md)
- [PR #20097 与 #22244：彻底移除 Model Runner V1 及遗留 EPLB 实现](sources/pr-20097-remove-model-runner-v1.md)
- [Sleep Mode：暂停推理时怎样把显存让给训练](concepts/sleep-mode.md)
- [v0.30.0 生产基线与四版本升级冲击波：从 v0.30.0 到 v0.32.0rc / v0.34.0 / main 避坑指南](concepts/v030-release-baseline.md)
- [vLLM-Ascend for RL：生成样本后，怎样安全换上新权重](concepts/vllm-ascend-for-rl.md)

### 09 一次请求的硬件旅程
- [AI QoS：共享链路拥塞时，哪类流量先走](concepts/ai-qos.md)
- [多条请求：在官方双机部署上一步怎样装下它们](concepts/concurrent-requests.md)
- [DeepSeek 生产实践：一条请求怎样走过整套服务](concepts/deepseek-serving-case.md)
- [DeepSeek-V4.1-Flash：长历史怎样少存、少重算](concepts/deepseek-v4-1-flash.md)
- [Engram 条件记忆：N-gram 哈希查表与 Host DRAM / RDMA 共享](concepts/engram-conditional-memory.md)
- [认识 GLM-5.3-Flash：模型长什么样，每种层从哪里来](concepts/glm-5-3-flash.md)
- [GLM-5.3-Flash 分册六：昇腾平台接线、运行器两步步进与图编译实录](concepts/glm-5-3-flash-ascend-runtime.md)
- [GLM-5.3-Flash 分册一：稀疏 MLA、KDA 线性状态与 Lightning Indexer 选块](concepts/glm-5-3-flash-attention-and-dsa.md)
- [GLM-5.3-Flash 分册三：异构双池 KV 状态、稀疏读取与 MTP 验稿回退](concepts/glm-5-3-flash-kv-and-mtp.md)
- [GLM-5.3-Flash 分册二：mHC 四流残差、限幅 SwiGLU、288 专家与 W8A8 量化](concepts/glm-5-3-flash-mhc-and-moe.md)
- [GLM-5.3-Flash 分册四：双机 TP8/DP2/EP16 组网、通信账与并行耦合](concepts/glm-5-3-flash-parallel-comm.md)
- [GLM-5.3-Flash 分册五：非对称 PD 分离、分级卸载与跨实例缓存算例](concepts/glm-5-3-flash-pd-and-offload.md)
- [我们的部署：两台机器 16 张卡上的 GLM-5.3-Flash](concepts/glm-5-3-flash-two-node.md)
- [一条请求：在官方双机部署上从提示词走到回答结束](concepts/one-request.md)
