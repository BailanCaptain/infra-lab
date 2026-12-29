import {
  type CouplingCheckInput,
  type CouplingRule,
  DEFAULT_RULE_VERSION,
  isV034OrMain,
  isVersionSupported,
  type MutationValue,
  type RuleMatch,
  type RuleVersion,
  VERIFIED_COMMITS,
} from "./types";

const MOONCAKE_NON_LAYERWISE_CONNECTORS = new Set([
  "MooncakeConnector",
  "MooncakeConnectorV1",
  "MooncakeConnectorV2",
]);

function isAnyMooncakeConnector(connector: string | undefined): boolean {
  if (!connector) return false;
  return MOONCAKE_NON_LAYERWISE_CONNECTORS.has(connector) || connector === "MooncakeLayerwiseConnector";
}

export const domain4Rules: readonly CouplingRule[] = [
  {
    id: "d4-ulysses-ring-no-runtime-flags",
    domain: "cp-pd",
    title: "Ulysses / Ring CP 在 vllm / vllm-ascend 中无对应运行时参数",
    judgment: "warn",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:docs/source/user_guide/feature_guide/context_parallel.md#L22-L63`,
    ],
    description:
      "Ulysses 与 Ring Attention 仅作为架构对比概念（vllm 与 vllm-ascend 中无对应运行时开关）；昇腾通过 PCP + DCP 实现上下文并行。",
    rationale: "避免尝试配置并不存在的 Ulysses/Ring CP 命令行参数。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (input.cpRoute !== "ulysses" && input.cpRoute !== "ring") return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message: `CP 路线 '${input.cpRoute}' 在 vllm / vllm-ascend 中没有运行时参数；昇腾通过 PCP + DCP 实现上下文并行。`,
      };
    },
  },
  {
    id: "d4-pcp-full-cudagraph-unsupported",
    domain: "cp-pd",
    title: "PCP > 1 不支持 FULL CUDAGraph 模式",
    judgment: "error",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:docs/source/user_guide/feature_guide/context_parallel.md#L24-L28`,
    ],
    description: "context_parallel.md 明确说明 PCP > 1 时不支持 FULL cudagraph 模式。",
    rationale: "PCP 图捕获仅与部分 ACLGraph 模式兼容。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      const pcp = input.pcpSize ?? 1;
      if (pcp <= 1 || input.cudagraphMode !== "FULL") return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message: `PCP=${pcp} > 1 时不支持 cudagraph_mode=FULL。`,
        remediation: "在 PCP > 1 场景改用 PIECEWISE 或 FULL_DECODE_ONLY。",
      };
    },
  },
  {
    id: "d4-pcp-dcp-sizing",
    domain: "cp-pd",
    title: "PCP + DCP 分组尺寸与 GQA/SFA 整除约束",
    judgment: "error",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm@${VERIFIED_COMMITS.vllmV034}:vllm/config/parallel.py#L635-L648`,
      `vllm@${VERIFIED_COMMITS.vllmV034}:vllm/config/model.py#L1598-L1627`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/platform.py#L2466-L2487`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/platform.py#L2540-L2561`,
    ],
    description:
      "强制校验：pcp==1 时 tp%dcp==0；pcp>1 时 dcp ∈ {1, pcp, tp*pcp}；GQA/MQA 下 pcp>1 且 dcp>1 时 pcp==dcp 及 KV 头整除；SFA 副本索引器下 dcp ∈ {pcp, tp*pcp}。",
    rationale: "Prefill 与 Decode 间 KV Cache 交织布局要求 PCP / DCP / TP / KV 头满足整除匹配。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      const tp = Math.max(1, input.tpSize ?? 1);
      const pcp = Math.max(1, input.pcpSize ?? 1);
      const dcp = Math.max(1, input.dcpSize ?? 1);
      const errors: string[] = [];

      if (pcp === 1 && dcp > 1) {
        if (dcp > tp) {
          errors.push(`pcp=1 时 dcp (${dcp}) 不能大于 tp (${tp}) 且 tp (${tp}) 必须能被 dcp (${dcp}) 整除`);
        } else if (tp % dcp !== 0) {
          errors.push(`pcp=1 时 tp (${tp}) 必须能被 dcp (${dcp}) 整除`);
        }
      }
      if (pcp > 1 && dcp !== 1 && dcp !== pcp && dcp !== tp * pcp) {
        errors.push(`pcp=${pcp} > 1 时 dcp (${dcp}) 必须属于 {1, ${pcp}, ${tp * pcp}}`);
      }

      if ((tp > 1 || pcp > 1 || dcp > 1) && input.numAttentionHeads !== undefined) {
        if (input.numAttentionHeads <= 0) {
          errors.push(`要求 num_attention_heads > 0（当前 ${input.numAttentionHeads}）`);
        } else if (input.numAttentionHeads % tp !== 0) {
          errors.push(`要求 num_attention_heads (${input.numAttentionHeads}) 能被 tp (${tp}) 整除`);
        }
      }

      const isGqaMqa = !input.useMla;
      if (isGqaMqa && !input.usesSfaSparse && dcp > 1 && version !== "rfork") {
        errors.push(
          `GQA/MQA 模型在 ${version} 暂不支持 DCP > 1（vllm_ascend/platform.py::_validate_target_dcp_config 仅允许 MLA / SFA 开启 DCP，当前 dcp=${dcp}）`,
        );
      }
      if (isGqaMqa && (tp > 1 || pcp > 1 || dcp > 1) && input.numKvHeads !== undefined) {
        if (input.numKvHeads <= 0) {
          errors.push(`GQA/MQA 要求 total_num_kv_heads > 0（当前 ${input.numKvHeads}）`);
        } else {
          const kvHeadDivisible =
            input.numKvHeads >= tp ? input.numKvHeads % tp === 0 : tp % input.numKvHeads === 0;
          if (!kvHeadDivisible) {
            errors.push(
              input.numKvHeads >= tp
                ? `GQA/MQA 要求 total_num_kv_heads (${input.numKvHeads}) 能被 tp (${tp}) 整除`
                : `GQA/MQA 要求 tp (${tp}) 能被 total_num_kv_heads (${input.numKvHeads}) 整除`,
            );
          } else if (dcp > 1 && version === "rfork") {
            if (tp <= input.numKvHeads) {
              errors.push(`GQA/MQA 开启 dcp>1 时要求 tp (${tp}) > total_num_kv_heads (${input.numKvHeads})`);
            } else {
              const kvReplication = Math.floor(tp / input.numKvHeads);
              if (dcp > kvReplication) {
                errors.push(`GQA/MQA 要求 dcp (${dcp}) <= tp // total_num_kv_heads (${kvReplication})`);
              } else if (kvReplication % dcp !== 0) {
                errors.push(`GQA/MQA 要求 (tp // total_num_kv_heads = ${kvReplication}) % dcp (${dcp}) == 0`);
              }
            }
          }
          if (input.numAttentionHeads !== undefined && input.numAttentionHeads > 0) {
            if (input.numAttentionHeads % input.numKvHeads !== 0) {
              errors.push(
                `GQA/MQA 要求 num_heads (${input.numAttentionHeads}) 能被 num_kv_heads (${input.numKvHeads}) 整除`,
              );
            } else if (dcp > 1 && version === "rfork") {
              const groupSize = Math.floor(input.numAttentionHeads / input.numKvHeads);
              if (groupSize % dcp !== 0) {
                errors.push(`GQA/MQA 要求 (num_heads / num_kv_heads = ${groupSize}) % dcp (${dcp}) == 0`);
              }
            }
          }
        }
      }
      if (isGqaMqa && dcp > 1 && pcp > 1 && pcp !== dcp && version === "rfork") {
        errors.push(`GQA/MQA 开启 PCP+DCP 时要求 pcp (${pcp}) == dcp (${dcp})`);
      }

      if (input.sfaDcpReplicatedIndexer) {
        if (version === "rfork") {
          if (dcp !== tp) {
            errors.push(`rfork SFA 副本索引器要求 dcp (${dcp}) == tp (${tp})`);
          }
          if (input.hardwareFamily === "A5") {
            errors.push("rfork SFA DCP（副本索引器）不支持 A5");
          }
        } else if (dcp !== pcp && dcp !== tp * pcp) {
          errors.push(`SFA 副本索引器要求 dcp (${dcp}) 属于 {${pcp}, ${tp * pcp}}`);
        }
      }

      if (errors.length === 0) return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message: `ValueError / AssertionError: PCP/DCP 分组尺寸非法：${errors.join("；")}。`,
        remediation:
          "满足 pcp=1 时 tp % dcp == 0；GQA/MQA 下确保 tp > num_kv_heads 且 (tp // num_kv_heads) % dcp == 0、(num_heads / num_kv_heads) % dcp == 0；SFA 副本索引器下确保 dcp ∈ {pcp, tp * pcp}。",
      };
    },
  },
  {
    id: "d4-kv-connector-missing-kv-role",
    domain: "cp-pd",
    title: "配置 kv_connector 时缺少或传入非法 kv_role",
    judgment: "error",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main", "rfork"],
    sources: [`vllm@${VERIFIED_COMMITS.vllmV034}:vllm/config/kv_transfer.py#L135-L145`],
    description:
      'vLLM KVTransferConfig 使用严格区分大小写的 Literal["kv_producer", "kv_consumer", "kv_both"]（L130-L134 非法值校验），且在设置 kv_connector 而 kv_role 为 None 时抛 ValueError（L136-L140）。',
    rationale:
      "KV 传输连接器依赖显式且精确小写的实例角色初始化发送或接收缓冲区，框架不会自动猜测角色或忽略大小写。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (!input.kvConnector) return null;
      if (input.kvRole === undefined) {
        return {
          ruleId: this.id,
          domain: this.domain,
          title: this.title,
          version,
          judgment: this.judgment,
          evidenceLevel: this.evidenceLevel,
          sources: this.sources,
          message: `ValueError: 已配置 kv_connector='${input.kvConnector}' 但未指定 kv_role（kv_role=None 时 KVTransferConfig 直接报错）。`,
          remediation:
            '在 --kv-transfer-config 中显式补充 kv_role：Prefill 实例设为 "kv_producer"，Decode 实例设为 "kv_consumer"，混部实例设为 "kv_both"。',
        };
      }
      if (input.kvRole !== "kv_producer" && input.kvRole !== "kv_consumer" && input.kvRole !== "kv_both") {
        return {
          ruleId: this.id,
          domain: this.domain,
          title: this.title,
          version,
          judgment: this.judgment,
          evidenceLevel: this.evidenceLevel,
          sources: this.sources,
          message: `ValueError: kv_role='${String(input.kvRole)}' 非法（vLLM KVTransferConfig 严格区分大小写，仅接受 "kv_producer"、"kv_consumer" 或 "kv_both"）。`,
          remediation:
            '将 --kv-transfer-config 中的 kv_role 改为严格小写的 "kv_producer"、"kv_consumer" 或 "kv_both"。',
        };
      }
      return null;
    },
  },
  {
    id: "d4-mooncake-decode-pp-eq-1",
    domain: "cp-pd",
    title: "MooncakeConnector 要求 D 节点 PP == 1",
    judgment: "error",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake_connector.py#L2287-L2288`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:docs/source/user_guide/feature_guide/pipeline_parallel.md#L420`,
    ],
    description: "MooncakeConnector / MooncakeConnectorV1 断言 decode_parallel_config['pp_size'] == 1。",
    rationale: "跨引擎 KV 拉取映射不支持 Decode 消费端开启多阶段 PP。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (!isAnyMooncakeConnector(input.kvConnector)) return null;
      const pp = input.ppSize ?? 1;
      if (input.kvRole !== "kv_consumer" || pp <= 1) return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message: `AssertionError: ${input.kvConnector} 要求 D 节点（kv_consumer）PP == 1（当前 PP=${pp}）。`,
        remediation: "在 Decode 节点上设置 --pipeline-parallel-size 1。",
      };
    },
  },
  {
    id: "d4-mooncake-decode-pcp-eq-1",
    domain: "cp-pd",
    title: "MooncakeConnector 要求 D 节点 PCP == 1",
    judgment: "error",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake_connector.py#L2193-L2197`,
    ],
    description: "当 kv_role == 'kv_consumer' 且 pcp_size > 1 时，MooncakeConnector 直接抛 ValueError。",
    rationale: "Mooncake 仅在 Prefill 端（kv_producer）支持 PCP。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (!isAnyMooncakeConnector(input.kvConnector)) return null;
      const pcp = input.pcpSize ?? 1;
      if (input.kvRole !== "kv_consumer" || pcp <= 1) return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message: `ValueError: ${input.kvConnector} 仅在 P 节点支持 PCP，D 节点 PCP 必须为 1（当前 PCP=${pcp}）。`,
      };
    },
  },
  {
    id: "d4-mooncake-pp-pcp-mutex",
    domain: "cp-pd",
    title: "MooncakeConnector 禁止同时开启 PP > 1 与 PCP > 1",
    judgment: "error",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake_connector.py#L2186`,
    ],
    description: "MooncakeConnector 断言 not (pp_size > 1 and pcp_size > 1)。",
    rationale: "MooncakeConnector 尚未实现 PP 与 PCP 联合 rank 映射。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (!isAnyMooncakeConnector(input.kvConnector)) return null;
      const pp = input.ppSize ?? 1;
      const pcp = input.pcpSize ?? 1;
      if (pp <= 1 || pcp <= 1) return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message: `AssertionError: ${input.kvConnector} 不能同时启用 PP（${pp} > 1）与 PCP（${pcp} > 1）。`,
      };
    },
  },
  {
    id: "d4-mooncake-tp-p-divisible-tp-d",
    domain: "cp-pd",
    title: "MooncakeConnector 及非 MLA KV 传输要求 TP_P % TP_D == 0",
    judgment: "error",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L954-L958`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake_connector.py#L1234-L1235`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake_connector.py#L3766-L3769`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake_connector.py#L4277`,
    ],
    description:
      "MooncakeConnector 以及非 MLA 模型上的 AscendStoreConnector 均要求 prefill_tp_size % decode_tp_size == 0（AscendConfig 在非 MLA KV 传输初始化时直接断言 prefill_tp_size % decode_tp_size == 0）。",
    rationale:
      "KV Cache 头切片拉取与异构 sub-TP All-to-All 重排要求每个 Decode TP rank 整除映射到若干 Prefill TP rank。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      const mooncake = isAnyMooncakeConnector(input.kvConnector);
      const nonMlaAscendStore =
        isV034OrMain(version) && input.kvConnector === "AscendStoreConnector" && !input.useMla;
      if (!mooncake && !nonMlaAscendStore) return null;
      if (input.prefillTpSize === undefined || input.decodeTpSize === undefined) return null;
      if (input.prefillTpSize % input.decodeTpSize === 0) return null;
      const label = nonMlaAscendStore ? "非 MLA 模型下 AscendStoreConnector" : `${input.kvConnector}`;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message: `AssertionError: ${label} 要求 TP_P (${input.prefillTpSize}) % TP_D (${input.decodeTpSize}) == 0。`,
        remediation: "将 TP_P 调整为 TP_D 的整数倍。",
      };
    },
  },
  {
    id: "d4-mooncake-v1-kv-both-forbidden",
    domain: "cp-pd",
    title: "MooncakeConnectorV1 禁止使用 kv_role='kv_both'",
    judgment: "error",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/platform.py#L1523-L1535`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/platform.py#L1594-L1606`,
    ],
    description:
      "NPUPlatform 显式拦截 MooncakeConnector / MooncakeConnectorV1 配置 kv_role='kv_both'，启动期直接抛 ValueError。",
    rationale: "MooncakeConnectorV1 仅实现分离式 P2P 发送（kv_producer）或接收（kv_consumer）握手。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (
        (input.kvConnector !== "MooncakeConnector" && input.kvConnector !== "MooncakeConnectorV1") ||
        input.kvRole !== "kv_both"
      ) {
        return null;
      }
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message: `ValueError: ${input.kvConnector} 不支持 kv_role='kv_both'（仅支持 'kv_producer' 或 'kv_consumer'）。`,
        remediation:
          "将 kv_role 设为 'kv_producer'（P 节点）或 'kv_consumer'（D 节点），或改用支持池化双向读写的连接器。",
      };
    },
  },
  {
    id: "d4-mooncake-gqa-c8-forbidden",
    domain: "cp-pd",
    title: "MooncakeConnector + GQA 禁止直接开 C8 KV 量化（请改用 MooncakeLayerwiseConnector）",
    judgment: "error",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L1153-L1177`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/utils.py#L1704`,
    ],
    description:
      "GQA 模型使用 MooncakeConnector / V1 / V2 并开启 enable_c8_quant=True 时直接抛 ValueError（P 端存 BF16 而 D 端分配 INT8）；必须改用 MooncakeLayerwiseConnector 或关闭 C8。",
    rationale: "普通 Mooncake P2P 传输未经逐层量化转换，会把 BF16 字节误当 INT8 读取。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (!input.kvConnector || !MOONCAKE_NON_LAYERWISE_CONNECTORS.has(input.kvConnector)) return null;
      const isMha =
        input.numAttentionHeads !== undefined &&
        input.numKvHeads !== undefined &&
        input.numAttentionHeads === input.numKvHeads;
      const isGqa = !input.useMla && !input.usesSfaSparse && !isMha;
      if (!isGqa || !input.enableC8Quant) return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message: `ValueError: ${input.kvConnector} 不支持在 GQA 模型上开启 C8 KV Cache 量化。`,
        remediation: "改用 MooncakeLayerwiseConnector，或关闭 C8 KV Cache 量化。",
      };
    },
  },
  {
    id: "d4-recompute-scheduler-p-node-disable",
    domain: "cp-pd",
    title: "P 节点上 recompute_scheduler_enable 会被静默关闭",
    judgment: "silent-rewrite",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/platform.py#L1458-L1471`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/platform.py#L1525-L1542`,
    ],
    description:
      "在 P 节点（kv_role='kv_producer'）开启 recompute_scheduler_enable=True 时，NPUPlatform 打印告警并静默改写为 False。",
    rationale: "重计算调度仅对处理 KV 抢占与重算的 Decode 节点有意义。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (!input.recomputeSchedulerEnable || input.kvRole !== "kv_producer") return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message: "P 节点（kv_producer）上的 recompute_scheduler_enable=True 会被静默关闭为 False。",
        effectiveMutation: { recomputeSchedulerEnable: false },
      };
    },
  },
  {
    id: "d4-recompute-scheduler-non-d-node-error",
    domain: "cp-pd",
    title: "非 PD 分离或 kv_both 实例禁止开启 recompute_scheduler_enable",
    judgment: "error",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/platform.py#L1472-L1484`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/platform.py#L1543-L1555`,
    ],
    description:
      "未配置 kv_transfer_config 或 kv_role='kv_both'（PD 混部）时开启 recompute_scheduler_enable=True，NPUPlatform 直接抛 ValueError。",
    rationale: "RecomputeSchedulerConfig 仅限 PD 分离架构的 D 节点（kv_consumer）使用。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (!input.recomputeSchedulerEnable) return null;
      if (input.kvRole === "kv_consumer" || input.kvRole === "kv_producer") return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message: `ValueError: recompute_scheduler_enable 仅支持 PD 分离的 D 节点（kv_role='kv_consumer'），当前 kv_role=${input.kvRole ?? "None"}。`,
      };
    },
  },
  {
    id: "d4-finegrained-tp-requires-recompute",
    domain: "cp-pd",
    title: "图模式 finegrained_tp_config 要求开启 recompute_scheduler_enable=True 与 PreemptOffloadConnector",
    judgment: "error",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L902-L907`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L1491-L1502`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/platform.py#L1489-L1497`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L920-L925`,
      `rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/ascend_config.py#L164-L173`,
    ],
    description:
      "开启图模式 finegrained_tp_config（社区版本 oproj/mlp/shared_expert/gproj > 1 或 Kimi-K3.1 下 qkv_iproj > 1；rfork 中 oproj/embedding > 0）时，要求启用 recompute_scheduler_enable=True 且在 PD D 节点挂载 PreemptOffloadConnector。",
    rationale:
      "图模式细粒度 TP 依赖重计算调度器与抢占卸载连接器维持 Decode 节点的纯解码步形态，避免跨 DP 集合通信死锁。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      const oproj = input.oprojTensorParallelSize ?? 0;
      const mlp = input.mlpTensorParallelSize ?? 0;
      const embed = input.embeddingTensorParallelSize ?? 0;
      const sharedTp = input.sharedExpertTensorParallelSize ?? 0;
      const gprojTp = input.gprojTensorParallelSize ?? 0;
      const qkvTp = input.qkvIprojTensorParallelSize ?? 0;
      const kimiKdaQkv = qkvTp > 1 && input.modelType === "kimi_k31";
      const triggered =
        version === "rfork"
          ? oproj > 0 || embed > 0
          : oproj > 1 || mlp > 1 || sharedTp > 1 || gprojTp > 1 || kimiKdaQkv;
      if (!triggered) return null;
      if (version === "rfork") {
        if (input.recomputeSchedulerEnable) return null;
        return {
          ruleId: this.id,
          domain: this.domain,
          title: this.title,
          version,
          judgment: this.judgment,
          evidenceLevel: this.evidenceLevel,
          sources: [`rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/ascend_config.py#L164-L173`],
          message:
            "AssertionError: finegrained_tp_config（oproj_tensor_parallel_size / embedding_tensor_parallel_size）要求 recompute_scheduler_enable=True。",
          remediation: "在 D 节点上开启 recompute_scheduler_enable=True。",
        };
      }
      const missing: string[] = [];
      if (!input.recomputeSchedulerEnable) {
        missing.push("recompute_scheduler_enable=True");
      }
      const checkPreempt =
        input.usageContext === "vllm_serve" || input.hasPreemptOffloadConnector !== undefined;
      if (checkPreempt && !input.hasPreemptOffloadConnector) {
        missing.push("PreemptOffloadConnector（通过 MultiConnector 或 --kv-transfer-config 挂载）");
      }
      if (missing.length === 0) return null;
      const versionSource =
        version === "main"
          ? [
              `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L920-L925`,
              `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/platform.py#L1560-L1568`,
            ]
          : [
              `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L902-L907`,
              `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L1491-L1502`,
              `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/platform.py#L1489-L1497`,
            ];
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: versionSource,
        message: `AssertionError: 图模式 finegrained_tp_config（oproj / mlp / shared_expert / gproj / Kimi qkv_iproj）要求同时开启 ${missing.join(" 与 ")}。`,
        remediation:
          "在 D 节点上开启 recompute_scheduler_enable=True 并通过 MultiConnector 挂载 PreemptOffloadConnector。",
      };
    },
  },
  {
    id: "d4-finegrained-tp-capture-bound-downgrade",
    domain: "cp-pd",
    title: "图捕获上限小于单步最大 Decode token 数时静默回退 oproj/mlp 细粒度 TP 为 1",
    judgment: "silent-rewrite",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L1590-L1622`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L1616-L1648`,
    ],
    description:
      "当开启 oproj_tensor_parallel_size > 1 或 mlp_tensor_parallel_size > 1（且未启用 gproj / shared_expert / Kimi qkv_iproj）时，若显式指定的最大图捕获尺寸小于 min(max_num_batched_tokens, max_num_seqs * (1 + num_spec_tokens))，AscendConfig 打印告警并将二者静默重置为 1。",
    rationale: "超出捕获上限的 step 会回退 Eager 执行并导致跨 DP HCCL 集合通信挂死。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      const oproj = input.oprojTensorParallelSize ?? 0;
      const mlp = input.mlpTensorParallelSize ?? 0;
      const sharedTp = input.sharedExpertTensorParallelSize ?? 0;
      const gprojTp = input.gprojTensorParallelSize ?? 0;
      const kimiKdaQkv = (input.qkvIprojTensorParallelSize ?? 0) > 1 && input.modelType === "kimi_k31";
      if ((oproj <= 1 && mlp <= 1) || sharedTp > 1 || gprojTp > 1 || kimiKdaQkv) return null;
      if ((input.tpSize ?? 1) > 1 || (input.pcpSize ?? 1) > 1) return null;
      if (input.cudagraphMode === "NONE" || input.enforceEager === true) return null;
      const hasKvConnector = input.usageContext === "vllm_serve" ? Boolean(input.kvConnector) : true;
      const isKvConsumer = hasKvConnector && (input.kvRole === "kv_consumer" || input.kvRole === "kv_both");
      if (!isKvConsumer) return null;
      const captureBound =
        input.maxCudagraphCaptureSize ??
        (input.cudagraphCaptureSizes && input.cudagraphCaptureSizes.length > 0
          ? Math.max(...input.cudagraphCaptureSizes)
          : undefined);
      if (captureBound === undefined) return null;
      const decodeQueryLen = 1 + (input.numSpecTokens ?? 0);
      const maxStep = Math.min(input.maxNumBatchedTokens ?? 2048, (input.maxNumSeqs ?? 256) * decodeQueryLen);
      if (captureBound >= maxStep) return null;
      const effectiveMutation: Readonly<Record<string, MutationValue>> = {
        ...(oproj > 1 ? { oprojTensorParallelSize: 1 } : {}),
        ...(mlp > 1 ? { mlpTensorParallelSize: 1 } : {}),
      };
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: "silent-rewrite",
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message: `最大图捕获尺寸 (${captureBound}) 小于最大可能 Decode 步长 (${maxStep} tokens)，AscendConfig 已告警并将 oproj_tensor_parallel_size 与 mlp_tensor_parallel_size 静默重置为 1。`,
        effectiveMutation,
        remediation: `将 max_cudagraph_capture_size 调高至 >= ${maxStep}（或降低 --max-num-seqs）。`,
      };
    },
  },
  {
    id: "d4-sparse-kv-offload-constraints",
    domain: "cp-pd",
    title: "sparse_kv_offload_config 的 D 节点与拓扑互斥约束",
    judgment: "error",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L1890-L1909`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L1911-L1950`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L1937-L1975`,
      `rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/ascend_config.py#L1030-L1076`,
    ],
    description:
      "sparse_kv_offload_config（默认 keep_device_kv_cache=False）仅限 D 节点（is_kv_consumer），且拒绝 Ascend 950、PP>1、PCP*DCP>1、PreemptOffloadConnector、compress_ratios、非稀疏模型、rfork 上的 MRV2、topk_buffer_size < topk 及打包 SFA C8/TQ4。",
    rationale: "稀疏 KV 卸载会改变设备端缓存驻留并依赖 D 节点专属远端 KV 暂存。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      if (!input.sparseKvOffloadEnabled) return null;
      const errors: string[] = [];
      const hasKvConnector = input.usageContext === "vllm_serve" ? Boolean(input.kvConnector) : true;
      const isKvConsumer = hasKvConnector && (input.kvRole === "kv_consumer" || input.kvRole === "kv_both");
      if (version !== "rfork" && input.hardwareFamily === "A5") errors.push("不支持 Ascend 950 (A5)");
      if (version !== "rfork" && input.hasPreemptOffloadConnector) {
        errors.push("与 PreemptOffloadConnector 互斥");
      }
      if (input.hasCompressRatios) errors.push("与 compress_ratios 互斥");
      if (input.indexTopk === undefined && !input.usesSfaSparse) {
        errors.push("要求具备 index_topk 的稀疏注意力模型");
      }
      if ((input.pcpSize ?? 1) * (input.dcpSize ?? 1) > 1) errors.push("与 PCP/DCP > 1 互斥");
      if ((input.ppSize ?? 1) > 1) errors.push("与 PP > 1 互斥");
      if (!input.keepDeviceKvCache && !isKvConsumer) {
        errors.push(
          "默认 keep_device_kv_cache=False 仅支持已配置连接器的 PD 消费节点（kv_role='kv_consumer' 或 'kv_both'）",
        );
      }
      if (version === "rfork") {
        if (input.useV2ModelRunner) {
          errors.push("rfork 稀疏 KV 卸载暂不支持 VLLM_USE_V2_MODEL_RUNNER=1");
        }
      }
      const rawTopkBuf = input.topkBufferSize ?? (version === "rfork" ? 4096 : -1);
      const effectiveTopkBufferSize =
        version !== "rfork" && rawTopkBuf === -1 ? (1 + (input.numSpecTokens ?? 0)) * 2048 : rawTopkBuf;
      if (input.indexTopk !== undefined && effectiveTopkBufferSize < input.indexTopk) {
        errors.push(`topk_buffer_size (${effectiveTopkBufferSize}) 必须 >= index_topk (${input.indexTopk})`);
      }
      if (
        input.usesSfaSparse &&
        (input.enableSparseSfaC8 || (version !== "rfork" && input.cacheDtype === "turboquant_4bit_nc"))
      ) {
        errors.push("与打包 SFA C8 或 TurboQuant 4-bit 缓存互斥");
      }
      if (errors.length === 0) return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message: `ValueError / AssertionError: sparse_kv_offload_config 校验失败：${errors.join("；")}。`,
      };
    },
  },
  {
    id: "d4-ascend-config-pd-mla-preconditions",
    domain: "cp-pd",
    title: "AscendConfig 与细粒度 TP 的 MLA / PD Decode 节点及互斥前置约束",
    judgment: "error",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main", "rfork"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L839-L874`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L801-L864`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L977-L1055`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L1086-L1112`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L1112-L1138`,
      `rfork@${VERIFIED_COMMITS.rforkMain}:vllm_ascend/ascend_config.py#L276-L285`,
    ],
    description:
      "校验 enable_kv_nz（仅限非稀疏 MLA + PD D 节点）、mlapo_keep_prefill_weights（要求 enable_mlapo=True 且仅限 MLA 模型）、finegrained_tp_config（MoE 限制、DP 整除与 qkv_iproj_tensor_parallel_size 的 TP=PCP=PP=1 + D 节点 + GLM-5.3-Flash 限制）以及 mix_placement / mc2_comm_alg 互斥。",
    rationale: "提前拦截 derive_and_validate 与 FinegrainedTPConfig._validate_preconditions 中的启动期异常。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      const errors: string[] = [];
      const hasKvConnector = input.usageContext === "vllm_serve" ? Boolean(input.kvConnector) : true;
      const isKvConsumer = hasKvConnector && (input.kvRole === "kv_consumer" || input.kvRole === "kv_both");

      if (input.enableKvNz === true) {
        if (input.useMla === false || input.usesSfaSparse === true) {
          errors.push("RuntimeError: enable_kv_nz 仅支持非稀疏 MLA 模型");
        }
        if (!isKvConsumer) {
          errors.push(
            "NotImplementedError: enable_kv_nz 仅支持已配置连接器的 PD 分离消费节点（kv_role='kv_consumer' 或 'kv_both'）",
          );
        }
      }

      if (version !== "rfork" && input.mlapoKeepPrefillWeights === true) {
        if (input.enableMlapo === false) {
          errors.push("ValueError: mlapo_keep_prefill_weights=True 要求 enable_mlapo=True");
        }
        if (input.useMla === false) {
          errors.push("ValueError: mlapo_keep_prefill_weights=True 仅支持 MLA 模型（如 DeepSeek）");
        }
      }

      const fgThreshold = isV034OrMain(version) ? 1 : 0;
      const oprojTp = input.oprojTensorParallelSize ?? 0;
      const mlpTp = input.mlpTensorParallelSize ?? 0;
      const qkvTp = isV034OrMain(version) ? (input.qkvIprojTensorParallelSize ?? 0) : 0;
      const sharedTp = isV034OrMain(version) ? (input.sharedExpertTensorParallelSize ?? 0) : 0;
      const gprojTp = isV034OrMain(version) ? (input.gprojTensorParallelSize ?? 0) : 0;

      if (gprojTp > 1 && input.modelType !== undefined && input.modelType !== "kimi_k31") {
        errors.push("ValueError: gproj_tensor_parallel_size > 1 仅支持 Kimi-K3.1 Pro（kimi_k31）");
      }

      if (qkvTp > 1) {
        if ((input.tpSize ?? 1) !== 1 || (input.pcpSize ?? 1) !== 1 || (input.ppSize ?? 1) !== 1) {
          errors.push("ValueError: qkv_iproj_tensor_parallel_size > 1 要求 TP=1、PCP=1 且 PP=1");
        }
        if (!isKvConsumer) {
          errors.push(
            "ValueError: qkv_iproj_tensor_parallel_size 仅支持 PD 分离消费节点（kv_role='kv_consumer' 或 'kv_both'）",
          );
        }
        if (
          input.modelType !== undefined &&
          input.modelType !== "glm5_next" &&
          input.modelType !== "glm5_next_text" &&
          input.modelType !== "kimi_k31"
        ) {
          errors.push(
            "ValueError: qkv_iproj_tensor_parallel_size 当前仅支持 GLM-5.3-Flash（glm5_next）与 Kimi-K3.1（kimi_k31）",
          );
        }
        if (
          (input.modelType === undefined ||
            input.modelType === "glm5_next" ||
            input.modelType === "glm5_next_text") &&
          input.linearNumHeads !== undefined &&
          input.linearNumHeads % qkvTp !== 0
        ) {
          errors.push(
            `ValueError: qkv_iproj_tensor_parallel_size (${qkvTp}) 必须整除 KDA 线性注意力头数 (${input.linearNumHeads})`,
          );
        }
      }

      const kimiProjectionTp = gprojTp > 1 || (qkvTp > 1 && input.modelType === "kimi_k31");
      if (kimiProjectionTp || sharedTp > 1) {
        if (
          (input.tpSize ?? 1) !== 1 ||
          (input.pcpSize ?? 1) !== 1 ||
          (input.dcpSize ?? 1) !== 1 ||
          (input.ppSize ?? 1) !== 1
        ) {
          errors.push(
            "ValueError: 投影/共享专家细粒度 TP（gproj / shared_expert / Kimi qkv_iproj）要求 TP=PCP=DCP=PP=1",
          );
        }
      }

      if (sharedTp > 1) {
        if (input.enableSharedExpertDp === true) {
          errors.push(
            "ValueError: shared_expert_tensor_parallel_size > 1 不能与 enable_shared_expert_dp=True 同时启用",
          );
        }
        if (input.isLoraEnabled === true) {
          errors.push("ValueError: shared_expert_tensor_parallel_size > 1 不支持 LoRA");
        }
      }

      if (isV034OrMain(version) && (oprojTp > 1 || mlpTp > 1 || kimiProjectionTp || sharedTp > 1)) {
        if (!(kimiProjectionTp || sharedTp > 1) && (input.tpSize ?? 1) > 1) {
          errors.push(
            `AssertionError: oproj_tensor_parallel_size / mlp_tensor_parallel_size 要求 tensor_parallel_size == 1（当前 TP=${input.tpSize}）`,
          );
        }
        if (input.cudagraphMode === "NONE" || input.enforceEager === true) {
          errors.push(
            "AssertionError: 图模式细粒度 TP（oproj / mlp / shared_expert / gproj / Kimi qkv_iproj）仅支持图编译模式，不支持 Eager (NONE)",
          );
        }
        const checkConsumerRole =
          input.usageContext === "vllm_serve" ||
          input.kvRole !== undefined ||
          input.kvConnector !== undefined;
        if (checkConsumerRole && !isKvConsumer) {
          errors.push("AssertionError: 选定的图模式细粒度 TP 仅支持已配置连接器的 PD Decode 节点");
        }
        if (!(kimiProjectionTp || sharedTp > 1) && (input.pcpSize ?? 1) > 1) {
          errors.push(
            "AssertionError: oproj_tensor_parallel_size / mlp_tensor_parallel_size 不支持 prefill_context_parallel_size > 1",
          );
        }
        if (kimiProjectionTp || sharedTp > 1) {
          const captureBound =
            input.maxCudagraphCaptureSize ??
            (input.cudagraphCaptureSizes && input.cudagraphCaptureSizes.length > 0
              ? Math.max(...input.cudagraphCaptureSizes)
              : undefined);
          const decodeQueryLen = 1 + (input.numSpecTokens ?? 0);
          const maxStep = Math.min(
            input.maxNumBatchedTokens ?? 2048,
            (input.maxNumSeqs ?? 256) * decodeQueryLen,
          );
          if (captureBound !== undefined && captureBound < maxStep) {
            errors.push(
              `ValueError: 细粒度 TP 要求最大图捕获尺寸 (${captureBound}) 覆盖单步最大解码 token 数 (${maxStep})`,
            );
          }
        }
      }

      const activeModuleTpSizes = [
        oprojTp,
        input.lmheadTensorParallelSize ?? 0,
        input.embeddingTensorParallelSize ?? 0,
        mlpTp,
        sharedTp,
        qkvTp,
        gprojTp,
      ].filter((sz) => sz > fgThreshold);

      if (activeModuleTpSizes.length > 0) {
        if (input.isMoe === false) {
          errors.push("AssertionError: finegrained_tp_config 各分模块 TP 仅支持在 MoE 模型上开启");
        }
        if (input.dpSize !== undefined || input.usageContext === "vllm_serve") {
          const dp = input.dpSize ?? 1;
          for (const sz of activeModuleTpSizes) {
            if (dp % sz !== 0) {
              errors.push(
                `AssertionError: finegrained_tp_config 并行度 (${sz}) 必须整除 data_parallel_size (${dp})`,
              );
              break;
            }
          }
        }
      }

      const rawSedp =
        input.enableSharedExpertDp ?? (version === "rfork" ? Boolean(input.enableFlashcomm1) : false);
      const effectiveSharedExpertDp = Boolean(
        rawSedp && input.enableExpertParallel === true && (input.tpSize ?? 1) > 1,
      );
      const fusedMc2ClearsOverlap =
        version === "rfork" ? input.enableFusedMc2 === 1 : (input.enableFusedMc2 ?? 0) > 0;
      const effectiveOverlapSharedExpert = Boolean(
        input.multistreamOverlapSharedExpert === true && !fusedMc2ClearsOverlap,
      );
      if (input.mixPlacement === true && (effectiveSharedExpertDp || effectiveOverlapSharedExpert)) {
        errors.push(
          "ValueError: mix_placement 不支持与生效的 enable_shared_expert_dp 或 multistream_overlap_shared_expert 同时开启",
        );
      }

      if (input.enableFusedMc2 === 1 && input.modelType === "minimax_m3") {
        errors.push(
          version === "rfork"
            ? "AssertionError: MiniMax M3 在 rfork 下不支持 enable_fused_mc2=1（请设为 0 或取消 VLLM_ASCEND_ENABLE_FUSED_MC2）"
            : "AssertionError: MiniMax M3 不支持 enable_fused_mc2=1 (dispatch_ffn_combine)，请改为 2 (MegaMoe) 或 0",
        );
      }

      if (input.mc2CommAlg === "fullmesh_v2") {
        if (input.hardwareFamily !== undefined && input.hardwareFamily !== "A3") {
          errors.push(
            `NotImplementedError: mc2_comm_alg='fullmesh_v2' 仅支持 A3，不受当前硬件 ${input.hardwareFamily} 支持`,
          );
        }
      } else if (input.mc2CommAlg === "hierarchy") {
        if (input.hardwareFamily === "310P") {
          errors.push(
            `NotImplementedError: mc2_comm_alg='hierarchy' 不受当前硬件 ${input.hardwareFamily} 支持`,
          );
        }
        if (version !== "rfork" && input.numExperts !== undefined) {
          if (input.numExperts > 512) {
            errors.push(
              `ValueError: mc2_comm_alg='hierarchy' 最多支持 512 个专家（当前 ${input.numExperts}）`,
            );
          }
        }
        if (version !== "rfork" && (input.enableFusedMc2 ?? 0) > 0) {
          errors.push(
            "ValueError: enable_fused_mc2 不能与 mc2_comm_alg='hierarchy'（或 enable_mc2_hierarchy_comm=True）同时启用",
          );
        }
      }

      if (errors.length === 0) return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message: `${errors.join("；")}。`,
        remediation:
          "请按模型架构（MLA / MoE）与 PD 节点角色（kv_consumer）修正 --additional-config 中的互斥或前置项。",
      };
    },
  },
  {
    id: "d4-kvpp-constraints",
    domain: "cp-pd",
    title: "KVPP（enable_kvpp=True，规模 TP×PCP>1）的 DCP、连接器、图模式与非混合 MLA 约束",
    judgment: "error",
    evidenceLevel: "C",
    versions: ["v0.34.0", "main"],
    sources: [
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/ascend_config.py#L1955-L2025`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/platform.py#L2451-L2454`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/ascend_config.py#L2002-L2072`,
      `vllm-ascend@${VERIFIED_COMMITS.vllmAscendMain}:vllm_ascend/platform.py#L2525-L2528`,
    ],
    description:
      "KVPPConfig.from_vllm_config 派生 kvpp_size = tp_size * pcp_size；当 kvpp_size > 1 时，禁止 DCP != 1、仅允许 MooncakeConnectorV2 / MooncakePushConnector（仅 P 端）或 AscendStoreConnector、仅支持 Eager (NONE) 或 PIECEWISE，且仅限非混合（non-hybrid）MLA 模型。",
    rationale:
      "KV 层间并行切分要求非混合 MLA KV 布局，且不支持 FULL / FULL_DECODE_ONLY 整图捕获与 DCP 头交织。",
    evaluate(input, version = DEFAULT_RULE_VERSION): RuleMatch | null {
      if (!isVersionSupported(this, version)) return null;
      const tp = Math.max(1, input.tpSize ?? 1);
      const pcp = Math.max(1, input.pcpSize ?? 1);
      const effectiveKvppSize = input.enableKvpp === true ? tp * pcp : (input.kvppSize ?? 1);
      if (effectiveKvppSize <= 1) return null;
      const errors: string[] = [];
      if ((input.dcpSize ?? 1) !== 1) {
        errors.push(`KVPP 与 DCP 不能同时启用（当前 DCP=${input.dcpSize}）`);
      }
      if (input.kvConnector !== undefined) {
        const supportedConnectors = new Set([
          "MooncakeConnectorV2",
          "MooncakePushConnector",
          "AscendStoreConnector",
        ]);
        const checkSingleConnector = (conn: string, role: CouplingCheckInput["kvRole"]): void => {
          if (!supportedConnectors.has(conn)) {
            errors.push(
              `KVPP 仅支持 MooncakeConnectorV2、MooncakePushConnector 或 AscendStoreConnector（以及包含这些子连接器的非空 MultiConnector；当前 '${conn}'）`,
            );
          } else if (
            (conn === "MooncakeConnectorV2" || conn === "MooncakePushConnector") &&
            role === "kv_consumer"
          ) {
            errors.push(`${conn} 在 Decode 节点（kv_consumer）上必须关闭 enable_kvpp`);
          }
        };
        if (input.kvConnector === "MultiConnector") {
          if (!input.kvChildConnectors || input.kvChildConnectors.length === 0) {
            errors.push(
              "KVPP 使用 MultiConnector 时必须在 kv_connector_extra_config.connectors 中提供非空子连接器列表",
            );
          } else {
            for (const child of input.kvChildConnectors) {
              checkSingleConnector(child.connector, child.role ?? input.kvRole);
            }
          }
        } else {
          checkSingleConnector(input.kvConnector, input.kvRole);
        }
      }
      if (
        input.enforceEager !== true &&
        input.cudagraphMode !== undefined &&
        input.cudagraphMode !== "NONE" &&
        input.cudagraphMode !== "PIECEWISE"
      ) {
        errors.push(
          `KVPP 仅支持 Eager (NONE) 或 PIECEWISE 编译模式（当前 cudagraph_mode=${input.cudagraphMode}）`,
        );
      }
      if (input.useMla === false || input.hasKda === true) {
        errors.push("KVPP 当前仅支持非混合（non-hybrid）MLA 模型");
      }
      if (errors.length === 0) return null;
      return {
        ruleId: this.id,
        domain: this.domain,
        title: this.title,
        version,
        judgment: this.judgment,
        evidenceLevel: this.evidenceLevel,
        sources: this.sources,
        message: `ValueError: ${errors.join("；")}。`,
        remediation:
          "在非混合 MLA 模型上开启 enable_kvpp 时保持 DCP=1、使用 PIECEWISE 或 --enforce-eager，并在 MooncakeV2/Push 的 Decode 节点上关闭 enable_kvpp。",
      };
    },
  },
];

export function evaluateDomain4Rules(
  input: CouplingCheckInput,
  version: RuleVersion = DEFAULT_RULE_VERSION,
): readonly RuleMatch[] {
  const matches: RuleMatch[] = [];
  for (const rule of domain4Rules) {
    const match = rule.evaluate(input, version);
    if (match) matches.push(match);
  }
  return matches;
}

const CP_TOPOLOGY_RULE_IDS = new Set<string>([
  "d4-pcp-requires-mrv2",
  "d4-pcp-dcp-sizing",
  "d4-pcp-full-cudagraph-unsupported",
]);

/**
 * Shared CP / DCP / PCP topology legality evaluator reused across ConfigDoctor and Deploy Calculator.
 */
export function evaluateCpTopologyRules(
  input: CouplingCheckInput,
  version: RuleVersion = DEFAULT_RULE_VERSION,
): readonly RuleMatch[] {
  const matches: RuleMatch[] = [];
  for (const rule of domain4Rules) {
    if (!CP_TOPOLOGY_RULE_IDS.has(rule.id)) continue;
    const match = rule.evaluate(input, version);
    if (match) matches.push(match);
  }
  return matches;
}
