---
id: lmcache
title: LMCache：接在引擎外面的一层 KV 缓存
type: feature
legacyAnchors:
  常见误解: 重试和下一轮对话能找回同一段历史吗
  生产边界与防坑速查表: 检查插件入口和缓存命中范围
  放到-glm-双机没开而且照钉住的源码推演开不起来: 混合缓存组与-supportshma-约束
  复杂异构实战对照glm-双机为何未启用且源码路径受阻: 混合缓存组与-supportshma-约束
  混合缓存组与-supportshma-约束五组状态接入边界推演: 混合缓存组与-supportshma-约束
summary: >-
  LMCache 是经 vLLM KV connector 接口挂接在推理引擎外侧的多级 KV 缓存系统：把算好的前缀按固定长度 chunk 写入主机内存、本地磁盘或远端共享存储，缓解显存淘汰与跨实例未命中。讲清引擎与外部包的交接边界、chunk 整块命中账、与 AscendStore KV Pool 的分工及 SupportsHMA 混合模型约束。
aliases:
  - LMCache
  - LMCacheAscendConnector
  - LMCacheConnectorV1
  - LMCacheMPConnector
  - LMCache-Ascend
  - 外部 KV 缓存
  - SupportsHMA
  - use_native
  - save_unfull_chunk
  - save_decode_cache
  - chunk
chapters:
  - '11'
sources:
  - 'vllm-ascend@4fdaeb39:docs/source/user_guide/feature_guide/lmcache_ascend_deployment.md#L1-L75'
  - 'vllm-ascend@4fdaeb39:vllm_ascend/distributed/kv_transfer/__init__.py#L57-L167'
  - 'vllm@62d4bc3c:vllm/distributed/kv_transfer/kv_connector/v1/lmcache_connector.py#L68-L345'
  - 'vllm@62d4bc3c:vllm/distributed/kv_transfer/kv_connector/v1/lmcache_integration/vllm_v1_adapter.py#L275-L345'
  - 'vllm@62d4bc3c:vllm/distributed/kv_transfer/kv_connector/v1/lmcache_integration/vllm_v1_adapter.py#L433-L515'
  - 'vllm@62d4bc3c:vllm/distributed/kv_transfer/kv_connector/v1/lmcache_integration/vllm_v1_adapter.py#L659-L679'
  - 'vllm@62d4bc3c:vllm/distributed/kv_transfer/kv_connector/v1/lmcache_integration/vllm_v1_adapter.py#L1157-L1243'
  - 'vllm@62d4bc3c:vllm/config/vllm.py#L2183-L2208'
  - 'vllm@62d4bc3c:vllm/distributed/kv_transfer/kv_connector/factory.py#L51-L70'
  - 'vllm@62d4bc3c:vllm/distributed/kv_transfer/kv_connector/v1/lmcache_mp_connector.py#L462-L515'
  - 'vllm@62d4bc3c:examples/disaggregated/lmcache/kv_cache_sharing_lmcache_v1.py#L45-L78'
  - 'vllm@62d4bc3c:vllm/distributed/kv_transfer/kv_connector/v1/base.py#L198-L213'
  - 'vllm@62d4bc3c:vllm/distributed/kv_transfer/kv_connector/v1/lmcache_mp_connector.py#L69-L86'
verified: [releases/v0.34.0]
evidence: C
relations:
  - to: kv-pool
    kind: builds-on
    note: 复用外部缓存匹配和加载的生命周期
  - to: prefix-caching
    kind: builds-on
    note: 外部前缀复用要求一致的数据身份
  - to: kv-pool
    kind: alternative-to
    note: 与内置于 vllm-ascend、支持混合缓存管理器的 AscendStore KV Pool 不同，LMCache 作为独立外部包按 chunk 管理主机内存、本地磁盘与远端存储
  - to: ucm
    kind: alternative-to
    note: 同为经 KV connector 接入的独立外部缓存包；UCM 仓内保留薄转发外壳并声明 SupportsHMA、原生适配共享文件存储与集中式 PD，LMCache 由外部插件包自注册
contradicts: []
updated: '2026-12-28'
origin: direct
---

## 显存里的缓存没了，还能上哪儿找回来？

单实例内置的[前缀缓存（prefix caching）](prefix-caching.md)只能复用**当前实例显存里尚未被回收**的 [KV cache](kv-cache.md)（键值缓存）块。一旦并发升高挤掉旧文档的显存块，或者负载均衡把用户的下一轮追问分到另一台实例上，原本算好的长前缀就得重头再做一遍 Prefill（预填充，一次算完整段输入提示词）。

**LMCache 是通过 vLLM `KV connector`（键值缓存连接器插口）挂载在引擎外侧的多级 KV 缓存系统。** 前序请求算好的前缀按固定长度块（`chunk`）写往宿主机内存、本地磁盘或远端共享存储；后续共享同一开头的请求先向 LMCache 查询，命中多少就搬回显存多少，跳过重复 Prefill 计算。

看一个直观例子：请求 A 与请求 B 共享同一份长参考文档开头。A 算完退场后，其在显存里的块已被其他并发覆盖；B 进场时本地显存零命中，但经 `KV connector` 从 LMCache 外部存储层把共享开头拉回新借到的显存块，只需计算末尾的新问题：

```wiki-diagram
file: lmcache
```

读图时抓住**独立配置的多级介质**：主机内存、本地磁盘与远端存储在 LMCache 内部各自对应独立开关（甚至可关闭主机内存直连远端存储）；命中的层级离计算卡越远，网络或磁盘换入等待越长。多级之间是否逐级回填、满容后按何种策略淘汰，均由外部 LMCache 软件包决定，vLLM 引擎只管按槽位收发数据。

## 为什么要在引擎外面再加一层

**显存前缀缓存只认本实例片上高带宽显存（HBM）里还留着的块，被挤掉或落到别处都会未命中。** LMCache 把算好的前缀放进更大、可跨实例共享的外部层级，以提升长上下文复用率。它省的同样是 **Prefill 计算**，Decode（解码）每步只算新 token，外部缓存帮不上。

评估外部缓存时，除了节省的计算，还要考虑以下成本。

- **命中也要等搬运**：取回须经过查找、跨进程/跨介质传输、格式转换，且仍要借本地显存块。划不划算要拿搬运时间对比重算时间（计算框架见[CPU 卸载持平带宽](kv-cache-cpu-offload.md#搬回和重算各花多少)）。
- **写入是常态开销**：每写满一个 `chunk` 就往外存，无论将来是否有人复用，并与计算竞争主机侧带宽。
- **按整 `chunk` 匹配**：开头凑不满一个完整 `chunk` 时命中常为 `0`；未写满尾巴是否保存由外部包 `save_unfull_chunk` 与连接器 `discard_partial_chunks` 共同决定。
- **多一套四方版本矩阵**：vLLM、`vllm-ascend`、LMCache 与 LMCache-Ascend 插件各自发版，任一侧升级都可能导致外部键或布局失配。
- **不扩大显存块池**：在线显存块总数不变，想压缩在线显存须用[KV cache 量化](kv-cache-quantization.md)。

## 一次外部命中怎么算：按 chunk 取整

**LMCache 按固定长度的 `chunk`（连续 token 块）建立索引。** 两条请求共享的开头长度，不等于能省下的计算长度。 设 `chunk_size = 256` 且只存写满的整块（教学示意），请求 A、B 的提示词各 `600` 个位置，前 `500` 个位置完全一致：

$$\text{A 存入长度} = \left\lfloor \frac{600}{256} \right\rfloor \times 256 = 2 \times 256 = 512\text{ 个位置}$$

| 阶段（示意：`chunk = 256` 位置，仅存整块） | 区间与核对 | 结果 |
| --- | --- | --- |
| 请求 A 写入外部缓存 | $\lfloor 600 \div 256 \rfloor = 2$ 个整块，末尾 `88` 位凑不满不存 | 存入 **`512` 位** |
| 请求 B 第 `1` 个 chunk（第 `0–255` 位） | 与 A 逐字一致 | **命中**（`256` 位） |
| 请求 B 第 `2` 个 chunk（第 `256–511` 位） | 第 `500–511` 位已分叉，整块指纹不认 | **不命中** |
| 请求 B 最终外部命中 / 仍须自算 | 仅复用第 `1` 块 / $600 - 256$ | 命中 **`256` 位**，自算 **`344` 位** |

共享 `500` 个位置最终只省了 `256` 个：`chunk` 越大管理元数据越少但命中粒度越粗，`chunk` 越小则相反。另外三条边界同样关键：

- **全中仍留 `1` 个位置**：vLLM 自带 adapter 在外部命中等于请求总长时少报 `1` 位，留末词跑前向以取得采样 `logits`。
- **同请求重查与跨请求复用不同**：vLLM 自带 adapter 查询时只提交 `prompt_token_ids`，因此同一条请求被抢占后无法用它补回自己已生成的 Decode 段；但后续新请求若把上轮回答拼入新提示词（多轮对话），只要外部包开启了 `save_decode_cache` 存下该段，就能正常命中。
- **位置数折算字节数（`Qwen3-8B` 实算）**：以 `v0.34.0` 标准单缓存组模型 **`Qwen3-8B`**（`36` 层 **GQA**［分组查询注意力］、`8` 个 KV 头、头宽 `128`、**BF16**［16 位脑浮点，每数 `2 B`］）为例，每位置全模型占 `144 KiB`。命中 `1` 个 `chunk = 256` 位置对应全模型 **`36 MiB`** 显存写入量（张量并行 `TP = 4` 时每卡写入 **`9 MiB`**）。

## 交接边界：引擎管调度和显存，LMCache 管外部数据

**vLLM 引擎交出去的是「请求 token 序列 + 显存块槽位」，LMCache 交回来的是「从头起连续可提供的外部位置数」和「数据搬运完成」。** 存储介质、淘汰策略和键名拼接全部封装在外部包侧。

下图一次看清引擎与 `LMCacheConnectorV1` 的三个交接点、`use_native` 双路 adapter 分流，以及 昇腾由插件包自注册的架构边界：

```wiki-diagram
file: lmcache-fig-connector-boundary
```

一条请求穿过三个交接点：

1. **调度侧查询（`get_num_new_matched_tokens`）**：新请求或被抢占清零的请求排队时，调度器询问外部还能在本地命中之外多补多少位；拿到数后将其视作已算进度并照常借本地显存块。
2. **执行侧搬入与写回（`start_load_kv` / `wait_for_save`）**：前向开始前把命中块搬进显存，算完后把新写满的 `chunk` 交出去存。逐层模式下按层与计算交错，启用图捕获时要求分段图捕获（`piecewise` 录图）。
3. **请求结束收尾（`request_finished`）**：通知外部层，若有在途异步写入则暂缓把源显存块放回空闲池，防止覆写未落盘数据。

在 `v0.34.0` 昇腾栈上，不再由 `vllm-ascend` 仓内注册旧名 `LMCacheAscendConnector`：用户须安装外部 `LMCache-Ascend` 插件包并沿插件自己的注册入口接入；而上游 `LMCacheConnectorV1` 按 `use_native` 布尔键（默认 `false` 走外部 `lmcache` 包，显式 `true` 走 vLLM 自带 adapter）做实现分流，并已提供 `bind_connector_metadata` 对接延迟加载时序。

**登记缓存张量不等于启用远端显存直传。** `register_kv_caches` 只在外部引擎提供接口时转发张量。基线的 `LMCacheConnectorV1` 继承进程内访问声明，未开启核心的前瞻块哈希。接入投机解码时，不能假设草稿位置已有可复用哈希。

## 和 AscendStore 的 KV Pool 有什么不同

[KV Pool（AscendStore）](kv-pool.md) 同样插在 vLLM `KV connector` 上按内容识别前缀，两者最常被混淆。核心区别落在**代码归属、数据如何进显存与混合模型支持**：

| 对比维度 | LMCache | [KV Pool（AscendStore）](kv-pool.md) |
| --- | --- | --- |
| **实现归属** | 独立外部软件包，vLLM 只留插口与可选原生 adapter | 内置于 `vllm-ascend` 仓内，查询、起名与搬运全透明 |
| **存取粒度** | `chunk`，长度由 LMCache 自己的配置决定 | 段，由模型各缓存组块长的最小公倍数算出 |
| **进出显存方式** | 由所选 adapter 按 token 槽位地址拷贝中转 | 启动期直接向后端登记 KV 显存区间，存取仅交地址与长度 |
| **存储分层** | 主机内存、本地磁盘、远端存储各自独立开关配置 | 取决于所选后端（Mooncake / Memcache / Yuanrong） |
| **混合模型（HMA）** | 上游 `LMCacheConnectorV1` **未声明 `SupportsHMA`** | 声明 `SupportsHMA`，接入时不会关闭混合缓存管理器 |
| **键名规则** | 由外部 LMCache 软件包决定 | 模型末级目录名 + 并行编号 + 缓存组 + 状态种类 + 内容指纹（见[起名规则](kv-pool.md#池里一条记录叫什么名字)） |

与本机主机备份（[KV cache CPU offload](kv-cache-cpu-offload.md)）、抢占暂存（[Recompute CPU Offload](recompute-cpu-offload.md)）的区别见 [KV Pool 对照表](kv-pool.md#和抢占换出cpu-备份有什么不同)。同样接在 `KV connector` 上的还有 [UCM](ucm.md) 与 [PD 分离](pd-disaggregation.md)点对点连接器——它们共享插口定义但数据流不同，因此「PD 分离跑通」不代表「LMCache 外部前缀缓存可用」。此外，外部命中仅恢复已存状态；含滑动窗口注意力（SWA）的模型若窗口状态缺失，仍须核对是否走[SWA 有界回放](swa-bounded-replay.md)。

## 混合缓存组与 SupportsHMA 约束

单缓存组模型（如 `Qwen3-8B`、`Qwen3-30B-A3B`）可以直接使用 LMCache。混合缓存管理器（HMA）负责统一编排多种缓存组的块表。某些滑动窗口模型关掉 HMA 仍可启动，代价是缓存效率降低。含状态空间层（SSM）且必须使用 HMA 的混合模型，才会遇到下图的两条启动失败路径。

上半图说明 `chunk = 256` 时的整块失配。下半图只讨论必须使用 HMA、而 `LMCacheConnectorV1` 未实现 `SupportsHMA` 的组合。

```wiki-diagram
file: lmcache-specimen-hma
```

`LMCacheConnectorV1` 未声明 `SupportsHMA`。结果取决于模型是否强依赖混合缓存管理。

- **路径 1（未显式设置 HMA）**：vLLM 会告警并自动关闭 HMA。依赖 HMA 的混合状态空间模型（SSM）会抛出 `ValueError`。普通滑窗模型可继续运行，但可能损失性能。
- **路径 2（显式强制开启 HMA）**：连接器工厂在校验阶段直接抛 `ValueError: Connector LMCacheConnectorV1 does not support HMA`。

即便打通互斥，上游自带 adapter 还有两处结构限制：一是缓冲区按「每层 × 每位置」开槽，装不下不按位置逐格增长的[线性注意力](linear-attention.md)递推状态，也没有给稀疏 [MLA](mla.md)（多头潜变量注意力）的独立索引器缓存留位；二是 MLA 模型打开逐层模式会直接报 `layerwise MLA connector is not supported yet`。

关于双机 16 卡异构五组模型 `GLM-5.3-Flash`（`640` 块长、34 层 **KDA**［核增量线性注意力］与 12 层稀疏 MLA 潜向量）的外部缓存选型与存档方案，请查阅[GLM-5.3-Flash 分册五：跨实例共享缓存池](glm-5-3-flash-pd-and-offload.md#跨实例共享缓存池kv-pool-分卡存档与-ucm-混合状态演进)。

## 重试和下一轮对话能找回同一段历史吗

同一条请求被抢占后重新查询，自带适配器只传 `prompt_token_ids`，找不回这条请求刚生成的回答。下一轮对话则会把回答编入新的提示词。若外部包用 `save_decode_cache` 保存了生成段，这次就有机会命中。

可复用的长度仍取决于完整块的指纹。上例中两条输入共享前 500 个位置，但第二块还有 12 个位置不同，所以只省下 256 个位置的预填计算。在线显存块池并未变大。

## 检查插件入口和缓存命中范围

内置的 AscendStore 直连显存并声明 `SupportsHMA`。LMCache 需要另装配套的 `LMCache` 与 `LMCache-Ascend`。仓内没有 `LMCacheAscendConnector` 薄包装及注册名，请使用插件提供的入口。

| 症状 / 高频踩坑 | 真实根因与边界条件（`v0.34.0` 主基线） | 排查顺序与工程处置 |
| --- | --- | --- |
| **升级后启动报找不到 `LMCacheAscendConnector`** | `vllm-ascend` 已删除仓内薄包装模块与注册名，改由外部 `LMCache-Ascend` 插件自注册 | 安装与当前引擎配套的 `LMCache-Ascend` 插件，按插件最新文档配置连接器名与模块路径 |
| **同一个 `LMCacheConnectorV1` 行为与文档不符** | `use_native` 默认 `false` 调外部 `lmcache` 包 adapter，设为 `true` 才走 vLLM 仓内自带 adapter，两套实现行为独立 | 先确认 `kv_connector_extra_config.use_native` 取值，再对照对应侧源码核验参数 |
| **模型依赖混合缓存管理** | `LMCacheConnectorV1` 未声明 `SupportsHMA`。显式要求 HMA 会被拒绝，自动关闭 HMA 后也无法满足强依赖它的模型 | 按模型核对支持范围，考虑 [AscendStore KV Pool](kv-pool.md) 或 [UCM](ucm.md) |
| **MLA 模型开逐层模式启动抛 `ValueError`** | 上游自带 adapter 显式拒绝逐层 MLA（`layerwise MLA connector is not supported yet`），且远端序列化非 `naive` 亦报错 | MLA 场景关闭逐层或改用支持的后端路径；逐层模式同时确认未强制禁用 piecewise 录图 |
| **独立进程 `LMCacheMPConnector` 多缓存组抛 `RuntimeError`** | 拿到不止一个缓存组块号时报错并提示加 `--disable-hybrid-kv-cache-manager` | 仅用于单缓存组同构模型，或多组模型切用原生支持 HMA 的连接器 |
| **四方版本错配导致冷启动不报错但零命中或乱码** | `vLLM`、`vllm-ascend`、`LMCache`、`LMCache-Ascend` 各自发版，键格式或张量布局变更会导致旧缓存不可读 | 四方版本成套锁定；验收时须在重启清本地显存后实测外部命中与输出一致性 |

## 对照源码

### 怎么开与三方边界

`vllm-ascend` 仓内已移除 `LMCacheAscendConnector` 注册，部署文档指引改用外部 `LMCache-Ascend` 插件包注册[S1][C2]；上游 `LMCacheConnectorV1` 入口如下（`use_native` 默认 `false` 走外部 `lmcache` 包，显式 `true` 切至 vLLM 自带 adapter）[C11]：

```bash
--kv-transfer-config '{
  "kv_connector": "LMCacheConnectorV1",
  "kv_role": "kv_both",
  "kv_connector_extra_config": {"use_native": false}
}'
```

### 源码位置与口径边界

- **上游连接器与交接点（`v0.34.0`）**：`LMCacheConnectorV1` 的 `use_native` 分流、`requires_piecewise_for_cudagraph` 逐层录图约束、`bind_connector_metadata`、执行侧 `start_load_kv` / `wait_for_save` 和调度侧 `get_num_new_matched_tokens` / `update_state_after_alloc` / `request_finished` 见 `lmcache_connector.py`[C3]；独立进程版 `LMCacheMPConnector` 见 `lmcache_mp_connector.py`[C10]，多组检查见[C13]。缓存访问与前瞻哈希默认值见[C12]。`main` 的 `shutdown()` 暂不转发给外部引擎，避免跨线程关闭 ZeroMQ 套接字引起进程中止，见上表的生命周期一行。
- **自带 adapter 规则与 HMA 互斥**：`discard_partial_chunks` 与中间 prefill 步向下取整见 `vllm_v1_adapter.py`[C4][C6]；缓冲形状、远端序列化 `naive` 与逐层 MLA 报错见同文件 `_init_lmcache_engine`[C5]；仅提交 `prompt_token_ids` 查询与全中减一见同文件 `get_num_new_matched_tokens`[C7]；未继承 `SupportsHMA` 自动关 HMA 与显式开启报 `ValueError` 见 `vllm.py`[C8] 与 `factory.py`[C9]。
- **口径与待核项**：`chunk = 256`、`600` 位共享 `500` 位算例为教学设定[A]；`512` 存入、`256` 命中、`344` 自算与 `Qwen3-8B` 单 chunk `36 MiB`（`TP=4` 每卡 `9 MiB`）由模型维度与取整规则推出[D]；HMA 双路死锁与重查补不回同请求生成段由源码控制流归纳[I]。待核：外部 `lmcache` 与 `lmcache-ascend` 包内部默认 `chunk_size`、淘汰策略、多卡去重及昇腾实机吞吐/延迟收益须在锁定引擎、插件与缓存库版本后实测验证。
