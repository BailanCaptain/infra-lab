# 资源有限时，怎样校准昇腾推理性能预测

2026-12-12 · 针对 infra-lab 工作台 · 以 Ascend 910B3、vLLM / vLLM-Ascend v0.30.0 为本地参照

**先保留 CANNLab 的原始结果，把可复跑性和对现网的代表性分开验收。** 公开数据足以支持算子插值、执行路径核对和方案初筛。要预测某套集群的 P95、每卡产出和加 P 或加 D 的收益，还需要目标环境的小规模实测，特别是图模式解码和跨节点 KV 交接。

## 1. 这次实际核验了什么

[逐文件清单](2026-12-12-ascend-data-inventory.csv)有 367 条记录，保留源仓、版本、相对路径、字节数、SHA-256、行数和正时延字段计数。未把第三方原表并入产品。所有数字均来自已有文件的离线分析，本次没有新开 NPU、运行外部推理框架或复现上游所有实验。

### 昇腾官方 msModeling

检查 [Ascend/msmodeling 的固定提交](https://github.com/Ascend/msmodeling/tree/8ef0e96bd2fec57490a4c2d2044b44aac9dadbad) 的整个文件树。GitHub 源码归档中的 CSV 是 Git LFS 指针。通过 [GitCode 上游](https://gitcode.com/Ascend/msmodeling) 的标准 LFS 下载接口按对象 ID 取回数据，并对以下 **362 份 CSV** 逐一核对文件长度与 SHA-256，全部一致。GitHub 镜像的 LFS 路径本次返回 404，只拿源码 zip 会误以为没有数据。

| 数据目录 | 文件 | 数据行 | 适用范围 |
|---|---:|---:|---|
| vLLM 0.13.0 / Torch 2.8.0 / CANN 8.3 | 71 | 582 | 历史形状样本 |
| vLLM 0.15.0 / Torch 2.9.0 / CANN 8.5 | 69 | 1,163 | 同上 |
| vLLM 0.18.0 / Torch 2.9.0 / CANN 8.5 | 108 | 95,604 | 算子覆盖较广，适合先测通解析和匹配 |
| vLLM 0.23.0rc1 / Torch 2.10.0 / CANN 9.0.1 | 90 | 67,770 | 对照新算子、不同精度及版本覆盖 |
| vLLM 0.27.1 / Torch 2.10.0 / CANN 9.1.0 | 9 | 10,693 | 与本地 Torch、CANN 大版本接近，但硬件及 vLLM 有别 |
| HCCL v8.5 / v9.0.1 | 6 + 4 | 660 + 368 | 按消息字节、设备数、精度、拓扑档区分 |
| 五份单次前向 trace | 5 | 10,990 | 核对算子种类、调用次数和时序，无法还原整个服务负载 |

[算子和 HCCL 目录](https://github.com/Ascend/msmodeling/tree/8ef0e96bd2fec57490a4c2d2044b44aac9dadbad/tensor_cast/performance_model/profiling_database/data)只观察到 `ATLAS_800_A3_752T_128G_DIE`。算子表共 347 份、175,812 行。工具有 A2 硬件规格，不代表该提交附带 A2 推理实测库。软件版本来自目录标签，无法据此补齐每次测量的插件提交、驱动和机器拓扑。五份 [trace 说明](https://github.com/Ascend/msmodeling/blob/8ef0e96bd2fec57490a4c2d2044b44aac9dadbad/docs/perf_database/forward_pass_traces/README.md)涵盖 Qwen3-32B、DeepSeek-V3 和 GLM-5.1，按各自元数据处理，不给缺失字段补写 A3 标签。

另查验 [校准 SQLite 文件](https://github.com/Ascend/msmodeling/blob/8ef0e96bd2fec57490a4c2d2044b44aac9dadbad/tensor_cast/performance_model/calibration/profiles/a3_vllm018_cann85_profile.sqlite) 的 Git blob，摘要 SHA-256 为 `4f7e3bd9aa7445c587646b8859213126df93876f5ffcbb9fba9a64ae8065f813`。只读查询到 MM 4,847 个曲线点、GMM 159 个、通信 643 个。注意力表 8,497 行中 SparseFlashAttention 占 8,321，FIA 和 FIA-generic 各 88。它是 A3 0.18/CANN 8.5 校准产物，不能和原 CSV 相加当成独立实测量，更不能从总行数推断 GQA 覆盖充分。

**字段不能混用。** [MicroBench 写入逻辑](https://github.com/Ascend/msmodeling/blob/8ef0e96bd2fec57490a4c2d2044b44aac9dadbad/tools/perf_data_collection/run_op_microbench.py#L1495-L1496)与[服务 trace 解析逻辑](https://github.com/Ascend/msmodeling/blob/8ef0e96bd2fec57490a4c2d2044b44aac9dadbad/tools/perf_data_collection/parsers/parse_kernel_details.py#L88-L90)区分平均耗时和 Profiling 统计。0.27.1 的 MatMulV3 共 3,328 行，只有 1 行 Profiling 中位数为正。FusedInferAttentionScore 共 491 行，Profiling 中位数为正的行数为 0。保留缺测状态，不能把 0 当成免费执行。清单中空白表示缺列，0 表示有列但没有正值，正值数也不等于独立实验次数。

### LM-SimBench

核对 [数据卡](https://huggingface.co/datasets/anonymous-ljasd/LM-SimBench)、[清单](https://huggingface.co/datasets/anonymous-ljasd/LM-SimBench/blob/e9f3a493432ef2056d9be9ba145e835d8c5e6ee9/data_manifest.csv)和[论文表 12](https://arxiv.org/pdf/2611.14285#page=17)。主数据来自 910B3 64 GiB、CANN 8.0.0、MindSpeed-LLM 训练。清单合计 23 个模型与序列长度组合、348 个并行配置、3,168 份矩阵表、3,157 份通信表，约 26.15 GB。实际下载 5 份 rank 0 矩阵表，合计 147,456 条调用，仅记录本地 SHA-256。没有下载整个数据集。

适合筛大 M 矩阵的量级和测试形状。训练有反向传播、梯度同步、重计算，必须区分矩阵朝向与输入输出。Qwen3-8B 的一份 13,824 行样本按算子类型、输入精度、M/N/K 和形状签名仅有 11 组。把同一形状同一轮的重复调用随机拆成训练和测试，会把精度估得过高。小批 Decode、分页 KV 和图重放需要另采。

## 2. 三次可复查的检验

### 同一张卡型、同名核、同形状能直接套用吗

从[本地原始摘录](../../wiki/raw/sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L260)和三份 LM-SimBench 原表中筛选 `aclnnMatmul_MatMulV3Common_MatMulV3`、AI_CORE、Block Dim 20、输入输出 BF16、`[2048,4096] × [4096,4096] → [2048,4096]`。按 Duration 取中位数，排除同 M/N/K 但输出是 4096 × 4096 的另一种计算。

| 环境与源文件 | 调用数 | 中位数 μs | 相对本地 |
|---|---:|---:|---:|
| CANNLab 单卡微基准，CANN 9.1.0 | 3 | 256.600 | — |
| [Qwen3-8B，DP1 TP1 PP4 CP2](https://huggingface.co/datasets/anonymous-ljasd/LM-SimBench/blob/e9f3a493432ef2056d9be9ba145e835d8c5e6ee9/qwen3_8b_4k/dp1-tp1-pp4-cp2-noRC/rank_0/matrix_operator_latency.csv) | 1,152 | 300.186 | +17.0% |
| [Qwen3-8B，DP2 TP1 PP2 CP2](https://huggingface.co/datasets/anonymous-ljasd/LM-SimBench/blob/e9f3a493432ef2056d9be9ba145e835d8c5e6ee9/qwen3_8b_4k/dp2-tp1-pp2-cp2-noRC/rank_0/matrix_operator_latency.csv) | 1,152 | 302.387 | +17.8% |
| [InternLM3-8B，DP1 TP1 PP2 CP4](https://huggingface.co/datasets/anonymous-ljasd/LM-SimBench/blob/e9f3a493432ef2056d9be9ba145e835d8c5e6ee9/internlm3_8b_8k/dp1-tp1-pp2-cp4-noRC/rank_0/matrix_operator_latency.csv) | 1,536 | 304.527 | +18.7% |

这是跨域差异。训练中的并发与资源竞争、CANN 版本、转置和内存布局、频率以及采集模式未全部匹配。无法归因给 CANNLab，也不能将差异作为所有算子的折扣。三次本地读数 256.60、256.12、257.10 μs 支持同一次采集内的局部稳定性，不能证明跨时段稳定。

### 如果只在同一份表里插值，能有多准

对 [A3 0.27.1 MatMulV3 表](https://github.com/Ascend/msmodeling/blob/8ef0e96bd2fec57490a4c2d2044b44aac9dadbad/tensor_cast/performance_model/profiling_database/data/ATLAS_800_A3_752T_128G_DIE/vllm_ascend/vllm0.27.1_torch2.10.0_cann9.1.0/MatMulV3.csv)做逐点留出。3,328 行均为 BF16、ND、dynamic、MIX_AIC，输入为 [M,K] 和 [N,K]。按 K,N 分成 253 组，逐一隐藏内部 M，用左右最近的两个点对 `Average Duration(us)` 做一次线性插值。排除端点与没有双侧邻居的点。误差取预测与原表的绝对差除以原表值，每个形状等权，P90 用最近秩。

| 可内插条件 | 点数 | 绝对百分比误差中位数 | P90 误差 |
|---|---:|---:|---:|
| 全部内部点 | 2,869 | 3.32% | 23.56% |
| 右邻 M / 左邻 M ≤ 1.5 | 1,097 | 2.54% | 9.89% |
| 右邻 M / 左邻 M > 4 | 793 | 7.76% | 39.92% |

全部内部点中有 353 个误差超过 20%。相邻区间稠密时可以先估，跨度大时优先补测。分组界限是本次探索用的条件，需在新表上复核。这个实验不评价服务 P90，不是 msModeling 官方算法精度，也没有检验跨设备或新模型的预测精度。

### 在模型真正走过的路径上，表能匹配多少

取 Qwen3-32B Decode 示例的 952 条 kernel 记录。筛 MatMulV2 后得到 253 次、5 种签名。以输入及输出各自的形状、dtype、format 六个字段精确匹配，去掉外围引号。0.18.0 表可匹配 253 次，0.23.0rc1 和 0.27.1 表均匹配 0 次。这里没有做转置推断、布局变换或插值，旧表可能包含同源记录。该实验只检验字段覆盖，不评价准确率。

同样值得关注的是 0.18.0 的 FusedInferAttentionScore。在 Average 和 Profiling Median 均为正的 115 行上，计算 |Average / Profiling Median − 1|，中位差 24.6%，P90 差 122.4%。两个统计口径及采集场景不同，结果只能提示混用风险。优先在真实服务上采 Attention，不按 FLOPs 同比缩放。

## 3. 现有 CANNLab 记录应该怎样使用

- **保留实测条件和原始值。** [仓库实测基线](../../wiki/sources/ascend-910b3-measured-baseline.md)覆盖 910B3、CANN 9.1.0、Torch 2.10.0、torch_npu 2.10.0.post7、vLLM 与插件 0.30.0。单卡和八卡实例分别暴露 16 和 192 vCPU，NUMA、请求接口、输入和聚合口径也不同。不能将 TP1 到 TP8 画成严格的同负载加速曲线。
- **同组可做回归检查。** TP2、4、8 的测试条件更接近。并发 16 时，TP2 产出 2,048 tokens，用 11.9676 s，TP8 用 12.7693 s，复算分别为 171.13 和 160.38 tok/s，约下降 6.3%。这是短批次的端到端观测。每请求只生成 128 tokens。未见足以计算置信区间的多轮原始记录，无法证明稳态负扩展，不能拿这 6.3% 直接指导采购。
- **已有 profile，但归因范围有限。** [Eager 设备记录](../../wiki/raw/sha256-98d6d73e95b70ca222595dae1ec4a72589432e386f6e09b0ac90a1dc34696aef.md#L311)显示 144 次大 Slice，两个 Decode 步合计约 92.31 ms。图模式下是否保留、能否重叠、占关键路径多少仍需采集。四卡 16 MiB AllReduce 独立测试约 523–525 μs，服务的真实消息尺寸和等待不一定相同。启动日志里的 memory profiling 是显存探测，不能替代执行时间轴。
- **修正预测对照方式。** [当前估算器](../../src/sim/pareto/latencyPhysics.ts#L235)用稳态近似。对有限并发的一批请求，吞吐按总输出 token 除以实际测量窗口。单条请求首 token 已计入 TTFT，生成 N>1 个 token 后只剩 N−1 个间隔。先实现同一批次的开始和排空，再单独测试持续到达流量。给定并发上限不能推导实际到达率。

## 4. 没有长期集群时的最小采集方案

以下为建议的起始实验设计，并非官方阈值。先固定一种模型、一套软件、同一台机器，用有限预算验证一个问题。第一次建议只解决 Qwen3-8B 在 TP2、4、8 下的排序为何与计算器相反。

| 资源 | 实验 | 产出及决策 |
|---|---|---|
| 0 卡 | 复算历史墙钟，重放公开前向签名，找缺测形状 | 按耗时贡献、匹配距离、是否影响方案排序给补测排优先级 |
| 1 张 910B3 | 先复测 BF16 2048×4096×4096，再用真实图模式跑短、长两类上下文，分别并发 1、16 | 大 M 校验环境，小 M 与分页 Attention 校验 Decode。不要用同一常数缩放全部算子 |
| 一台 8 卡机，短租 | 同一台机顺序跑 TP2、4、8，先复刻 262→128 的历史负载，再测持续请求。交错顺序并重跑起始配置 | 隔离启动顺序、冷热状态与资源漂移。若只能抓两段多卡 profile，先对比 TP2、TP8 |
| 两台或现网授权采集 | 目标连接器、真实并行和网络域下，记录空载与并发 KV 移交、D 等待及首步 | 只能测机内时，跨节点输出上下限和决策分界，禁止把机内 HCCS 当跨机 RoCE |

### 同一配置做三轮不同用途的测量

1. **A 轮测成绩。** 关闭性能采集和 DEBUG。先按目标 shape 预热，直到编译、录图及首次分配不再影响窗口。固定请求集、随机种子、模型与 tokenizer 修订、输出预算、实际 token 计数、前缀命中状态与流式接口。原样回放一组历史短批，另做稳定负载。每档先独立复跑 3 次，若差异接近潜在收益就继续采，或输出未决。保留失败和超时，逐请求保存发出、首 token、最后 token、输出数、有效并发。吞吐统计要说清是否含排空。
2. **B 轮找原因。** 与 A 同图模式、同负载。用 [vLLM-Ascend v0.30.0 采集指南](https://docs.vllm.ai/projects/ascend/en/v0.30.0/developer_guide/performance_and_debug/service_profiling_guide.html)在服务稳定后抓几秒，分别覆盖 Prefill 和稳定 Decode。先关调用栈等高开销项。设备侧用 torch_npu.profiler 或 msprof 看 kernel、CPU 下发、空闲和 HCCL，服务侧用 MS Service Profiler 看等待、调度和组批。分开采集可降低扰动。先保存 rank、时间戳、步号、图命中与实际 batch，再看算子表。怀疑慢 rank 时同步抓各 rank 的同一小段。不要通过改 Eager 解决图模式的采集问题。
3. **A′ 轮检查扰动。** 关闭采集，必要时无 profiler 配置重启并重新预热，回放 A 的请求。A 与 A′ 差距比候选收益还大时，不排序。比较 B 和相邻 A 的差异来标注扰动，不能把 B 的服务吞吐当作验收值。只有额外卡时时再做单变量 Eager 对照。

同时保留 NPU 型号和可见拓扑、频率/功耗/温度观测、CPU 配额与 NUMA、版本及所有实际生效参数。CANNLab 是否存在同机争用由当次指标验证，单凭平台名称无法判断。采集后保留可脱敏的 kernel_details、op_statistic、通信时间轴、请求事件和无采集结果。不要默认上传原 prompt、路径、网络标识或环境变量。

验收尾延迟优先按业务分组，用开环请求率逐档加压，检查队列有无持续积压。建议每档先收约 1,000 条完成样本再判断 P95，并按独立运行或时间块给出不确定性。1,000 条只有约 10 条位于最慢 1%，不足以单独承诺 P99。测不起就先报均值、原始分位数与样本量，隐藏无依据的预测区间。参见[项目压测口径](../../wiki/concepts/aisbench-and-evalscope.md)和[性能分析](../../wiki/concepts/inference-performance-analysis.md)。

## 5. 工程上应当复用什么

**先把 msModeling 作为离线对照。** [TensorCast](https://github.com/Ascend/msmodeling/blob/8ef0e96bd2fec57490a4c2d2044b44aac9dadbad/docs/zh/user_guide/msmodeling_tensor_cast_user_guide.md)可比较解析、校准和查表模型。[吞吐优化器](https://github.com/Ascend/msmodeling/blob/8ef0e96bd2fec57490a4c2d2044b44aac9dadbad/docs/zh/user_guide/msmodeling_throughput_optimizer_user_guide.md#L255)适合候选初筛。[ServingCast](https://github.com/Ascend/msmodeling/blob/8ef0e96bd2fec57490a4c2d2044b44aac9dadbad/docs/zh/user_guide/msmodeling_serving_cast_simulation_user_guide.md)可做多请求与 P/D 模拟。保留当前显存与启动参数解析，在独立环境对相同配置比对结果，未验证前不替换线上引擎。

**先改正 PD 的计时边界。** 在上述提交的 ServingCast 样例中，[P 完成后再发送 KV](https://github.com/Ascend/msmodeling/blob/8ef0e96bd2fec57490a4c2d2044b44aac9dadbad/serving_cast/engine.py#L349-L359)，[TTFT 截止于 prefill_done_time](https://github.com/Ascend/msmodeling/blob/8ef0e96bd2fec57490a4c2d2044b44aac9dadbad/serving_cast/request.py#L165-L180)，且[需要显式开启 KV 传输建模](https://github.com/Ascend/msmodeling/blob/8ef0e96bd2fec57490a4c2d2044b44aac9dadbad/serving_cast/example/pd_disaggregation/README.md#L73-L84)。项目 [v0.30.0 已核对的交接路径](../../wiki/concepts/pd-disaggregation.md#L153)中，D 端产出对外首 token。需按时间轴重建 P 排队、P 计算、未被遮蔽的交接、D 等待和首步、客户端收到第一枚有效 token。若将等待移入 TTFT，还要从原有后续间隔中扣除，防止重复计费。其他连接器和代理按实际事件重核。

**校准分三层。** 同设备和软件栈下先用服务实测，缺失时使用核函数和数据布局相符的微基准，最后回退到解析估算。按图模式、精度、拓扑域、M/N/K、实际 batch、KV 长度、head、block size、缓存命中和专家分布分桶。按关键路径合成一次迭代，再让调度模型回放真实到达流。重叠的流不能直接相加。先用真机留出的整个配置或时段测误差，再决定是否训练更复杂的回归器。

**工作台输出与验收。** 同屏区分精确匹配、插值、跨域外推、缺测。覆盖率按耗时和调用次数分别统计，未覆盖时长需给估计依据。先验收 TP 增减的速度方向和候选方案选错后的达标吞吐损失，再分别报告 TTFT、TPOT、输出 tok/s 的误差分布。每卡至少区分总输出除以所有分配卡、总输出除以 D 卡，注明物理卡与逻辑 die。以相同业务到达流比较原配置、增加 P、增加 D、仅调参数和不扩容。若换合理的网络带宽、负载或算子估计就会翻转结论，返回所缺证据和下一次最有价值的测量。

### 可借鉴的独立验证点和工具

- [vLLM-Ascend 官方上下文并行对照](https://docs.vllm.ai/projects/ascend/en/v0.23.0/user_guide/feature_guide/context_parallel.html#experimental-results)中，64 卡 A3、DeepSeek-R1-W8A8、输入 128K，改变 P 配置，TTFT 从 73.2 到 46.0 秒，TPOT 从 82 到 83 ms。可校验敏感方向，缺少完整负载信息，不能据此校准所有版本。
- [Qwen3-235B-A22B 历史部署报告](https://docs.vllm.ai/projects/ascend/en/v0.18.0/tutorials/models/Qwen3-235B-A22B.html#reproducing-performance-results)提供 2,880 请求、最大并发 576 的结果。此类汇总可做独立数值检查，不当作逐请求样本，不因不同版本文档转载而重复计数。
- 通信按真实域区分，参考 [CloudMatrix384 表 7](https://arxiv.org/html/2506.12708v1#S5.SS5)、[HCCL Test](https://www.hiascend.com/doc_center/source/zh/CANNCommunityEdition/910beta1/devaids/hccltool/HCCLpertest_16_0005.html) 与 [pytorch-hccl-tests](https://github.com/huawei-csl/pytorch-hccl-tests)。论文的 910C 数据仅用于特定场景，后两个是采集工具。用 [Mooncake Ascend Direct](https://github.com/kvcache-ai/Mooncake/blob/main/docs/source/design/transfer-engine/transport/ascend_direct_transport.md) 的实际传输路径补测交接。HCCL AllReduce 曲线不能代表 KV 传输曲线。

## 6. 数据管理与未决事项

[msModeling 仓库许可证](https://github.com/Ascend/msmodeling/blob/8ef0e96bd2fec57490a4c2d2044b44aac9dadbad/docs/zh/legal/LICENSE)为木兰宽松许可证第 2 版。LM-SimBench 数据卡标 CC BY 4.0，正文另提派生数据同许可。这里保留来源和摘要，未确认所有独立数据文件的再分发条件。公开打包前需核对相应条款、署名与派生数据要求。

本轮未核实到与本地 910B3、CANN 9.1.0、vLLM-Ascend 0.30.0 同时匹配且覆盖图重放、长上下文 Decode、机外网络和多节点 P/D 的完整公开推理库。最划算的下一步是复跑一组不带 profiler 的同机对照，再在相同执行路径取短 trace。若无法获得目标环境，公开表和短测仍可筛选候选，但界面应明确标注未校准。
