/**
 * 全书八幕 40 篇零逆序顺读主干（入口 B）。
 *
 * 与 `toc.ts`（206 篇全景知识图鉴与速查字典）正交共存：
 * - `relations` 记录知识点之间的真实依赖关系；
 * - `reading-paths.ts` 定义面向初学者的单线连续顺读路径；
 * - `extensionStart` 为核心问题解决后的唯一温和顺读出口（未设置时顺读至 `## 对照源码` 前），
 *   工程延伸区保持自然展开，不废除深链与全文搜索。
 */

export type ReadingActId =
  | "act-1-text-to-matrix"
  | "act-2-context-in-layer"
  | "act-3-next-token"
  | "act-4-forward-to-dialogue"
  | "act-5-shared-machine"
  | "act-6-memory-and-chip"
  | "act-7-multi-device-division"
  | "act-8-production-and-evidence";

export interface ReadingStop {
  readonly id: string;
  /** 显式物化所属幕次，便于扁平数组直查与按幕筛选；单测强制校验其与父 ReadingAct.id 严格一致 */
  readonly act: ReadingActId;
  /** 工程延伸区首个既有 H2 标题的稳定锚点 slug；省略表示顺读至 `## 对照源码` 前 */
  readonly extensionStart?: string;
  /** 本站顺读完成后读者应能独立回答的核心问题（仅作目标核验与导航，不自动复读于正文首屏） */
  readonly question: string;
}

export interface ReadingAct {
  readonly id: ReadingActId;
  readonly number: number;
  readonly title: string;
  readonly outcome: string;
  readonly stops: readonly ReadingStop[];
}

export interface ReadingPath {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly acts: readonly ReadingAct[];
}

export interface ReadingStopContext {
  readonly path: ReadingPath;
  readonly act: ReadingAct;
  readonly stop: ReadingStop;
  /** 0-based index across all stops in the path */
  readonly index: number;
  readonly total: number;
  readonly prev?: ReadingStop | undefined;
  readonly next?: ReadingStop | undefined;
}

export const PRIMARY_READING_PATH: ReadingPath = {
  id: "follow-one-request",
  title: "跟着一条请求走通推理系统",
  subtitle: "八幕 40 篇零逆序顺读主干：从一句「我喜欢 → 猫。」走到多卡昇腾集群与线上排障",
  acts: [
    {
      id: "act-1-text-to-matrix",
      number: 1,
      title: "第一幕 · 一句话怎样变成一张矩阵",
      outcome: "建立两轮前向全景，走通字节 BPE、查表成矩阵与线性层批量变换",
      stops: [
        {
          id: "request-overview",
          act: "act-1-text-to-matrix",
          extensionStart: "接下来怎么读按四幕主线从单层积木走到生产全案",
          question: "为什么生成四个位置的完整文本，只写了三个位置的 KV？",
        },
        {
          id: "token",
          act: "act-1-text-to-matrix",
          extensionStart: "落到标准部署与模型变体边界",
          question: "一个汉字为什么可能占两个 token？编号和位置能否互换？",
        },
        {
          id: "embedding",
          act: "act-1-text-to-matrix",
          extensionStart: "词表切分约束与运行期边界核对",
          question: "为什么不能直接拿 token 编号去乘权重？第 2 轮为何只查一行嵌入？",
        },
        {
          id: "matmul-and-weights",
          act: "act-1-text-to-matrix",
          extensionStart: "moe嵌入和残差混合也按同一规则算吗",
          question: "一张权重矩阵怎样同时变换多行输入向量？",
        },
      ],
    },
    {
      id: "act-2-context-in-layer",
      number: 2,
      title: "第二幕 · 一行向量怎样读懂前文",
      outcome: "亲手算通缩放点积注意力、旋转位置、KV 头共享、残差前馈、层间递推与稀疏专家选择结构",
      stops: [
        {
          id: "attention-qkv",
          act: "act-2-context-in-layer",
          extensionStart: "昇腾算子执行契约与建层断言边界",
          question: "改变查询向量后，哪些权重随之改变，V 本身变了吗？",
        },
        {
          id: "rope",
          act: "act-2-context-in-layer",
          extensionStart: "旋转参数校验与长上下文边界核对",
          question: "旋转位置编码怎样把相对位置带进 Q 与 K 的点积分数？",
        },
        {
          id: "gqa",
          act: "act-2-context-in-layer",
          extensionStart: "昇腾-fia-原生直读与并行配置边界",
          question: "多个查询头共享同一组 K、V 为何还能算出不同注意力分布？TP 何时触发 KV 复制？",
        },
        {
          id: "mlp-residual-norm",
          act: "act-2-context-in-layer",
          extensionStart: "边界与架构变体限幅-swiglu多流残差-mhc-与稀疏专家",
          question: "逐位置非线性变换、残差相加与归一化在层内怎样配合？",
        },
        {
          id: "layers-and-hidden",
          act: "act-2-context-in-layer",
          extensionStart: "边界与架构变体多流残差-mhc稀疏-moe-与异构层堆叠",
          question: "上一层的隐藏向量为什么成为下一层投影 K、V 的输入？",
        },
        {
          id: "moe",
          act: "act-2-context-in-layer",
          extensionStart: "通信和专家计算之间交接的行怎样排列",
          question: "一条激活怎样经路由器选择部分专家参与计算，routed experts 与本次选中子集有何区别？",
        },
      ],
    },
    {
      id: "act-3-next-token",
      number: 3,
      title: "第三幕 · 模型怎样选出下一个词",
      outcome: "理解为何仅切末行做词表投影，以及贪心与温度概率采样如何拍板新编号",
      stops: [
        {
          id: "lm-head",
          act: "act-3-next-token",
          extensionStart: "出口通信变体与架构扩展边界",
          question: "为什么只取最后一行隐藏向量乘 lm_head 就能给出整张词表的分数？",
        },
        {
          id: "sampling",
          act: "act-3-next-token",
          extensionStart: "高阶采样beamlogprobs-与生成式评分延伸导览",
          question: "温度、top-k 和 top-p 怎样把同一组 logits 变成确定或随机的新编号？",
        },
      ],
    },
    {
      id: "act-4-forward-to-dialogue",
      number: 4,
      title: "第四幕 · 从一次前向走到一次真实对话",
      outcome: "分清首词并行与逐词续写、KV 复用容量账、前端/调度/执行三职责及流式上屏指标",
      stops: [
        {
          id: "prefill",
          act: "act-4-forward-to-dialogue",
          extensionStart: "部署参数与请求边界核对",
          question: "首词预填充与后续逐词续写为什么受限于不同的硬件瓶颈？",
        },
        {
          id: "kv-cache",
          act: "act-4-forward-to-dialogue",
          extensionStart: "不是每种-attention-都存完整的-kv",
          question: "哪一枚 token 已经显示出来，却还没有自己的 KV 缓存？如何按模型参数估算容量？",
        },
        {
          id: "request-journey",
          act: "act-4-forward-to-dialogue",
          extensionStart: "单卡并发的四大痛点与本章阅读路线",
          question: "一条请求依次经过哪些服务职责，TTFB、TTFT 与 TTFC 分别在哪里停表？",
        },
        {
          id: "streaming-output",
          act: "act-4-forward-to-dialogue",
          extensionStart: "隐藏思考少思考和不思考是同一个开关吗",
          question: "模型每步吐出的整数编号怎样经增量反分词与 SSE 变成用户看见的文字？",
        },
      ],
    },
    {
      id: "act-5-shared-machine",
      number: 5,
      title: "第五幕 · 许多请求怎样共享同一台机器",
      outcome: "从动态进退场诱发碎片出发，掌握分页借还、块表寻址、长提示分块、前缀共享与三闸门抢占调度",
      stops: [
        {
          id: "continuous-batching",
          act: "act-5-shared-machine",
          extensionStart: "落到昇腾部署2048-默认批预算aclgraph-补齐与扩展调度器边界",
          question: "更换批次成员发生在哪一步？明明还有 token 预算，为什么仍接不进新请求？",
        },
        {
          id: "paged-attention",
          act: "act-5-shared-machine",
          extensionStart: "上机部署与排错核对",
          question: "总空闲明明大于需求，为什么连续预留仍放不下？分页把浪费收束在哪里？",
        },
        {
          id: "block-table",
          act: "act-5-shared-machine",
          extensionStart: "多缓存组与两层块长分配块和内核页为什么可能不同",
          question: "给定块长与块表，如何把逻辑位置换算成物理槽位？追加位置时何时块表不变？",
        },
        {
          id: "chunked-prefill",
          act: "act-5-shared-machine",
          extensionStart: "昇腾启动配置与报错边界核对",
          question: "超长提示词怎样按单步预算分摊到多个调度步，减少对并发解码的阻塞？",
        },
        {
          id: "prefix-caching",
          act: "act-5-shared-machine",
          extensionStart: "混合注意力模型的多缓存组边界",
          question: "相同前缀为何必须写满整块才能哈希共享？全命中时为何至少留一格进前向？",
        },
        {
          id: "vllm-scheduler",
          act: "act-5-shared-machine",
          extensionStart: "多个-dp-组怎样对齐-prefill-的节奏",
          question: "预算、队列、前缀复用与抢占怎样汇入单步 Scheduler.schedule() 决策？",
        },
      ],
    },
    {
      id: "act-6-memory-and-chip",
      number: 6,
      title: "第六幕 · 模型要搬多少数据，芯片为什么会等",
      outcome:
        "从 config.json 算清规模与位宽成本，用 Roofline 脊点穿透昇腾五级存储、AI Core 流水与 FIA 分块省访存",
      stops: [
        {
          id: "hf-model-anatomy",
          act: "act-6-memory-and-chip",
          extensionStart: "按危害分级排雷目录级暗坑与上线前-5-秒自检",
          question: "下载权重前，怎样仅靠 config.json 推算出模型总参数、权重显存与每词 KV 字节？",
        },
        {
          id: "quantization",
          act: "act-6-memory-and-chip",
          extensionStart: "昇腾量化上线命令配方与参数入口",
          question: "低比特位宽、缩放因子与离群值怎样同时影响显存体积、计算路径与精度边界？",
        },
        {
          id: "roofline-and-metrics",
          act: "act-6-memory-and-chip",
          extensionStart: "指标采集与压测核验闭环",
          question: "算术强度与硬件脊点怎样区分带宽受限与算力受限？何时证据不足以归因？",
        },
        {
          id: "hardware-devices",
          act: "act-6-memory-and-chip",
          extensionStart: "选卡启动与硬件门禁报错排查",
          question: "一颗 NPU 裸片、板卡与整机服务器的算力、显存带宽与互联通道各自来自哪里？",
        },
        {
          id: "memory-hierarchy-and-data-movement",
          act: "act-6-memory-and-chip",
          extensionStart: "存储链路约束与排障核对",
          question: "数据在 HBM、共享 L2 与片上 SRAM 之间怎样分块搬运以压低核外访存？",
        },
        {
          id: "ai-core",
          act: "act-6-memory-and-chip",
          extensionStart: "混合专家单卡接力一个-token-在-vector-与-cube-间怎样交替",
          question: "Cube、Vector 与 MTE 双缓冲怎样交接？为什么矩阵乘快了 1.312 倍，整段只快了 1.095 倍？",
        },
        {
          id: "ascend-flash-attention",
          act: "act-6-memory-and-chip",
          extensionStart: "算子路由配置与启动报错核对",
          question: "FlashAttention 怎样靠分块与在线 Softmax 避免把完整注意力分数矩阵写回 HBM？",
        },
      ],
    },
    {
      id: "act-7-multi-device-division",
      number: 7,
      title: "第七幕 · 一张卡放不下或算不快时怎样分工",
      outcome: "掌握通信原语、TP/PP/DP/EP 的切分与代价边界，客观评估 PD 分离的收益与反例",
      stops: [
        {
          id: "collective-communication",
          act: "act-7-multi-device-division",
          extensionStart: "moe-通信路线mc2-与-allgather",
          question: "All-Reduce、All-Gather、Reduce-Scatter 与 All-to-All 发前发后各卡数据怎样变化？",
        },
        {
          id: "tensor-parallel",
          act: "act-7-multi-device-division",
          extensionStart: "怎么开昇腾-tp-启动配方与排障速查",
          question: "为什么线性层成对采用先列切后行切？为什么多卡 TP 在中小批下反而可能更慢？",
        },
        {
          id: "pipeline-parallel",
          act: "act-7-multi-device-division",
          extensionStart: "常见场景的-pp-部署配方复制即跑",
          question: "按层分段怎样传递激活，流水线气泡为何随微批数与阶段数变化？",
        },
        {
          id: "data-parallel",
          act: "act-7-multi-device-division",
          extensionStart: "常见场景的-dp-部署配方复制即跑",
          question: "前端怎样把整条请求派进 DP 组？为什么 MoE 开启 DP 后空闲组仍必须陪跑？",
        },
        {
          id: "expert-parallel",
          act: "act-7-multi-device-division",
          extensionStart: "怎么开会报什么错与何时别扩-ep",
          question: "EP 怎样在 dispatch 与 combine 间路由 token？为什么单专家负载与跨机通信会拖慢尾延迟？",
        },
        {
          id: "pd-disaggregation",
          act: "act-7-multi-device-division",
          extensionStart: "怎么开昇腾-pd-启动配方与代理联调",
          question: "拆分 Prefill 与 Decode 节点怎样交接 KV，什么条件下 PD 分离反而得不偿失？",
        },
      ],
    },
    {
      id: "act-8-production-and-evidence",
      number: 8,
      title: "第八幕 · 让模型跑起来，并用证据解释性能",
      outcome: "走通冷启动与显存预算、规范起服压测，按最后正常点完成线上分诊",
      stops: [
        {
          id: "npu-worker-lifecycle",
          act: "act-8-production-and-evidence",
          extensionStart: "冷启动步骤在不同硬件与混合状态模型中怎样变化",
          question: "NPUWorker 冷启动的六个阶段怎样衔接？为什么物理 KV 池已经切好，录图时仍可能耗尽显存？",
        },
        {
          id: "kv-cache-memory-profiling",
          act: "act-8-production-and-evidence",
          extensionStart: "如何选择自动比例与固定字节数",
          question: "扣除权重、激活峰值与框架开销后，实际可用 KV 块池怎样一步步核算出来？",
        },
        {
          id: "ascend-env-and-serve",
          act: "act-8-production-and-evidence",
          extensionStart: "容器挂载与起服常见报错核对",
          question: "起服时怎样组合环境变量与核心 CLI 参数，避开静默覆盖与启动冲突？",
        },
        {
          id: "inference-benchmarking",
          act: "act-8-production-and-evidence",
          extensionStart: "读-deepinfer-的性能图先弄清哪些工作被计入",
          question: "压测时怎样控制输入输出分布与并发度，才不会拿失真数字误判吞吐与延迟？",
        },
        {
          id: "inference-troubleshooting",
          act: "act-8-production-and-evidence",
          question:
            "遇到 OOM、挂死或尾延迟飙升时，怎样按「最后正常点」收集首取证据、缩小故障范围并确定下一份该取的证据？",
        },
      ],
    },
  ],
};

export const READING_PATHS: readonly ReadingPath[] = [PRIMARY_READING_PATH];

export const PRIMARY_READING_STOPS: readonly ReadingStop[] = PRIMARY_READING_PATH.acts.flatMap(
  (act) => act.stops,
);

export const PRIMARY_READING_STOP_IDS: readonly string[] = PRIMARY_READING_STOPS.map((stop) => stop.id);

export const PRIMARY_READING_STOP_SET: ReadonlySet<string> = new Set(PRIMARY_READING_STOP_IDS);

export function getReadingStopContext(
  pageId: string,
  path: ReadingPath = PRIMARY_READING_PATH,
): ReadingStopContext | undefined {
  const flat: { act: ReadingAct; stop: ReadingStop }[] = [];
  for (const act of path.acts) {
    for (const stop of act.stops) {
      flat.push({ act, stop });
    }
  }
  const index = flat.findIndex((entry) => entry.stop.id === pageId);
  const current = index >= 0 ? flat[index] : undefined;
  if (!current) return undefined;
  const prev = index > 0 ? flat[index - 1]?.stop : undefined;
  const next = index + 1 < flat.length ? flat[index + 1]?.stop : undefined;
  return {
    path,
    act: current.act,
    stop: current.stop,
    index,
    total: flat.length,
    prev,
    next,
  };
}
