# 从公开量化权重复算昇腾部署

工作台把基础模型、量化产物和推理引擎分开记录。以 Qwen3.5-397B-A17B 为例，[公开的 W4A8 产物](https://modelscope.cn/models/Eco-Tech/Qwen3.5-397B-A17B-w4a8-mtp/files?Revision=e6bb77158938b056faf79f132f3ff66ab25ed3df)中，路由专家是 W4A8，部分注意力投影是 W8A8，还有模块保持浮点。如果只凭模型名选择统一精度，TP4、DP2、EP 下估计每个逻辑设备 25.27 GiB 权重。按这份量化描述逐模块核算为 27.68 GiB。两者均未启用草稿推理或冗余专家，均指权重阶段点估，还需另计激活、通信、图和 KV。

## 如何复算

- 页面选择模型后，在「权重版本」中选定提交。保存的方案会校验来源、提交和描述摘要。没有公开版本时，可导入本地 `quant_model_description.json`。本地声明保留独立来源。手工填写的提交号不能获得公开核对标记。
- [固定清单](../../scripts/models/modelslim-pins.json)包含 23 份量化配置。[校验器](../../scripts/models/modelslim.ts)复用基础模型的解析器，[分片检查](../../scripts/models/safetensors.ts)默认仅请求 JSON、索引和 safetensors 文件头。首次运行需要网络和较大的本地缓存。复算期间不下载完整权重。第二次可断网复算。日常只校验，不使用 `--write`，避免以新内容覆盖待查差异。
- [随应用发布的映射](../../src/sim/modelspec/presets/modelslim.json)按层复用相同模式，生成时逐项检查解压结果。普通运行无需连接 ModelScope。工作台与 CLI 都会拒绝隔离的提交。

```sh
pnpm -s models:weights --cache .tmp/modelslim
pnpm -s models:weights --cache .tmp/modelslim --offline --only qwen3.5-397b-a17b
pnpm -s perf:replay --model qwen3.5-397b-a17b --list-weights --json
pnpm -s perf:replay --model qwen3.5-397b-a17b --weights e6bb77158938b056faf79f132f3ff66ab25ed3df --plan > plan.json
pnpm -s perf:replay plan.json --requests 4 --flashcomm1 --fused-mc2 serial --json
```

Windows PowerShell 5.1 将 `> plan.json` 换成 `| Set-Content plan.json -Encoding utf8`。需要比较另一权重时重新生成方案。模型、精度、权重版本与运行参数共同决定受测条件。绑定权重不会补齐公开压测缺失的部署信息。

## 证据覆盖

| 记录 | 数据和约束 |
| --- | --- |
| 23 份提交 | 2,656 个分片，5,452,657 个索引张量。只对索引指定的归属计一次。21 份可绑定。 |
| Qwen3.5-397B-A17B W4A8 | 55 个分片，371,534 个索引张量，235,722,485,728 字节。主干 60 层每层 512 个专家，92,160 个 W4A8 路由投影。草稿层从主干末尾重新编号。 |
| [同模型 W8A8](https://modelscope.cn/models/Eco-Tech/Qwen3.5-397B-A17B-w8a8-mtp/files?Revision=99f2a04549fc0de1f456a4092efaf70eaff803b3) | 同一拓扑下约 50.26 GiB 权重。磁盘字节总数含草稿和其他组件，不能直接除以卡数。 |
| [GLM-5.2 W8A8](https://modelscope.cn/models/Eco-Tech/GLM-5.2-w8a8/files?Revision=e97ca3547016645d3d38d6d770f81c6e13d332d8) | 182 个分片，176,588 个索引张量。静态注意力投影、动态前馈、浮点 KV 展开，唯一 MTP 层使用浮点权重。与 W8A8C8 另记。 |
| GLM-5.3-Flash W8A8 | [3121f187](https://modelscope.cn/models/Eco-Tech/GLM-5.3-Flash-w8a8/files?Revision=3121f187149ef2defa15f2b28adad10e272681d9) 与 [9e55cbc8](https://modelscope.cn/models/Eco-Tech/GLM-5.3-Flash-w8a8/files?Revision=9e55cbc8e2b19e20c63b08b916d2582f25a22504) 的部分投影精度不同。TP16、DP1、EP、关闭 MTP，权重约 19.39 与 19.54 GiB。两版索引元数据都少计一份 32 MiB 的 BF16 旋转矩阵。 |
| DeepSeek-V4.1-Flash-1017 W4A8 与 W8A8 | 每份在第 1、14 层有 6 个 Engram 投影同名，另有两张表的 202,758,032,400 字节未纳入索引声明总数。文件头只能证实布局一致，无法证明同名值相等。两份都隔离。 |

[布局校验](../../scripts/models/slimEvidence.ts)检查每个主干路由专家的 gate、up、down 形状和打包方向，核对其他权重的登记、浮点或整数容器及可解释的总字节差。索引摘要取解析后按原键序序列化的 JSON。分片摘要按文件名排序，依次输入文件名、零字节、原始头部 JSON、零字节。描述和配置摘要使用原始 UTF-8 文本。未核对全部参数值、数值精度损失、设备上实际分配和推理结果。

## 运行时差异

1. [ModelSlim 配方](https://github.com/Ascend/msmodelslim/blob/92011779c4adbd5340cff527b592e184ad084278/lab_practice/qwen3_5_moe/qwen3.5_moe_w4a8.yaml)可以帮助定位量化策略，核算时以固定产物为准。[W4A8 的实现](https://github.com/vllm-project/vllm-ascend/blob/4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6/vllm_ascend/quantization/methods/w4a8/w4a8.py#L120-L140)区分按通道与按组。明确的 `group_size=0` 按通道处理。A2 和 A3 上发现不支持的分组配置时阻断候选方案。
2. [线性层](https://github.com/vllm-project/vllm-ascend/blob/4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6/vllm_ascend/quantization/methods/w4a8/w4a8.py#L180-L211)与[路由专家](https://github.com/vllm-project/vllm-ascend/blob/4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6/vllm_ascend/quantization/methods/w4a8/w4a8.py#L576-L595)的运行时辅助张量不同。本版按通道的路由专家每个输出计 16 字节，线性层计 20 字节。详见[权重核算](../../src/sim/modelspec/deployCalculator.ts)。GLM5-Next 使用 [MTP 旋转矩阵](https://github.com/vllm-project/vllm-ascend/blob/4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6/vllm_ascend/models/glm5next/mtp.py#L367-L369)时每个加载它的 rank 额外计一次，不按投机 token 数重复。
3. 本地文件若只列出部分专家投影，已声明部分逐项核算，未声明部分沿用方案精度。EP 下这是平均分摊。未知专家的实际放置仍可改变峰值。回放遇到覆盖不全或同层专家混合精度会说明缺项并停用相应计算。

这些检查提高静态核算的可追溯性。端到端时延误差另见[执行实验](2026-12-13-a3-execution.md)和[验收口径](2026-12-13-a3-public.md)。

## GLM 投影和词表头

GLM-5.2 的静态 W8A8 SFA 参考 [v0.30 的融合条件和重排](https://github.com/vllm-project/vllm-ascend/blob/c09d3e20/vllm_ascend/attention/sfa_v1.py#L999-L1229)。常规 TP8 下额外保留的两份投影按 78 × (6144 × (2048 + 512 + 64) + 2048 × 8 × (192 + 64)) 字节估计。权重常驻与每步读取分别计算。小批 Decode 消费侧释放原有矩阵时不会重复计入。详见 [SFA 投影计算](../../src/sim/modelspec/sfaProjection.ts)和[公开运行的分项对照](2026-12-13-a3-startup.md)。

[DeepSeek 系 MTP 模块](https://github.com/vllm-project/vllm-ascend/blob/c09d3e20/vllm_ascend/models/deepseek_mtp.py#L19-L60)和 [GLM5-Next](https://github.com/vllm-project/vllm-ascend/blob/c09d3e20/vllm_ascend/models/glm5next/mtp.py#L318-L328)暴露输出头的方式不同。[上游共享判断](https://github.com/vllm-project/vllm/blob/62d4bc3c/vllm/v1/worker/gpu/spec_decode/eagle/utils.py#L19-L40)还可能依赖运行时张量。完整的量化描述明确列出独立浮点头时，容量按额外词表权重估算。GLM-5.2 TP8 的计算为 154,880 × 6,144 × 2 ÷ 8 字节，即每个逻辑设备 226.875 MiB。投机步数不复制这一层。

可选命令 `pnpm -s models:weights --probe-heads --cache PATH` 在核对过的索引上额外读取两个头各自第 11 行前 64 个标量，统一按 BF16 比较，控制台只打印摘要前缀。它要求联网，不与 `--offline` 或 `--write` 合用。GLM-5.2 两份、GLM-5.3-Flash 两份、GLM-5.3 一份均存在抽样差异。共额外请求 1,664 字节的张量内容，不缓存样本。单次差异可以排除整张表相同，不能证明所有 TP 分片都有差异，也不能确认运行时有没有覆盖权重。

## A3 稀疏缓存的两套精度

`--kv-cache-dtype int8` 和 `--attention-config.indexer_kv_dtype int8` 分别控制主 KV 和独立索引。工作台在「高级参数」中分开设置，模型目录保留量化仓库的完整名称。绑定带 C8 后缀的权重不会自行更改这两个参数。

在 [v0.30.0 的实现](https://github.com/vllm-project/vllm-ascend/blob/c09d3e20/vllm_ascend/attention/utils.py#L180-L191) 和 [v0.34.0 的打包函数](https://github.com/vllm-project/vllm-ascend/blob/7f89bbb5/vllm_ascend/attention/utils.py#L275-L286)中，每 128 个潜向量元素使用 1 个 FP32 缩放值。512 维潜向量加 64 维旋转位置编码占 `512 + 64 × 2 + 4 × 4 = 656 B`。主缓存按[实际打包宽度](https://github.com/vllm-project/vllm-ascend/blob/7f89bbb5/vllm_ascend/attention/mla_v1.py#L243-L264)占页。普通 MLA、V4 及有条件共享源的历史缓存走各自的格式。

索引层按[权重描述的逐层筛选](https://github.com/vllm-project/vllm-ascend/blob/7f89bbb5/vllm_ascend/ascend_config.py#L1341-L1420)判定。索引宽度为 128 时，[INT8 键和一项 FP16 缩放值](https://github.com/vllm-project/vllm-ascend/blob/7f89bbb5/vllm_ascend/attention/indexer.py#L415-L425)合计 130 B，原 BF16 键为 256 B。[索引页按实际元素和尺度宽度计量](https://github.com/vllm-project/vllm-ascend/blob/7f89bbb5/vllm_ascend/core/kv_cache_interface.py#L335-L376)。下表仅核算 A3、无草稿、未做流水切分的主干，每个 token 汇总所有独立索引层。

| 固定权重 | 索引参数 | v0.30.0 / v0.32.0rc | v0.34.0 / 固定 main |
| --- | --- | ---: | ---: |
| 两版 GLM 的默认配置 | 未指定 | 0 层 INT8，5,376 B | 0 层 INT8，5,376 B |
| [GLM-5.2 W8A8C8](https://modelscope.cn/models/Eco-Tech/GLM-5.2-w8a8c8/files?Revision=f000f00da88cb5238ed6b305617ca86b74eb8e0a) | int8 | 16 层，3,360 B | 16 层，3,360 B |
| [GLM-5.3 W8A8C8](https://modelscope.cn/models/Eco-Tech/GLM-5.3-w8a8c8/files?Revision=4449d7b6573cb5d4bfe70d26a9f59a66c8705d43) | int8 | 16 层，3,360 B | 21 层，2,730 B |

两个模型均有 78 层，21 层单独存索引，57 层复用。两个权重都显式声明了 16 个 `indexer.quant_type`。[较早的筛选](https://github.com/vllm-project/vllm-ascend/blob/c09d3e20/vllm_ascend/ascend_config.py#L929-L942)和 [v0.32.0rc](https://github.com/vllm-project/vllm-ascend/blob/8b228fa5/vllm_ascend/ascend_config.py#L910-L920)只认 INT8_DYNAMIC 和 W8A8_MXFP8。[较新的 A3 路径](https://github.com/vllm-project/vllm-ascend/blob/7f89bbb5/vllm_ascend/ascend_config.py#L1002-L1030)在显式选择 INT8 时还允许从 W8A8_DYNAMIC 的 `indexer.wq_b.weight` 推断，优先保留逐层回退设置。GLM-5.3 的另外五个独立索引层因此也能压缩。普通静态 W8A8 不触发该推断。

这些数字是按固定实现和权重推导的字节数。实际可用块数还受页对齐、分池、启动预留和执行路径影响。没有逐层过滤依据时，页面标记为假设。P/D 两端分别计算，索引页尺寸不同会阻止直接按相同格式交接。GLM-Next 的池化索引和 V4 的缓存有独立布局，当前不套用此规则。
