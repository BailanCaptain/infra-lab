---
id: rl-config-53bb8010d58c
title: rl_config
type: param
origin: direct
evidence: C
summary: >-
  rl_config 为强化学习中的反复换权重调整内存和执行设置，只有打开总开关才会应用额外清理、训推一致性和批次不变性选项。
aliases:
  - additional_config.rl_config
  - RlConfig
  - RL 训推配置
relations:
  - to: vllm-ascend-for-rl
    kind: builds-on
    note: 同卡休眠与跨卡常驻使用不同的权重传输流程
  - to: weight-nz-mode-b9cf06865b95
    kind: builds-on
    note: 换权重前需关闭 NZ 转换
  - to: expert-offload-config-5bf72137ecdd
    kind: builds-on
    note: 专家卸载无法在每轮换权重时重建主机数据与图
verified: [releases/v0.34.0]
updated: '2026-12-29'
sources:
  - 'vllm-ascend@4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6:vllm_ascend/ascend_config.py#L738'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L342-L373'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L2022-L2143'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L2039-L2053'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L363-L468'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device_allocator/sleep_mem_optimized.py#L48-L134'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device_allocator/sleep_mode_backend.py#L52-L61'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L462-L470'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L2271-L2296'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L1403-L1409'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/batch_invariant.py#L127-L226'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/utils.py#L1638-L1652'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/sfa_v1.py#L1116-L1122'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/attention/sfa_v1.py#L1323-L1333'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ops/fused_moe/shared_experts.py#L689-L700'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/expert_transfer/expert_offload_config.py#L120-L125'
  - 'vllm@62d4bc3c:vllm/entrypoints/launchers/api_server/routers.py#L46-L53'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/configuration/additional_config.md#L302-L314'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L774-L776'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/device_allocator/sleep_mem_optimized.py#L218-L235'
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/configuration/additional_config.md#L289-L300'
---
## 下一轮训练结束，新权重往哪里写？

在[强化学习的采样循环](../concepts/vllm-ascend-for-rl.md)里，推理进程生成一批回答，训练器更新参数，再把新权重写回同一个推理进程。假如第一轮为了省显存，已经释放了投影矩阵的原始存储，第二轮就可能找不到写入位置。选择哪些存储必须保留，与休眠时能额外释放哪些资源，需要分开考虑。

以下是同卡轮流使用 NPU 的配置格式示例，未在 NPU 上运行。休眠能力和进程间权重传输（IPC）各有自己的启动参数。

```bash
vllm serve Qwen/Qwen3-8B --host 127.0.0.1 \
  --enable-sleep-mode --weight-transfer-config '{"backend":"ipc"}' \
  --additional-config '{"rl_config":{"enabled":true,"sleep_mode_extra_cleanup":true}}'
```

## 事实表

| `RlConfig` 子键 | 默认值 | 启用后的作用 |
| --- | --- | --- |
| `enabled` | `false` | 总开关，刷新昇腾配置并应用换权重所需的固定设置 |
| `sleep_mode_extra_cleanup` | `false` | 休眠时尝试额外释放通信组和图工作区，唤醒时需要恢复 |
| `enable_training_consistency` | `false` | 在符合条件的注意力路径上选择与训练对齐的 FA3 后端 |
| `enable_batch_invariant` | `false` | 设置 `VLLM_BATCH_INVARIANT=1`，请求减少同一输入因批次组合改变而产生的计算差异 |

四项都按 Pydantic 布尔规则解析，推荐用 JSON 布尔值。总开关关闭时其余三项不产生这些动作，但字段仍须通过类型和未知键校验。不要把旧的 `enable_sleep_mode_extra_cleanup` 写在顶层。

## 只传 enabled 会改哪些值？

1. 初始化时先读取总开关。开启后，即使传入同一个引擎配置对象也会重新构造昇腾配置。非字典输入会交给嵌套校验报错。
2. 通过基础校验后，`apply` 把非零的 [weight_nz_mode](weight-nz-mode-b9cf06865b95.md) 告警改为 0，从 `PYTORCH_NPU_ALLOC_CONF` 中删除 `expandable_segments:` 项，保留其他选项。越界的 NZ 值会在覆盖前被拒绝。
3. 同一进程会设置 `VLLM_SERVER_DEV_MODE=1`。上游 API 服务读到该值会注册开发与强化学习路由，应限制访问范围。这些环境变量设置不会因之后传 `false` 自动撤销。

## 什么时候值得额外清理？

同卡训练若仍缺显存，可比较休眠日志里释放的 GiB 与整轮唤醒耗时。额外清理会在启用图时清空注意力工作区和捕获状态，并尝试释放 HCCL 通信组。通信资源拆除准备失败时可跳过该轮通信清理。仅唤醒权重时先恢复通信，等 KV 缓存恢复再重新捕获图。跨卡常驻且不调用休眠时，打开清理键也没有这一步收益。

换权重还有独立的保护条件。总开关开启或存在 `weight_transfer_config`，都会让稀疏注意力保留重新生成派生矩阵所需的投影权重，并阻止 A5 MegaMoE 释放冗余共享线性层权重。仅配传输不会自动关闭 NZ，Worker 在换权重和唤醒权重时仍检查它。[专家卸载](expert-offload-config-5bf72137ecdd.md)与开启的 RL 配置互斥。

## 两种一致性要分别验证

开启批次不变性前，官方指南要求用 `COMPILE_CUSTOM_KERNELS=1` 从源码构建。确定性等级 3 的代码注释要求 `torch-npu` 至少为 `2.10.0.post7`，CANN 至少为 `9.2.0`。

| 目标 | 限制与可见结果 |
| --- | --- |
| 对齐训练注意力 | 预填充上下文并行绕过这条 FA3 选择路径。进入校验后，多头潜在注意力（MLA）或稀疏注意力（SFA）会被拒绝。需要安装 `flash_attn_npu_v3` 且提供 `flash_attn_with_kvcache`，可能降低吞吐 |
| 减少批次变化的影响 | Worker 独立初始化批次不变算子。成功进入该分支时设置 `HCCL_DETERMINISTIC=strict`、`LCCL_DETERMINISTIC=1` 和确定性等级 3。没有 Triton 且没有 AscendC 对应算子时告警并跳过。关闭子键也不会清掉外部已设置的环境变量 |

## 对照源码

- 四个布尔值与应用逻辑见 [C2]，刷新、顺序和输入校验见 [C3][C19]。分配器设置见 [C4]，上游路由见 [C17]，官方选项、构建要求与部署示例见 [S21][S18]。
- 休眠、恢复与换权重检查见 [C5]，图和通信资源的恢复及跳过条件见 [C6][C7][C20]。
- FA3 入口和依赖见 [C8][C9]，批次不变初始化见 [C10][C11]。重载判断 [C12] 影响稀疏投影 [C13][C14] 与共享专家存储 [C15]，专家卸载互斥见 [C16]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["rl_config"]` |
| 所属类 | `AscendConfig` |
| 类型 | `RlConfig` |
| 默认表达式 | `dataclasses.field(default_factory=RlConfig)` |
| 定义 | `vllm_ascend/ascend_config.py:738` [C1] |
| 版本 | releases/v0.34.0 · 4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `AscendConfig.rl_config` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| releases/v0.34.0 | 有 | `4fdaeb39` |
| main | 有 | `d9945916` |
