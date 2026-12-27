---
id: expert-placement-path-0a04e2307bf9
title: expert_placement_path
type: param
origin: seed
evidence: C
summary: >-
  v0.34.0 起在 additional_config.eplb_config 下新增的专家摆放快照路径（str | None，默认 None，须以 .json 结尾）；在 mode="dynamic" 下自动原子导出全局峰均比最低的最优摆放，在 mode="static" 下作为必填输入快照驱动静态落位。
aliases:
  - eplb_config.expert_placement_path
  - EplbConfig.expert_placement_path
  - additional_config.eplb_config.expert_placement_path
  - 专家摆放快照路径
relations:
  - to: eplb
    kind: builds-on
    note: 专家并行负载均衡（EPLB）的负载统计与物理槽位重排机制在那一页讲
  - to: stair-config-cca9e594a052
    kind: builds-on
    note: 动态校准阶段使用 STAIR 策略产出更优重排，再经本路径导出最优快照供静态部署复用
  - to: ascend-config-system
    kind: builds-on
    note: 路径合法性由 validate_expert_placement_path 在平台层与 EplbConfig 校验器双重核验
verified:
  - releases/v0.30.0
updated: '2026-12-06'
legacyAnchors:
  一句话: 用途与配置入口
  为什么存在: 导出与导入双语义及快照结构
  开了的代价: 生产边界与防坑速查表
sources:
  - >-
    vllm-ascend@d99459164dddfb6115d7ec6b07fe476a77706a92:vllm_ascend/ascend_config.py#L298
  - 'vllm-ascend@d9945916:vllm_ascend/ascend_config.py#L279-L309'
  - 'vllm-ascend@d9945916:vllm_ascend/platform.py#L1386-L1404'
  - 'vllm-ascend@d9945916:vllm_ascend/worker/v2/eplb.py#L85-L190'
  - >-
    vllm-ascend@d9945916:docs/source/user_guide/configuration/additional_config.md#L190-L207
  - >-
    vllm-ascend@d9945916:docs/source/user_guide/feature_guide/expert_parallelism_load_balancer.md#L40-L50
  - >-
    vllm-ascend@d9945916:docs/source/user_guide/feature_guide/expert_parallelism_load_balancer.md#L154-L166
  - >-
    vllm-ascend@d9945916:docs/source/user_guide/feature_guide/expert_parallelism_load_balancer.md#L228-L240
rawSources:
  - >-
    raw/sha256-27988ca52516dabf271f55525313e11df905a8c42523db21dc3d7e8476f6f8e9.md
---
## 用途与配置入口

`eplb_config.expert_placement_path` 指定全局 Rank 0 宿主机上的 **EPLB 专家摆放快照 `.json` 文件路径**，用来打通“动态跑流量找最优摆放 → 线上静态零迁移复用”的闭环。

它是自 `v0.34.0` 起新增的 `additional_config.eplb_config` 子键（默认 `None`，`v0.30.0` 与 `v0.32.0rc` 尚无此字段）。它的读写方向由同级的 [`eplb_config.mode`](mode-11ac6282423a.md) 决定：

```bash
# 阶段一（校准导出，Atlas A3 / 950 示例；Atlas A2 须将 num_redundant_experts 设为 0）
vllm serve Qwen/Qwen3-30B-A3B \
  --tensor-parallel-size 8 \
  --enable-expert-parallel \
  --enable-eplb \
  --eplb-config '{"num_redundant_experts":16}' \
  --additional-config '{"eplb_config":{"expert_placement_path":"/data/eplb/placement.json"}}'

# 阶段二（静态导入，与阶段一保持一致的拓扑与冗余专家配置）
vllm serve Qwen/Qwen3-30B-A3B \
  --tensor-parallel-size 8 \
  --enable-expert-parallel \
  --enable-eplb \
  --eplb-config '{"num_redundant_experts":16}' \
  --additional-config '{"eplb_config":{"mode":"static","expert_placement_path":"/data/eplb/placement.json"}}'
```

两种用法都强制要求同时开启 `--enable-eplb` 并关闭弹性 EP。需要特别留意硬件边界：**Atlas A2 不支持冗余专家，`num_redundant_experts` 必须设为 `0`**；非零 `num_redundant_experts`（并满足 `(num_experts + num_redundant_experts) % ep_size == 0`）仅适用于 Atlas A3 或 Ascend 950。

## 事实表

| 项 | 值 | 意味着什么 |
| --- | --- | --- |
| 配置入口 | `--additional-config '{"eplb_config":{"expert_placement_path":"/path/to/file.json"}}'` | 类型 `str \| None`，默认 `None`；去首尾空白后必须是指向非目录的 `.json` 文件名（不能仅为 `".json"`） |
| 生效前提 | 必须开启 `--enable-eplb` 且关闭弹性 EP | 未开启 `--enable-eplb` 时配置非空路径会在平台校验期直接抛 `ValueError` |
| 冗余专家硬件边界 | Atlas A2 须设 `num_redundant_experts=0`；Atlas A3 / 950 支持非零且总专家槽位数必须能被 EP 规模整除 | A2 不支持冗余专家槽位，导出与导入快照中的 `num_redundant_experts` 在 A2 上必须为 `0` |
| `mode="dynamic"` 行为 | 在全局 Rank 0 宿主机自动原子导出最优已提交摆放 | 仅当某次重排后的已提交布局在下次重排前测得严格更低的全模型 Rank 峰均负载比时才落盘更新 |
| `mode="static"` 行为 | 必填输入路径；全局 Rank 0 读取并沿 PP/EP 组广播 | 校验 `version: 1`、EP 规模、逻辑/冗余专家数与全模型 MoE 层数后直接按物理槽位加载权重 |
| 多机多节点定位 | 仅全局 Rank 0 的宿主机读/写该文件 | 其余 Rank 不直接访问本地磁盘，导入阶段由 Rank 0 经 CPU 通信组广播快照内容 |
| 流水线与投机支持 | 支持 `pipeline_parallel_size > 1`（按 PP 阶段切层）与启用 EPLB 的 MoE 草稿 | 导出与导入均可包含可选 `draft` 分区 |
| 版本可用性 | `v0.34.0` 起引入（`main` 延续） | `v0.30.0`（及 `v0.32.0rc` MRv1 回退）传此键报错，`v0.32.0rc` 默认 MRv2 下对不支持键告警并过滤忽略（旧版使用独立 `expert_map_path` / `expert_map_record_path`） |

## 导出与导入双语义及快照结构

1. **动态导出触发条件（`mode="dynamic"`）**：
   - 第一次专家重排之前，EPLB 先观测初始摆放的每步 Rank 负载峰均比（peak-to-mean ratio）作为基线，此时**不会立刻写盘**。
   - 之后在每次准备触发下一轮重排前，系统评估上一轮已提交摆放在真实推理窗口内的全模型 Rank 峰均比；只有当它**严格低于历史最佳值**时，才在全局 Rank 0 宿主机上以原子写方式（先写临时文件再原子替换，避免进程中断留下残缺 JSON）更新 `expert_placement_path`。
   - 这意味着跑满至少**两轮重排间隔**只是写出快照的**必要前提**——还须上一轮已提交摆法的实测峰均比严格优于历史基线，才会真正生成或更新快照文件。同时动态导出要求每个 PP 阶段有且仅有一个覆盖全部 Worker Rank 的 EP 组。
2. **静态导入与快照格式（`mode="static"`）**：
   - 快照 JSON 需包含 `version: 1`、`ep_size`、`target`（含 `num_logical_experts`、`num_redundant_experts`、`physical_to_logical_map`）以及可选的 `draft` 条目。
   - 全局 Rank 0 读取文件后沿 PP 与 EP 的 CPU 通信组广播，每个 Rank 在加载检查点权重前独立核对拓扑与层数一致性，多 PP 阶段时按本阶段负责的 MoE 层自动切片；若存在支持 EPLB 的 MoE 草稿模型，须在目标模型绑定快照后再从同份快照的 `draft` 分区落位。

## 生产边界与防坑速查表

| 危害等级 | 触发条件 | 实际后果 | 应对方式 |
| --- | --- | --- | --- |
| 静默无输出（常见误解） | 动态校准只跑了几十秒、还没经历至少两轮 EPLB 重排就停服，或虽跑满两轮但新布局峰均比未严格优于基线 | 第一轮重排前只记录基线不写盘，两轮间隔仅为必要前提；未出现严格更低峰均比时目标路径**不会生成文件** | 校准运行至少覆盖两个重排周期，并使用贴近生产分布的真实流量 |
| 运行期报错 | 在多机集群中把静态快照只放在非 Rank 0 节点、`static` 模式下 Rank 0 无法读取快照或 `dynamic` 导出时 Rank 0 父目录不可写，或在 Atlas A2 上直接导入含非零 `num_redundant_experts` 的 A3/950 快照 | 仅全局 Rank 0 访问磁盘：`static` 需可读快照、`dynamic` 需可写父目录；权限/路径错误或 A2 冗余专家拓扑不合法都会导致加载或导出失败 | `static` 确保快照在全局 Rank 0 可读（或挂共享存储），`dynamic` 确保全局 Rank 0 父目录可写；Atlas A2 固定 `num_redundant_experts=0` 且只导入匹配快照 |
| 启动期硬拦截 | 路径不以 `.json` 结尾、仅写 `".json"`、指向已存在目录，或传入非字符串 | `validate_expert_placement_path` 在平台层与 `EplbConfig` 双重抛 `ValueError` | 传入完整 `.json` 文件路径（例如 `/data/eplb/placement.json`） |
| 启动期硬拦截 | 配了 `expert_placement_path` 但未传 `--enable-eplb`，或设为 `mode="static"` 却漏传本路径 | 平台层直接抛 `ValueError` | 始终与 `--enable-eplb` 配套使用；静态模式下必填本路径 |
| 版本迁移踩坑 | 沿用 `v0.30.0` 旧脚本里的 `expert_map_path` / `expert_map_record_path` 升到 `v0.34.0+` | 平台层把旧键按不支持字段过滤并告警，不会执行预期的导出或静态导入 | 升级至 `v0.34.0+` 后改用 `mode` + `expert_placement_path` |

## 对照源码

- **路径校验与字段定义**：`validate_expert_placement_path` 与 `EplbConfig.expert_placement_path: str | None = None` 见 `ascend_config.py#L279-L309` [C1][C2]。
- **平台层门禁**：`expert_placement_path` 依赖 `--enable-eplb`、静态模式必填与弹性 EP 冲突检查见 `platform.py#L1386-L1404` [C3]。
- **Worker 动态导出挂钩与静态广播加载**：`enable_placement_export` 与 `read_static_placement_snapshot` / `slice_static_role_rows` 见 `worker/v2/eplb.py#L85-L190` [C4]。
- **官方文档**：`additional_config.md#L190-L207` [S5] 与 `expert_parallelism_load_balancer.md#L40-L50, #L154-L166, #L228-L240`（含 Atlas A2 `num_redundant_experts=0` 约束与导出/导入规则）[S6][S7][S8]。
- **待核**：尚缺本工作区多机集群实测动态导出快照后再静态导入的端到端延迟收益对照 [D][!]。

## 参数定义（自动生成）

> 此节由参数扫描结果生成；静态定义不保证运行时最终值。

| 项 | 静态记录 |
| --- | --- |
| 标识 | `additional_config["eplb_config"]["expert_placement_path"]` |
| 所属类 | `EplbConfig` |
| 类型 | `str \| None` |
| 默认表达式 | `None` |
| 定义 | `vllm_ascend/ascend_config.py:298` [C1] |
| 版本 | main · d99459164dddfb6115d7ec6b07fe476a77706a92 |

字段注释：

源码未提供字段注释。

约束线索（须结合 validator 的控制流核对，不作为独立运行时保证）：

````python
if self.expert_placement_path is not None:
    self.expert_placement_path = validate_expert_placement_path(self.expert_placement_path)
elif self.mode == 'static':
    raise ValueError('Static EPLB requires eplb_config.expert_placement_path')
````

## 版本谱系

范围限定为 `vllm_ascend/ascend_config.py` 中的 `EplbConfig.expert_placement_path` 字段定义。定义存在不等于配置可写或运行时可用；行为条件见本页正文。未核定字段的精确引入／移除提交，不以同名文本的历史代替。

| 版本 | 定义是否存在 | 固定提交 |
| --- | --- | --- |
| main | 有 | `d9945916` |
| releases/v0.30.0 | 无 | `c09d3e20` |
| releases/v0.32.0rc | 无 | `8b228fa5` |
| releases/v0.34.0 | 有 | `4fdaeb39` |
