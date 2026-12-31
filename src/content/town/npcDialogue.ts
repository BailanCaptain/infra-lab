import type { ActId } from "../../sim/town/districts";
import { w8a8OpsUs, w8a8TotalUs } from "../../viz2d/town/operatorSample";
import { anchorById, type GameAliasId, type NpcInsight, type NpcStationDef } from "./npcAnchors";

// Keep scene metadata in the cold-start catalogue. Only the cards load this text.
function insight(id: string, content: NpcInsight): NpcStationDef {
  const anchor = anchorById(id);
  if (!anchor) throw new Error(`Missing town NPC anchor: ${id}`);
  return { ...anchor, ...content };
}

export const NPC_STATIONS: readonly NpcStationDef[] = [
  insight("npc-a1-courier", {
    propLabel: "两轮递信木盘",
    relatedWikiIds: ["api-server-entry", "request-call-chain", "vllm-v1-shape"],
    greeting: "这封「我喜欢」的回信添了「猫」和「。」，池里却只多了一格缓存。",
    takeaway: "词元送进模型做前向计算时才写入 KV。本例生成句号时已满 max_tokens=2，句号就不用再送回去了。",
    comparisonLabel: "两轮前向的 KV 记录",
    comparisons: [
      {
        label: "预填充「我」「喜欢」",
        value: "写 2 格 → 共 2 格",
        detail: "读完提示词，模型预测出「猫」。",
      },
      {
        label: "解码「猫」",
        value: "写 1 格 → 共 3 格",
        detail: "送回「猫」才写入它的 KV，随后预测出「。」。",
      },
    ],
    formulaMono: "KV 占用 = 2 + (2 − 1) = 3 格",
  }),
  insight("npc-a1-carver", {
    propLabel: "活字切词木水车",
    relatedWikiIds: ["vllm-ascend-overview", "vllm-ascend-repo-map"],
    greeting: "我把「喜」和「欢」刻在同一块字牌上，三个汉字就只占两个位置啦。",
    takeaway:
      "字节级 BPE 按学到的规则合并字节，词元可以跨字，也可以只占一个字的一部分。编号用来查词表，位置记录先后。",
    comparisonLabel: "词元编号与位置",
    comparisons: [
      {
        label: "第一块「我」",
        value: "ID = 1516 · 位置 0",
        detail: "位置从 0 起算，查表用的是 1516 号。",
      },
      {
        label: "第二块「喜欢」",
        value: "ID = 9942 · 位置 1",
        detail: "两个字合成一个词元，位置只前进一格。",
      },
    ],
    formulaMono: "示例词表　我喜欢 → [我, 喜欢] → [1516, 9942]",
    triggersFlagship: true,
  }),
  insight("npc-a1-prism", {
    propLabel: "水晶三棱分光石槽",
    relatedWikiIds: ["multimodal-inference", "multimodal-encoder-cache", "lora", "engram-conditional-memory"],
    greeting: "同一句「我喜欢猫」，一次读完要查三行，续写到「猫」时只要查一行。",
    takeaway: "词元编号指向嵌入表的一行。Qwen3-8B 每行有 4096 个数，模型用这串学到的数表示词元。",
    comparisonLabel: "嵌入表的读取行数",
    comparisons: [
      {
        label: "整句预填充",
        value: "3 × 4096",
        detail: "「我」「喜欢」「猫」各查一行，按原序排好。",
      },
      {
        label: "单步解码",
        value: "1 × 4096",
        detail: "前两处已有 KV，本步只送回「猫」。",
      },
    ],
    formulaMono: "输入矩阵形状 = 本次输入的词元数 × 4096",
  }),
  insight("npc-a1-loom", {
    propLabel: "黄铜行列织梁架",
    relatedWikiIds: ["pooling-and-non-ar", "prepare-inputs-flow"],
    greeting: "这根梁上排着 24 个权重，织一行和织三行，用的都是这一套。",
    takeaway:
      "输入 X 的每一行都与权重 W 的各列做点积。单行 GEMV 容易受显存带宽限制。批量 GEMM 能跨行复用权重，实际少读多少取决于分块和缓存。",
    comparisonLabel: "同一张权重矩阵的两种用法",
    comparisons: [
      {
        label: "单行 GEMV · S = 1",
        value: "1×6 · 6×4 → 1×4",
        detail: "24 个权重各用 1 次，算出 4 个数。",
      },
      {
        label: "批量 GEMM · S = 3",
        value: "3×6 · 6×4 → 3×4",
        detail: "同一组权重各用 3 次，并行算出 12 个数。",
      },
    ],
    formulaMono: "Y = XW · 输入 S 行，每个权重参与 S 次乘法",
  }),
  insight("npc-a2-optician", {
    propLabel: "静水聚光镜与旋位星盘",
    relatedWikiIds: ["rope", "sparse-attention", "attention-backend-family", "attention-cost"],
    greeting: "同一池倒影，查询镜 Q 转个方向，映出来的深浅就能变。",
    takeaway:
      "RoPE 分别旋转查询 Q 和键 K，让点积反映相对位置。新查询会重新分配注意力，历史键和值 V 仍可原样复用。",
    comparisonLabel: "两次查询读取同一组值",
    comparisons: [
      {
        label: "偏向第一处",
        value: "0.8 × 2 + 0.2 × 6 = 2.8",
        detail: "两处的值是 2 和 6，第一处占八成。",
      },
      {
        label: "偏向第二处",
        value: "0.2 × 2 + 0.8 × 6 = 5.2",
        detail: "第二处占八成，结果更接近 6。",
      },
    ],
    formulaMono: "查询在 m，键在 n，位置差 Δ = n − m",
    triggersFlagship: true,
  }),
  insight("npc-a2-gqa", {
    propLabel: "四头共井分水盘",
    relatedWikiIds: ["mla", "linear-attention"],
    greeting: "咱这儿四个查询头共用一口 KV 井，井水一样，取水的分量各有不同。",
    takeaway: "GQA 让 32 个查询头共用 8 个 KV 头。按头切分时，卡数从 8 加到 16，每卡仍要留一个完整的 KV 头。",
    comparisonLabel: "按头切分与跨卡复制",
    comparisons: [
      {
        label: "TP = 8",
        value: "每卡 4 Q + 1 KV",
        detail: "8 个 KV 头各存一份，刚好分给 8 张卡。",
      },
      {
        label: "TP = 16",
        value: "每卡 2 Q + 1 KV",
        detail: "每个 KV 头要供两张卡用，合计存 16 份。",
      },
    ],
    formulaMono: "未复制时，KV 用量为同头宽、同精度 MHA 的 8/32 = 25%",
  }),
  insight("npc-a2-mlp", {
    propLabel: "SwiGLU 双门合流槽",
    relatedWikiIds: ["glm-5-3-flash-mhc-and-moe"],
    greeting: "这条水槽分两路，一路保留原样，一路算出该添多少。",
    takeaway:
      "在 Pre-RMSNorm 前馈子层中，输入先经归一化，再由 SwiGLU 前馈网络逐位置算出增量，最后加回原输入。",
    comparisonLabel: "同一分量的两条路径",
    comparisons: [
      {
        label: "残差支路",
        value: "h = 3",
        detail: "原值 3 沿旁路直达加法器。",
      },
      {
        label: "前馈支路",
        value: "Δ = −0.5",
        detail: "若增量为 −0.5，两路相加就得到 2.5。",
      },
    ],
    formulaMono: "输出 = h + MLP(RMSNorm(h))",
  }),
  insight("npc-a2-layers", {
    propLabel: "三十六级叠瀑石阶",
    relatedWikiIds: ["glm-5-3-flash-attention-and-dsa", "layer-execution-and-kv-ownership"],
    greeting: "水灯每过一级石阶，留下的都是这一层自己的 K 和 V。",
    takeaway:
      "Qwen3-8B 把更新后的隐藏向量传给下一层。每层用自己的权重投影出 K、V，所以同一个词元要在 36 层分别留缓存。",
    comparisonLabel: "BF16 缓存逐层累加",
    comparisons: [
      {
        label: "只算一层",
        value: "8 × 128 × 2 × 2 B",
        detail: "8 个头各存 128 维的 K 和 V，BF16 每个数占 2 字节。",
      },
      {
        label: "合计 36 层",
        value: "36 × 4096 B",
        detail: "各层分别保存，同一位置共占 147456 字节。",
      },
    ],
    formulaMono: "每词元 KV = 36 层 × 4 KiB = 144 KiB",
  }),
  insight("npc-a2-moe", {
    propLabel: "一分八扇形分水转盘",
    relatedWikiIds: ["glm-5-3-flash", "deepseek-v4-1-flash", "megamoe-shared-expert-fusion-5a99901d47e6"],
    greeting: "这只转盘有六路专家，「猫」只走两路，一整批词元却可能把六路都用上。",
    takeaway:
      "示例 MoE 层给每个词元分配得分最高的两位专家，再加权合并输出。整批需要读取哪些权重，取决于所有词元合起来用到了谁。",
    comparisonLabel: "Top-2 路由的批量差异",
    comparisons: [
      {
        label: "1 个词元",
        value: "2 次分派 · 2 位专家",
        detail: "「猫」只发往专家 2 和 5。",
      },
      {
        label: "32 个词元",
        value: "64 次分派 · 至多 6 位专家",
        detail: "各词元去向不同，可能要读齐 6 组权重。",
      },
    ],
    formulaMono: "「猫」的专家输出 = 0.61 × E₂ + 0.39 × E₅",
  }),
  insight("npc-a3-lmhead", {
    propLabel: "末行切片词表水位琴",
    relatedWikiIds: ["enable-pcp-embedding-lmhead-weight-sharding-91c5a17a08c9"],
    greeting: "四行输入都读完，只用末行就能给下一个词的所有候选打分。",
    takeaway:
      "因果注意力让末行能读到前文。只预测下一个词时，Qwen3-8B 只需把末行投影到整个词表，省下前三行的投影计算。",
    comparisonLabel: "词表投影的计算量",
    comparisons: [
      {
        label: "逐行打分",
        value: "4 × 151936 = 607744",
        detail: "每个位置都得到一整套词表分数。",
      },
      {
        label: "仅末行打分",
        value: "1 × 151936 = 151936",
        detail: "只保留下一词用到的分数，投影计算量少 75%。",
      },
    ],
    formulaMono: "末行投影　1×4096 · 4096×151936 → 1×151936",
  }),
  insight("npc-a3-sampler", {
    propLabel: "黄铜温控阀与 Top-p 竹浮标",
    relatedWikiIds: ["sampling-advanced", "batch-invariance"],
    greeting: "同一壶茶，温度升高，排第一的句号就没那么容易被抽中了。",
    takeaway:
      "这 8 个候选的分数固定，温度越低，概率越集中。下列概率都在截断前计算，Top-p 截断后还要把保留项的概率重新归一化。",
    comparisonLabel: "温度与句号的概率",
    comparisons: [
      {
        label: "低温 T = 0.2",
        value: "「。」94.3%",
        detail: "另外 7 项合计只占约 5.7%。",
      },
      {
        label: "常温 T = 1",
        value: "「。」46.3%",
        detail: "前三项合计 90.45%，Top-p 取 0.9 时保留这三项。",
      },
      {
        label: "高温 T = 1.4",
        value: "「。」37.4%",
        detail: "排名没变，低分词元分到了更多概率。",
      },
    ],
    formulaMono: "p = softmax(分数 / T) · T > 0",
    triggersFlagship: true,
  }),
  insight("npc-a3-stencil", {
    propLabel: "JSON 结构化掩码木模",
    relatedWikiIds: ["sampling-advanced", "batch-invariance"],
    greeting: "账房这张 JSON 表只收布尔值，木模一扣，多余的括号就进不来了。",
    takeaway:
      "结构化输出按当前语法状态，在采样前把非法词元的分数设为 −∞。这样能约束格式，内容是否属实还需另行核对。",
    comparisonLabel: "布尔字段的候选词元",
    comparisons: [
      {
        label: "缺值时的右括号「}」",
        value: "分数 −∞ · 概率 0",
        detail: "字段还缺一个值，这时不能结束对象。",
      },
      {
        label: "合法值 true 或 false",
        value: "示例权重 3 ∶ 1",
        detail: "若只剩这两个候选，归一化后为 75% 和 25%。",
      },
    ],
    formulaMono: "非法词元的权重 = exp(−∞) = 0",
  }),
  insight("npc-a4-abacus", {
    propLabel: "记忆蓄渠与 144KiB 算盘",
    relatedWikiIds: ["prefill", "speculative-decoding", "kv-cache-quantization", "swa-bounded-replay"],
    greeting: "算盘上每多拨一格，下轮就能少算一个旧位置，也得给它留一份显存。",
    takeaway:
      "Qwen3-8B 用 BF16 存 KV，每个已处理的位置占 144 KiB。常规解码中，刚生成的词元要等下一步送回时才写入缓存。",
    comparisonLabel: "单个请求的 KV 用量",
    comparisons: [
      {
        label: "4096 个位置",
        value: "144 KiB × 4096 = 576 MiB",
        detail: "这些位置的 K 和 V 都能在下一步复用。",
      },
      {
        label: "32768 个位置",
        value: "144 KiB × 32768 = 4.5 GiB",
        detail: "上下文长度变为 8 倍，缓存占用也变为 8 倍。",
      },
    ],
    formulaMono: "每词元 KV = 36 × 8 × 128 × 2 × 2 B",
    triggersFlagship: true,
  }),
  insight("npc-a4-timekeeper", {
    propLabel: "首响双钟计时架",
    relatedWikiIds: ["one-request", "engine-processes"],
    greeting: "第一艘船只送来角色名，等第二艘载着句号到了，我这口钟才响。",
    takeaway:
      "v0.34.0 的 vllm bench serve 在聊天接口跳过纯角色帧，本例到 142 ms 收到「。」才记 TTFT。首字上屏时间 TTFC 还要算上渲染延迟。",
    comparisonLabel: "首帧与首字的时间差",
    comparisons: [
      {
        label: "角色帧到达",
        value: "18 ms · role = assistant",
        detail: "只有角色信息，压测客户端继续计时。",
      },
      {
        label: "首段正文到达",
        value: "142 ms · content =「。」",
        detail: "若立即显示，首字上屏也在 142 ms。",
      },
    ],
    formulaMono: "同一起点下，本例 TTFC = 142 ms + 渲染延迟",
    lessonKey: "request",
  }),
  insight("npc-a4-streamer", {
    propLabel: "SSE 增量反分词快舟",
    relatedWikiIds: ["dspark"],
    greeting: "「猫」的前两个字节先到了，等齐第三个再发，屏幕上就不会冒出 �（U+FFFD）。",
    takeaway:
      "增量反分词会暂存不完整的字符，也会留住可能命中停止串的尾部。多个词元能合成一段正文，数 SSE 帧就数不准词元了。",
    comparisonLabel: "跨词元拼出一个汉字",
    comparisons: [
      {
        label: "先到 2 个字节",
        value: "E7 8C → 0 个完整字符",
        detail: "字节还没收齐，先留在缓冲区。",
      },
      {
        label: "再到 1 个字节",
        value: "E7 8C AB → 1 个「猫」",
        detail: "拼成完整字符后，就能交给后续的停止检查。",
      },
    ],
    formulaMono: "「猫」的 UTF-8 编码 = E7 8C AB",
  }),
  insight("npc-a5-lockkeeper", {
    propLabel: "连续批处理双道船闸",
    relatedWikiIds: ["short-request-first", "batch-job-aware-scheduler", "concurrent-requests"],
    greeting: "短船一走，新船就有机会进闸了，哪怕旁边那艘长船才走到一半。",
    takeaway:
      "连续批处理每步都能换入新请求。即使还剩 512 个词元的预算，也得有并发空位和足够的 KV 块，才装得下新请求。",
    comparisonLabel: "同样的预算与一个并发空位",
    comparisons: [
      {
        label: "剩 2 个空块",
        value: "2 × 128 = 256",
        detail: "新船需要的 2 块都到位，这一步就能进。",
      },
      {
        label: "只剩 1 个空块",
        value: "1 × 128 = 128",
        detail: "整条提示还差 1 块，容量预检没通过。",
      },
    ],
    formulaMono: "本例有 1 个并发空位，256 个词元需 2 块",
  }),
  insight("npc-a5-patcher", {
    propLabel: "4×4 沉降晶格池与块表织架",
    relatedWikiIds: [
      "paged-attention",
      "kv-cache-spec",
      "vllm-kv-block-allocation",
      "kv-cache-cpu-offload",
      "layer-execution-and-kv-ownership",
    ],
    greeting: "池里的晶格隔得再远，块表也能把它们顺次接起来。",
    takeaway:
      "块表按顺序记着物理块 4、1、3。位置从 0 起算，每块放 128 个词元，整除得到逻辑块号，余数就是块内偏移。",
    comparisonLabel: "逻辑位置与物理块",
    comparisons: [
      {
        label: "位置 128 到 255",
        value: "逻辑块 1 → 物理块 1",
        detail: "查块表第二项，这 128 个位置都在同一块。",
      },
      {
        label: "位置 256 到 383",
        value: "逻辑块 2 → 物理块 3",
        detail: "独占尾块已写 96 格，再写一格还剩 31 格。",
      },
    ],
    formulaMono: "300 = 2 × 128 + 44 → 物理块 3，偏移 44",
    triggersFlagship: true,
  }),
  insight("npc-a5-operator", {
    propLabel: "黄铜预算拉杆与水轮台",
    relatedWikiIds: ["glm-5-3-flash-kv-and-mtp"],
    greeting: "这艘载着 8192 个词元的长筏切得越细，旁边的解码小船每次等得越短。",
    takeaway:
      "示例每步先给解码留 1 个词元。预算为 256 时，预填充要分 33 步，最后一步才能出首词。下列解码间隔是教学示例，目标为 50 ms。",
    comparisonLabel: "每步预算与解码间隔",
    comparisons: [
      {
        label: "预算 256",
        value: "33 步 · 约 22 ms",
        detail: "每步最多预填 255 个词元，解码等得最短。",
      },
      {
        label: "预算 1024",
        value: "9 步 · 约 39 ms",
        detail: "每步最多预填 1023 个，解码间隔仍在目标内。",
      },
      {
        label: "预算 16384",
        value: "1 步 · 80 ms",
        detail: "8193 个词元一起算完，解码比目标慢 30 ms。",
      },
    ],
    formulaMono: "预填充步数 = ⌈8192 / (每步预算 − 1)⌉",
  }),
  insight("npc-a5-lotus", {
    propLabel: "前缀莲池与链式铜印",
    relatedWikiIds: ["kv-pool", "lmcache", "ucm", "rfork"],
    greeting: "同样是池里那两块旧前缀，添上一段新后缀，反倒能多复用一块。",
    takeaway:
      "前缀缓存只复用整块，还得留至少一个位置计算首词分数。整句长 256 个词元时，最多命中 255 个，按 128 对齐只能复用一块。",
    comparisonLabel: "已有 256 个词元的缓存",
    comparisons: [
      {
        label: "原句完全重复",
        value: "复用 128 · 重算 128",
        detail: "末词落在第二块，整块都要重新计算。",
      },
      {
        label: "新增 64 个词元",
        value: "复用 256 · 新算 64",
        detail: "末词移到新后缀，两块旧前缀都能直接用。",
      },
    ],
    formulaMono: "可复用整块上限 = ⌊(总长度 − 1) / 128⌋",
  }),
  insight("npc-a5-scheduler", {
    propLabel: "vLLM V1 调度分水总闸",
    relatedWikiIds: ["vllm-engine-core", "async-scheduling", "request-teardown", "recompute-scheduler"],
    greeting: "一旦要给在途船腾地方，这一轮就先不接岸上的新客了。",
    takeaway:
      "vLLM v0.34.0 默认先调度运行中的请求。若缺块引发抢占，就收回被暂停请求的 KV 块，本步跳过接纳新请求，稍后再补算。",
    comparisonLabel: "运行队列优先",
    comparisons: [
      {
        label: "本步未抢占",
        value: "示例余 2 块 · 需 1 块",
        detail: "预算和并发都有余量时，可接纳新请求。",
      },
      {
        label: "本步抢占 1 条",
        value: "即使腾出 2 块也不接新客",
        detail: "空块先留给正在推进的请求。",
      },
    ],
    formulaMono: "本步发生抢占 → 新接纳请求数 = 0",
  }),
  insight("npc-a5-cat", {
    propLabel: "暖阳木露台与黄铜留声机",
    relatedWikiIds: ["vllm-ascend-for-rl", "paged-attention"],
    greeting: "呼噜……团子在留声机旁打个盹儿，曲子一响，睁眼就能接着听。",
    takeaway:
      "一级休眠让进程常驻，把权重备份到主机并丢弃 KV。工坊的单卡 910B3、Qwen3-8B BF16 历史样本中，唤醒约 2.48s，省下了重建引擎的时间。",
    comparisonLabel: "橘猫团子",
    comparisons: [
      {
        label: "从头开机",
        value: "冷启动约 95.8 s",
        detail: "从加载权重到试跑、录图，都得重新做。",
      },
      {
        label: "打盹后醒来",
        value: "一级唤醒约 2.48 s",
        detail: "进程还在，从主机拷回权重，重新分配 KV 空间。",
      },
    ],
    formulaMono: "历史样本 · v0.30.0 · weight_nz_mode = 0",
  }),
  insight("npc-a5-shiba", {
    propLabel: "西岸青石桥四拍巡游哨",
    relatedWikiIds: ["continuous-batching", "vllm-scheduler", "speculative-decoding"],
    greeting: "汪！小柴前脚还没落地，后脚已经准备迈下一步了。",
    takeaway:
      "普通解码每步生成 1 个词元。NPU 还在算第 k 步时，CPU 已排好第 k + 1 步，两步各记 1 个输出占位。下一步前向仍要等设备填入真实词元。",
    comparisonLabel: "巡桥犬小柴",
    comparisons: [
      {
        label: "同步排程",
        value: "忙碌 600 / 801 拍 ≈ 74.9%",
        detail: "示例共 200 步，每步排程 1 拍，计算 3 拍，最后收尾 1 拍。",
      },
      {
        label: "异步排程",
        value: "忙碌 600 / 602 拍 ≈ 99.7%",
        detail: "理想重叠下，只多出开头排程和最后收尾各 1 拍。",
      },
      {
        label: "第 k 步回传",
        value: "2 个占位 → 1 个",
        detail: "调度器只销掉第 k 步的占位，第 k + 1 步的结果还在路上。",
      },
    ],
    formulaMono: "第 k 步计算 ∥ 第 k + 1 步排程",
  }),
  insight("npc-a6-anatomy", {
    propLabel: "权重木箱与 config.json 账册",
    relatedWikiIds: ["device-memory", "host-memory-and-hugepages", "ascend-model-onboarding"],
    greeting: "权重箱子还没送来，我从配置账册里就能算出词表要占多少地方。",
    takeaway:
      "config.json 里的 tie_word_embeddings 决定首尾是否共用权重。Qwen3-8B 的嵌入表与输出头各存一份，估算总显存还要加上其他层、KV 和运行时开销。",
    comparisonLabel: "相同尺寸的 BF16 词表",
    comparisons: [
      {
        label: "假设首尾共享",
        value: "1 张表 · 约 1.16 GiB",
        detail: "查词向量和给词表打分共用同一套参数。",
      },
      {
        label: "Qwen3-8B 独立存储",
        value: "2 张表 · 约 2.32 GiB",
        detail: "输出头另有权重，必须再加一张表。",
      },
    ],
    formulaMono: "BF16 单表 = 151936 × 4096 × 2 B ≈ 1.16 GiB",
  }),
  insight("npc-a6-quant", {
    propLabel: "W8A8 低比特轧铜机",
    relatedWikiIds: [
      "low-precision-formats",
      "quantization-methods",
      "quantization-evaluation",
      "fuse-norm-quant-65db0ee6a4f3",
    ],
    greeting: "把铜片轧薄一半容易，难的是让小刻度还能看得清。",
    takeaway:
      "INT8 量化把 BF16 权重本体的字节数减半，缩放系数另占空间。量程被离群值拉宽时，小数更容易舍入为零。",
    comparisonLabel: "同一个数用不同刻度表示",
    comparisons: [
      {
        label: "BF16 原值",
        value: "0.25 · 占 2 B",
        detail: "用能精确表示的 0.25 作比较。",
      },
      {
        label: "W8A8 细刻度",
        value: "0.25 / 0.05 = 5",
        detail: "存下整数 5，占 1 字节，乘回 0.05 正好还原。",
      },
      {
        label: "INT8 粗刻度",
        value: "round(0.25 / 1) = 0",
        detail: "刻度变宽到 1，同一个数就会被舍掉。",
      },
    ],
    formulaMono: "INT8 量化值 = clamp(round(原值 / 刻度), −128, 127)",
  }),
  insight("npc-a6-roofline", {
    propLabel: "双铜轮带宽坡道与 A1 实测碑",
    relatedWikiIds: ["ascend-910b3-measured-baseline", "inference-performance-analysis", "ai-qos"],
    greeting: "两个铜轮各搬 1 GB，货都到齐时，右边那个还得再算一会儿。",
    takeaway:
      "示例带宽为 500 GB/s，搬运至少用 2 ms。算力为 100 TFLOP/s，即使搬运和计算完全重叠，也要等更慢的一项做完。",
    comparisonLabel: "相同访存量下的耗时下界",
    comparisons: [
      {
        label: "左轮 100 GFLOP",
        value: "max(2, 1) = 2 ms",
        detail: "计算只需 1 ms，带宽决定下界。",
      },
      {
        label: "右轮 400 GFLOP",
        value: "max(2, 4) = 4 ms",
        detail: "计算需 4 ms，算力决定下界。",
      },
    ],
    formulaMono: "耗时下界 = max(搬运时间, 计算时间)",
  }),
  insight("npc-a6-hardware", {
    propLabel: "裸片→板卡→整机拓扑沙盘",
    relatedWikiIds: ["ascend-950-architecture", "npu-platform", "npu-model-runner", "cpu-binding"],
    greeting: "同样是两张卡，隔一台机箱，数据走的路就可能换了。",
    takeaway:
      "芯片上的计算单元提供算力，HBM 提供显存。卡间通信还要看物理连接，频繁同步的张量并行尤其在意带宽和延迟。",
    comparisonLabel: "两张卡之间的通信路径示例",
    comparisons: [
      {
        label: "同一台服务器",
        value: "1 台 × 2 卡 · HCCS",
        detail: "两卡通过机内高速互联交换分片。",
      },
      {
        label: "分在两台服务器",
        value: "2 台 × 1 卡 · RoCE",
        detail: "数据还要经过网卡和交换网络，耗时需另测。",
      },
    ],
    formulaMono: "传输时间下界 = 数据量 / 链路带宽",
  }),
  insight("npc-a6-aicore", {
    propLabel: "MTE 轨道吊斗与方阵冲压铜水锤",
    relatedWikiIds: [
      "memory-hierarchy-and-data-movement",
      "ops-and-kernels",
      "op-to-ai-core",
      "tensor-layout",
    ],
    greeting: "锤子还在打眼前这块铜，吊斗就能把下一块送到旁边。",
    takeaway: `双缓冲让搬运和计算重叠。单卡 910B3 的 W8A8 算子实测（v0.30.0）中，QuantBatchMatmulV3 用时 ${w8a8OpsUs[2].toFixed(2)} μs。加上归一化和动态量化，按原始精度求和后约为 ${w8a8TotalUs.toFixed(2)} μs。`,
    comparisonLabel: "片上空间与搬运时序",
    comparisons: [
      {
        label: "单缓冲",
        value: "逐块串行 · 18 拍",
        detail: "同一块空间要轮流用，算完才能搬下一块。",
      },
      {
        label: "双缓冲",
        value: "交替使用 · 12 拍",
        detail: "Cube 计算当前块时，MTE 把下一块搬进空位。",
      },
      {
        label: "分块过大",
        value: "每块占用超过可用空间的 ½",
        detail: "两块无法同时放下，预取又得等计算腾地方。",
      },
    ],
    formulaMono: "示例流水加速 = 18 / 12 = 1.5 倍",
    triggersFlagship: true,
    lessonKey: "hardware",
  }),
  insight("npc-a6-flash", {
    propLabel: "在线 Softmax 分块冷却槽",
    relatedWikiIds: ["enable-mlapo-e6204d2b22cd", "weight-nz-mode-b9cf06865b95"],
    greeting: "我在石板上边读边记，整张注意力分数表就不用来回搬了。",
    takeaway:
      "FlashAttention 分块读取 K、V，逐行维护最大值、指数和与输出累加值。遇到更大的分数，就按新最大值调整旧结果的尺度。",
    comparisonLabel: "单头 32768 个位置的完整分数表",
    comparisons: [
      {
        label: "先写出完整分数表",
        value: "32768² × 2 B = 2 GiB",
        detail: "若每项占 2 字节，单头就要写出 2 GiB 再读回。",
      },
      {
        label: "片上分块计算",
        value: "完整分数表写回 0 B",
        detail: "只在片上处理局部分数，仍要计算各位置的注意力。",
      },
    ],
    formulaMono: "旧累加值的缩放因子 = exp(旧最大值 − 新最大值)",
  }),
  insight("npc-a7-collectives", {
    propLabel: "四水轮同步环形接力水渠",
    relatedWikiIds: ["cann-hccl", "hccl-buffer", "ascend-950-execution-interconnect"],
    greeting: "两张卡还是那四个数，换个传法，各自收到的结果就变了。",
    takeaway: "四组示例都从 R0 的 [3, 2] 和 R1 的 [5, 4] 出发。归约会逐项相加，收集和互换只改变数据的去向。",
    comparisonLabel: "两张卡的集合通信结果",
    comparisons: [
      {
        label: "All-Reduce",
        value: "两卡各得 [8, 6]",
        detail: "逐项求和，每张卡都拿到完整结果。",
      },
      {
        label: "Reduce-Scatter",
        value: "R0 [8] · R1 [6]",
        detail: "逐项求和后，各卡只留自己负责的部分。",
      },
      {
        label: "All-Gather",
        value: "两卡各得 [3, 2, 5, 4]",
        detail: "按卡号拼接原始分片，两卡都收齐四个数。",
      },
      {
        label: "All-to-All",
        value: "R0 [3, 5] · R1 [2, 4]",
        detail: "每卡把第一项送往 R0，第二项送往 R1。",
      },
    ],
    formulaMono: "按元素求和　[3, 2] + [5, 4] = [8, 6]",
    triggersFlagship: true,
    lessonKey: "network",
  }),
  insight("npc-a7-tp", {
    propLabel: "先列切后行切双轴锯台",
    relatedWikiIds: [
      "sequence-parallel",
      "fine-grained-tp",
      "context-parallel",
      "glm-5-3-flash-parallel-comm",
    ],
    greeting: "第一刀沿列锯，第二刀顺着行接上，中间就能少等一次。",
    takeaway:
      "两层线性变换分给两张卡。先按列切，第一层的局部输出正好对上第二层按行切的输入，最后才需要把两卡的结果相加。",
    comparisonLabel: "常见切分方式与归约次数",
    comparisons: [
      {
        label: "两层都按行切",
        value: "2 次 All-Reduce",
        detail: "第一层只算出部分和，进入逐元素激活前要先相加。",
      },
      {
        label: "先列切再行切",
        value: "1 次 All-Reduce",
        detail: "各卡能就地做激活，第二层末尾再归约。",
      },
    ],
    formulaMono: "示例两卡归约　3 × 2 + 4 × 3 = 18",
  }),
  insight("npc-a7-pp", {
    propLabel: "分段过山船梯闸",
    relatedWikiIds: ["dynamic-chunked-pp", "kvpp"],
    greeting: "第一艘船刚过上闸，第二艘就能跟上，两段船梯都忙起来了。",
    takeaway:
      "示例把 32 层模型分成等时的两段，各管 16 层。忽略传输时，微批越多，流水线开头和结尾的空转时间占比越小。",
    comparisonLabel: "两张卡合计的忙碌时间",
    comparisons: [
      {
        label: "1 个微批",
        value: "忙碌 2 / 4 = 50%",
        detail: "两张卡轮流干活，各空等一拍。",
      },
      {
        label: "3 个微批",
        value: "忙碌 6 / 8 = 75%",
        detail: "后段算第一批时，前段已在算第二批。",
      },
    ],
    formulaMono: "两段流水线的空转比例 = 1 / (微批数 + 1)",
  }),
  insight("npc-a7-dp", {
    propLabel: "DP 并行双副本码头",
    relatedWikiIds: ["dp-request-routing", "balance-scheduling", "cluster-serving"],
    greeting: "两座码头只有左岸接到客人，右岸有时也得跟着开船。",
    takeaway:
      "数据并行把请求分给不同副本。若专家通信跨越两个副本，没接到请求的一方也要执行空步，才能和同伴一起完成集合通信。",
    comparisonLabel: "空闲副本 DP1 的两种情况",
    comparisons: [
      {
        label: "稠密模型独立运行",
        value: "0 条请求 · 0 次前向",
        detail: "两边各算各的，DP1 可等下一条请求。",
      },
      {
        label: "MoE 跨副本共享专家",
        value: "0 条请求 · 1 次空步",
        detail: "DP1 用占位输入参与本轮专家通信，DP0 才能继续。",
      },
    ],
    formulaMono: "同一批请求　DP0 有 1 条，DP1 有 0 条",
  }),
  insight("npc-a7-ep", {
    propLabel: "EP 分发回收与 EPLB 驿站",
    relatedWikiIds: ["eplb", "large-scale-ep", "moe-comm-dispatch", "moe-fault-recovery"],
    greeting: "每座驿站分到的专家一样多，来找三号专家的信却堆成了山。",
    takeaway:
      "专家并行先按路由分发词元激活，再收回并合并输出。最忙的卡会拖慢整批，专家负载均衡（EPLB）可以增加热门专家的副本来分流。",
    comparisonLabel: "热门专家的负载分布",
    comparisons: [
      {
        label: "单卡承接",
        value: "R2 处理 400 个",
        detail: "其他卡先算完，也得等这批结果回来。",
      },
      {
        label: "两卡均分",
        value: "R2、R3 各处理 200 个",
        detail: "多存一份专家权重，每卡分到的热门词元减半。",
      },
    ],
    formulaMono: "本例专家 3 的总流量 = 400 个词元",
  }),
  insight("npc-a7-ferryman", {
    propLabel: "Mooncake 跨溪 KV 摆渡码头",
    relatedWikiIds: ["mooncake-connector", "epd-disaggregation", "dyntra-lb", "glm-5-3-flash-pd-and-offload"],
    greeting: "预填充和解码分在两岸，长筏不再堵住小船，运缓存却也要花时间。",
    takeaway:
      "MooncakeConnectorV1 由解码端 D 拉取 KV，读取尝试结束就通知 P 端回收源块，成功后才可继续。Layerwise 则由预填充端 P 逐层推送。",
    comparisonLabel: "输入长度与跨岸交接成本",
    comparisons: [
      {
        label: "短输入、慢网",
        value: "64 个词元",
        detail: "预填充本来就短，交接耗时可能超过省下的等待。",
      },
      {
        label: "长输入、高速网",
        value: "8192 个词元",
        detail: "长预填充与解码隔开，解码间隔更有机会保持平稳。",
      },
    ],
    formulaMono: "KV 传输时间下界 = KV 字节数 / 链路带宽",
  }),
  insight("npc-a8-harbormaster", {
    propLabel: "60.96 GiB 透明刻度干船坞",
    relatedWikiIds: ["npu-worker-lifecycle", "graph-mode-layer", "acl-graph", "npugraph-ex"],
    greeting: "池子挖得越满，最后录图能用的空地就越少。",
    takeaway:
      "设可见显存 T 和初始空闲量 F 都是 60.96 GiB。预算用满后，录图余量为 F − u × T。示例中 3 号卡还需 6 GiB，余量不足就会启动失败。",
    comparisonLabel: "利用率上限 u 与录图余量",
    comparisons: [
      {
        label: "u = 0.92",
        value: "KV 9.48 GiB · 余 4.88 GiB",
        detail: "录图还差 1.12 GiB，分配失败。",
      },
      {
        label: "u = 0.85",
        value: "KV 5.22 GiB · 余 9.14 GiB",
        detail: "KV 池缩小，录图后还剩约 3.14 GiB。",
      },
    ],
    formulaMono: "非 KV 开销 46.6 GiB，KV 池 ≈ (60.96 × u − 46.6) GiB",
    triggersFlagship: true,
  }),
  insight("npc-a8-quartermaster", {
    propLabel: "容器挂载与起服排雷清单架",
    relatedWikiIds: [
      "core-cli-params",
      "v034-release-baseline",
      "ascend-config-system",
      "ascend-patch-system",
      "ascend-compilation-config-96a1ca690f23",
      "xlite-graph-config-cd5386561912",
    ],
    greeting: "两艘船能照同一张清单装货，但得各自停在分好的泊位。",
    takeaway:
      "同机启动两个独立实例时，先核对版本和设备挂载，再分开配置可见卡号与监听端口。启动后还要核对生效日志，发真实推理请求验证。",
    comparisonLabel: "起服参数核对表（全园藏书亭 · 54 枚铜轮）",
    comparisons: [
      {
        label: "实例 A",
        value: "设备 0 · 端口 8000",
        detail: "先从启动日志确认实例实际看见的卡。",
      },
      {
        label: "实例 B",
        value: "设备 1 · 端口 8001",
        detail: "换一张可见卡和一个端口，再分别验证响应。",
      },
    ],
    formulaMono: "示例　2 个实例 · 2 张卡 · 2 个监听端口",
  }),
  insight("npc-a8-buoy", {
    propLabel: "两秒窗 SLO 压测航标池与 A2 碑",
    relatedWikiIds: [
      "glm-5-3-flash-baseline",
      "aisbench-and-evalscope",
      "inference-capacity-and-reliability",
      "inference-performance-walkthrough",
    ],
    greeting: "两秒钟里我发了六艘船，最后一艘到 2050ms 才靠岸，已经过了计时线。",
    takeaway:
      "本例只统计窗内完成的请求，还要求首词时延不超过 500 ms。E 虽在窗内完成，首词却用了 540 ms，所以达标的只有 A 到 D。",
    comparisonLabel: "2 秒观测窗内的吞吐",
    comparisons: [
      {
        label: "完成请求",
        value: "5 / 2 = 2.5 次/秒",
        detail: "F 在 2050ms 完成，超过 2000ms 窗口。",
      },
      {
        label: "达标请求",
        value: "4 / 2 = 2.0 次/秒",
        detail: "再扣掉首词超标的 E，才是达标吞吐。",
      },
    ],
    formulaMono: "达标吞吐 Goodput = 达标完成数 / 观测时长",
    lessonKey: "benchmark",
  }),
  insight("npc-a8-watchkeeper", {
    propLabel: "防波石堤四联跨溪探照灯塔",
    relatedWikiIds: [
      "inference-performance-troubleshooting",
      "inference-correctness-troubleshooting",
      "msprobe-accuracy-debug",
      "npu-op-timeout-seconds-b0b26172f243",
    ],
    greeting: "三座塔一起报超时，第四座塔的灯却早在两分钟前就灭了。",
    takeaway:
      "对齐各卡时钟，从最后正常点往后找首个异常。本例 3 号卡先在录图时耗尽显存，其他三张卡等不到它，随后才报通信超时。",
    comparisonLabel: "最后正常点为 12:00:03.9",
    comparisons: [
      {
        label: "后续告警 · 0 至 2 号卡",
        value: "12:02:04.2 · EI0002",
        detail: "三张卡等待同伴超时，单看错误码无法定位首错。",
      },
      {
        label: "最早异常 · 3 号卡",
        value: "12:00:04.2 · 显存不足",
        detail: "录图需要 6 GiB，仅余 4.88 GiB，分配失败。",
      },
    ],
    formulaMono: "告警时间差 = 12:02:04.2 − 12:00:04.2 = 120 秒",
  }),
];

const BY_ID = new Map<string, NpcStationDef>(NPC_STATIONS.map((s) => [s.id, s]));
const BY_CHAPTER = new Map<number, NpcStationDef>();
for (const station of NPC_STATIONS) {
  for (const ch of station.spineChapters) {
    if (!BY_CHAPTER.has(ch)) BY_CHAPTER.set(ch, station);
  }
}
const BY_GAME = new Map<GameAliasId, NpcStationDef>();
for (const station of NPC_STATIONS) {
  if (station.gameAlias !== undefined) BY_GAME.set(station.gameAlias, station);
}

export function stationById(id: string): NpcStationDef | undefined {
  return BY_ID.get(id);
}

export function stationsForAct(act: ActId | number): readonly NpcStationDef[] {
  const safeAct = Math.max(1, Math.min(8, Math.trunc(act))) as ActId;
  return NPC_STATIONS.filter((s) => s.act === safeAct);
}

export function stationForChapter(chapter: number): NpcStationDef {
  const clamped = Math.max(1, Math.min(40, Math.trunc(chapter)));
  return BY_CHAPTER.get(clamped) ?? NPC_STATIONS[0]!;
}

export function stationForGameAlias(game: number): NpcStationDef | undefined {
  if (game === 1 || game === 2 || game === 3 || game === 4) {
    return BY_GAME.get(game);
  }
  return undefined;
}
