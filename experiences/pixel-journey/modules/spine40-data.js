/**
 * 《大模型推理之旅》像素沙盘 · 全书八幕 40 篇顺读主线（Spine-40）数据与破招题库模块
 *
 * 运行约定：通过 <script src="./modules/spine40-data.js"></script> 直接加载，
 * 严禁使用 ES Module 的 import / export，统一挂载至 PJ.Spine40。
 */
export function registerSpine40(PJ) {
  // 每个步骤的首项是自动播放时关联的章号，其余章节可从目录进入同一段推演。
  var ACTS_DATA = [
    {
      act: 1,
      shortName: "分词与嵌入",
      phaseChapters: [[2, 1], [3], [4]],
      id: "act-1-text-to-matrix",
      buildingName: "分词与嵌入工坊",
      guardianName: "字节棱镜守卫",
      actTitle: "第一幕 · 一句话怎样变成一张矩阵",
      actSummary:
        "建立两轮前向推理全景，顺着一句短文本走通字节级 BPE 切词、词表查表成矩阵与权重矩阵的批量线性变换。",
      telemetryChannel: "token",
      stops: [
        {
          num: 1,
          prompt: "模型收到一句话后，怎样一步步生成回答？",
          id: "request-overview",
          title: "穿过模型全景：两轮前向与三块硬件地盘",
          coreQuestion: "示例有两个输入和两个输出词元，为什么只写了三个位置的 KV？",
          oneLineInsight:
            "本章示例把「我喜欢」切成两个词元。预填充写入这两份 KV，下一轮送回「猫」再写一份。句号生成后就停止，因此只写了三个位置。",
        },
        {
          num: 2,
          id: "token",
          title: "Token 与分词：聊天模板与字节级 BPE",
          coreQuestion: "一个汉字为什么可能占两个 token？编号和位置能否互换？",
          oneLineInsight:
            "在字节级 BPE 中，一个常用汉字的 UTF-8 字节可能分属多个词元。编号用来查表，位置标记先后顺序，两者作用不同。",
        },
        {
          num: 3,
          shortTitle: "Embedding 查表",
          prompt: "为什么不能用 Token 编号\n直接去乘权重矩阵？",
          id: "embedding",
          title: "Embedding：按编号查表取出向量",
          coreQuestion: "为什么不能直接拿 token 编号去乘权重？第 2 轮为何只查一行嵌入？",
          oneLineInsight:
            "词元编号是行索引。查表取出模型学到的向量，才有后续线性变换的输入。示例中第二轮只送回一个词元，所以只查一行。",
        },
        {
          num: 4,
          prompt: "一张权重矩阵怎样同时变换多行输入向量？",
          id: "matmul-and-weights",
          title: "矩阵乘与权重：输入向量的批量线性变换",
          coreQuestion: "一张权重矩阵怎样同时变换多行输入向量？",
          oneLineInsight:
            "按 Y = XW 的记法，X 的每一行和 W 的每一列做点积。各行使用同一套权重，可以并行算出所有输出行。",
        },
      ],
      challenge: {
        prompt:
          "破招实战拷问：请求「我喜欢」在 Prefill 轮吐出「猫」，在 Decode 轮送入「猫」吐出句号「。」后触发停止。关于这四个位置的编号、嵌入与 KV 缓存，下列哪项判断完全准确？",
        options: [
          {
            label: "A",
            text: "四个位置都已经生成完毕，因此显存里必须同时存满四个位置的 KV，且第 2 轮需重新查四个词的 Embedding。",
            correct: false,
            explain:
              "破招失败！第 2 轮只新输入了「猫」这 1 个 Token，因此只查这一行的 Embedding 并追加它的 KV；句号「。」作为最终输出直接触发停机，从未再次回灌进前向，显存里只写了前三个位置的 KV。",
          },
          {
            label: "B",
            text: "第 2 轮只需为「猫」查一行 Embedding 并写入第 3 格 KV；句号「。」刚吐出即结束，没有写入自己的 KV。",
            correct: true,
            explain:
              "精准破招！Prefill 轮并行算出前两个位置并写入 KV，Decode 轮只为新回灌的「猫」查表算嵌入、补齐第 3 格 KV 并预测出「。」；「。」未再作为输入进入模型，因此整条 4 词文本只落盘 3 格 KV。",
          },
          {
            label: "C",
            text: "Token 编号本身就是带大小关系的特征值，可以直接与权重矩阵相乘，Embedding 查表只是为了给词排序。",
            correct: false,
            explain:
              "破招失败！词表编号只是离散门牌号，编号 100 并不比编号 50 语义大一倍；必须靠 Embedding 按行查出训练学得的稠密向量，后续线性层矩阵乘才能真正提取并重组语义特征。",
          },
        ],
      },
    },
    {
      act: 2,
      shortName: "注意力与 MoE",
      phaseChapters: [[6, 5], [7], [10, 8, 9]],
      id: "act-2-context-in-layer",
      buildingName: "注意力与层叠高塔",
      guardianName: "旋位重影巨像",
      actTitle: "第二幕 · 一行向量怎样读懂前文",
      actSummary:
        "算通缩放点积注意力、RoPE 旋转位置、GQA 头共享、残差与前馈更新、多层残差流递推及 MoE 稀疏专家路由。",
      telemetryChannel: "weight",
      stops: [
        {
          num: 5,
          shortTitle: "Attention 与 QKV",
          id: "attention-qkv",
          title: "Attention 与 Q / K / V：按内容从历史取值",
          coreQuestion: "改变查询向量后，哪些权重随之改变，V 本身变了吗？",
          oneLineInsight:
            "固定键和值，只改变查询，会改变它和各键的打分，进而可能改变注意力权重与加权结果。缓存中的值保持不变。",
        },
        {
          num: 6,
          id: "rope",
          title: "RoPE：用旋转角度把相对距离写进点积",
          coreQuestion: "旋转位置编码怎样把相对位置带进 Q 与 K 的点积分数？",
          oneLineInsight:
            "按各自位置旋转查询与键的分量对。固定内容向量时，旋转给点积带来的位置影响取决于位置差。打分仍然取决于词元内容。",
        },
        {
          num: 7,
          id: "gqa",
          title: "GQA：多查询头共享 K / V 与 TP 复制拐点",
          coreQuestion: "共享 K、V 的查询头如何产生不同的权重？什么时候需要复制 KV？",
          oneLineInsight:
            "同组的查询头分别投影，虽然共用 K、V，注意力分布仍可不同。常见的按头切分方案中，TP 大于 KV 头数且可整除时，需要跨卡复制 KV 头。",
        },
        {
          num: 8,
          shortTitle: "MLP 与残差归一化",
          id: "mlp-residual-norm",
          title: "MLP、残差与 RMSNorm：子层怎样更新 hidden",
          coreQuestion: "逐位置非线性变换、残差相加与归一化在层内怎样配合？",
          oneLineInsight:
            "在采用 Pre-RMSNorm 和 SwiGLU 的子层中，先归一化，再按位置计算增量，最后把增量加回残差分支。",
        },
        {
          num: 9,
          id: "layers-and-hidden",
          title: "层与隐藏表示：hidden 沿残差流逐层递推",
          coreQuestion: "上一层的隐藏向量为什么成为下一层投影 K、V 的输入？",
          oneLineInsight:
            "本层更新的隐藏状态传给下一层。在本章模型中，下一层先归一化再投影出自己的 Q、K、V，各层分别保存 KV。",
        },
        {
          num: 10,
          prompt: "路由器怎么为每条激活选择专家？",
          id: "moe",
          title: "MoE：稀疏路由与按权合并激活专家",
          coreQuestion: "一条激活怎样经路由器选择部分专家参与计算，routed experts 与本次选中子集有何区别？",
          oneLineInsight:
            "路由器为所有候选专家打分，给每个词元选出少数专家，再按权重合并结果。一个专家没被这个词元选中，仍可能处理其他词元。",
        },
      ],
      challenge: {
        prompt:
          "破招实战拷问：部署 Qwen3-30B-A3B（32 个 Q 头、4 个 KV 头，每层 128 选 8 专家）时，工程团队将张量并行从 TP=4 扩大到 TP=8，同时希望继续把单卡 KV 显存减半。关于这一改动，哪项诊断直击要害？",
        options: [
          {
            label: "A",
            text: "TP=8 已超过 4 个 KV 头的上限，每卡保底留 1 个 KV 头会触发 2 份跨卡复制，单卡每词 KV 触底不再缩小。",
            correct: true,
            explain:
              "精准破招！GQA 在 TP ≤ KV 头数时可零复制均分；但 4 个 KV 头遇上 TP=8 会触发 replicas = 8 / 4 = 2 的跨卡复制，单卡仍须存 1 个完整 KV 头，全组总 KV 占用反而翻倍。",
          },
          {
            label: "B",
            text: "因为多个 Q 头共享同一组 K、V，各 Q 头算出的注意力分布必然完全一致，扩大 TP 可以直接把重复的 Q 头裁掉。",
            correct: false,
            explain:
              "破招失败！GQA 共享的是 K、V 缓存而非 Q 投影；每个 Q 头都有独立的权重矩阵，即使读取同一组 K、V 也能关注不同上下文语义，裁掉 Q 头会直接破坏模型表达能力。",
          },
          {
            label: "C",
            text: "MoE 模型的每个 Token 每层都会同时激活全部 128 个专家，只有扩到 TP=8 才能把这 128 个专家全部算完。",
            correct: false,
            explain:
              "破招失败！混淆了候选专家总数（routed experts）与单 Token 激活子集（top-k=8）；路由器每步只挑选 8 个专家参与计算，并非 128 个专家全员开工。",
          },
        ],
      },
    },
    {
      act: 3,
      shortName: "投影与采样",
      phaseChapters: [[11], [12], [12]],
      id: "act-3-next-token",
      buildingName: "词表投影与采样神殿",
      guardianName: "概率天平司命",
      actTitle: "第三幕 · 模型怎样选出下一个词",
      actSummary:
        "看清为何只需切出末行隐藏向量送入 lm_head 打出全词表分数，以及温度、Top-k 与 Top-p 如何拍板最终新编号。",
      telemetryChannel: "token",
      stops: [
        {
          num: 11,
          prompt: "为什么只用最后一行就能算出整张词表的分数？",
          id: "lm-head",
          title: "lm_head：末行隐藏向量投影全词表分数",
          coreQuestion: "为什么只取最后一行隐藏向量乘 lm_head 就能给出整张词表的分数？",
          oneLineInsight:
            "末位可以通过因果注意力利用已有上下文。仅预测下一个词元时，用末位归一化后的隐藏向量和词表中每一项的权重做点积即可。",
        },
        {
          num: 12,
          prompt: "温度和采样范围怎样影响下一个词？",
          id: "sampling",
          title: "Sampling：温度、Top-k 与 Top-p 拍板选词",
          coreQuestion: "温度、top-k 和 top-p 怎样把同一组 logits 变成确定或随机的新编号？",
          oneLineInsight:
            "正温度控制概率的集中程度。Top-k 按数量保留候选，Top-p 按累计概率保留候选。采样前对保留项重新归一化。贪心模式直接取最高分。",
        },
      ],
      challenge: {
        prompt:
          "破招实战拷问：一段 1024 个 Token 的提示词跑完最后一层 Transformer 后，准备输出首个回答 Token。关于 lm_head 计算范围与采样参数的联动效果，以下哪项最符合推理引擎的真实机制？",
        options: [
          {
            label: "A",
            text: "必须把全部 1024 行隐藏向量都乘上 lm_head 再取平均分数，否则会丢失提示词前段的上下文语义。",
            correct: false,
            explain:
              "破招失败！多层因果注意力早已将前文信息逐层汇集到末位隐藏向量中；线上推理若无返回提示词 logprobs 需求，仅切出最后 1 行乘 lm_head 即可，能省下上千倍超大词表矩阵乘开销。",
          },
          {
            label: "B",
            text: "只要把 Top-k 设成 50，即使把温度设为 0，采样器也依然会在前 50 个高分词中随机抽奖，无法做到确定性输出。",
            correct: false,
            explain:
              "破招失败！温度等于 0 会直接进入贪心解码路径（直接取 logits 最大的 Token），不再进行随机抽样，因此不会受 Top-k 或 Top-p 随机截断影响。",
          },
          {
            label: "C",
            text: "常规生成仅取末位 1 行隐藏向量乘 lm_head 得词表 logits；温度调高会使概率更平缓，再经 Top-k / Top-p 剪枝后抽样。",
            correct: true,
            explain:
              "精准破招！仅对末位隐藏向量做词表投影既准确又省算力；随后温度缩放改变分布尖锐度（越低越集中、越高越发散），Top-k 按名次、Top-p 按累计概率截断尾部后再完成选词。",
          },
        ],
      },
    },
    {
      act: 4,
      shortName: "首词与流式输出",
      phaseChapters: [[13, 15], [14], [16]],
      id: "act-4-forward-to-dialogue",
      buildingName: "双阶段对话与流式驿站",
      guardianName: "首词节拍巡官",
      actTitle: "第四幕 · 从一次前向走到一次真实对话",
      actSummary:
        "分清 Prefill 与 Decode 的硬件瓶颈切换、KV Cache 复用容量账、服务三职责与 TTFB / TTFT / SSE 流式上屏口径。",
      telemetryChannel: "kv",
      stops: [
        {
          num: 13,
          id: "prefill",
          title: "Prefill 与 Decode：首词并行与逐词续写",
          coreQuestion: "长提示词预填充与小批量解码的瓶颈为什么可能不同？",
          oneLineInsight:
            "预填充可以同时处理多个输入位置，长输入更容易充分利用算力。小批量常规解码的权重复用较少，更容易受带宽限制。实际瓶颈随负载变化。",
        },
        {
          num: 14,
          id: "kv-cache",
          title: "KV Cache：复读历史省重算与显存容量账",
          coreQuestion: "常规解码刚生成的词元何时才写入 KV？如何按模型参数估算容量？",
          oneLineInsight:
            "常规解码刚产生的词元还没有作为输入。标准注意力每个位置的 KV 字节数等于层数、KV 头数、头维、两份张量和每元素字节数的乘积。",
        },
        {
          num: 15,
          prompt: "从发出请求到看到首字，时间花在哪里？",
          id: "request-journey",
          title: "敲下回车之后：在线请求旅程与首响口径",
          coreQuestion: "一条请求依次经过哪些服务职责，TTFB、TTFT 与 TTFC 分别在哪里停表？",
          oneLineInsight:
            "从同一客户端发出请求起算，首个响应字节对应 TTFB。本例把收到首个有效输出片段作为 TTFT 的终点。首个正文字符可见的时间还受解码和展示影响。",
        },
        {
          num: 16,
          prompt: "整数编号怎样逐步变成屏幕上的文字？",
          id: "streaming-output",
          title: "流式输出：增量反分词与 SSE 帧推送",
          coreQuestion: "模型每步吐出的整数编号怎样经增量反分词与 SSE 变成用户看见的文字？",
          oneLineInsight:
            "输出处理器逐步把编号还原成文字，必要时等待完整字节或暂存可能匹配停止串的尾部。一个 SSE 事件可以包含多个词元，也可能没有正文。",
        },
      ],
      challenge: {
        prompt:
          "破招实战拷问：开启思考模式与流式 SSE 响应后，用户感觉「界面空白转圈很久，但监控面板上的服务端 TTFT 却非常漂亮」。从本幕的指标口径与流式链路看，最合理的根因解释是？",
        options: [
          {
            label: "A",
            text: "服务端 TTFT 在拿到第 1 个输出 Token 编号时就停表了，而该词可能落在思考区或半个 UTF-8 汉字字节里，用户可见正文 TTFC 仍被延迟。",
            correct: true,
            explain:
              "精准破招！服务端 TTFT 统计的是引擎产出首个 Token 编号的时刻；若前端隐藏思考段、命中停止串缓冲，或单个汉字尚未攒齐完整 UTF-8 字节，客户端真正看见正文（TTFC）就会明显晚于 TTFT。",
          },
          {
            label: "B",
            text: "因为 Decode 阶段是算力受限，芯片算完第一个字后必须等整段回答全部生成完毕才能启动 SSE 反分词推送。",
            correct: false,
            explain:
              "破招失败！两处硬伤：一是单请求 Decode 典型受限于显存带宽而非算力，二是流式输出采用增量反分词、边算边按 SSE 帧推送，绝不会等整段回答生成完才发第一帧。",
          },
          {
            label: "C",
            text: "刚输出的首个 Token 还没写入 KV Cache，所以 API Server 必须强制拦截该字，等下一步写完 KV 才敢推给浏览器。",
            correct: false,
            explain:
              "破招失败！首个 Token 在 Prefill 末尾采样得出后就会立即交给输出处理器推流，无需等待下一轮回灌写入 KV Cache；真正造成首字不可见的是增量字节凑齐、停止串扣留或思考内容过滤。",
          },
        ],
      },
    },
    {
      act: 5,
      shortName: "分页与调度",
      phaseChapters: [[18], [19, 21], [17, 20, 22]],
      id: "act-5-shared-machine",
      buildingName: "分页显存与并发调度大厅",
      guardianName: "碎片幽灵与块表典狱长",
      actTitle: "第五幕 · 许多请求怎样共享同一台机器",
      actSummary:
        "从动态并发诱发的显存碎片切入，打通连续批处理、PagedAttention 分页借还、块表寻址、分块预填充、前缀共享与单步调度决策。",
      telemetryChannel: "kv",
      stops: [
        {
          num: 17,
          shortTitle: "连续批处理",
          id: "continuous-batching",
          title: "Continuous Batching：步级退旧补新与一维紧拼",
          coreQuestion: "更换批次成员发生在哪一步？明明还有 token 预算，为什么仍接不进新请求？",
          oneLineInsight:
            "调度器可在每次迭代调整批次。请求结束后归还不再引用的块。剩余词元预算足够时，请求数上限或 KV 块不足仍可能阻止新请求加入。",
        },
        {
          num: 18,
          id: "paged-attention",
          title: "PagedAttention：把 KV 显存切成等长物理块",
          coreQuestion: "总空闲明明大于需求，为什么连续预留仍放不下？分页把浪费收束在哪里？",
          oneLineInsight:
            "总空闲量够，未必有足够长的连续区间。将 KV 按等长块分配后，可以拼接分散的空块。单条连续序列的最后一块仍可能有空槽。",
        },
        {
          num: 19,
          id: "block-table",
          title: "Block Table：逻辑位置到物理槽位的账本",
          coreQuestion: "给定块长与块表，如何把逻辑位置换算成物理槽位？追加位置时何时块表不变？",
          oneLineInsight:
            "用逻辑位置整除块长得到逻辑块号，再查表得到物理块号。余数是块内偏移。写入独占尾块的空槽时无需申请新块。",
        },
        {
          num: 20,
          prompt: "长提示词怎样切块，才能减少解码等待？",
          id: "chunked-prefill",
          title: "Chunked Prefill：超长提示词分步切块混排",
          coreQuestion: "超长提示词怎样按单步预算分摊到多个调度步，减少对并发解码的阻塞？",
          oneLineInsight:
            "分块预填充按单步预算逐段处理长提示词，保留已算出的 KV。最后一段才预测首词。较小的块可能减轻解码等待，也可能推迟长请求的首词。",
        },
        {
          num: 21,
          id: "prefix-caching",
          title: "Prefix Caching：链式整块指纹与末词重算边界",
          coreQuestion: "本地缓存怎样匹配完整前缀块？全命中仍需要计算哪些位置？",
          oneLineInsight:
            "本地前缀缓存按完整块匹配。只存 KV 的全注意力路径需要为首词计算保留至少最后一个位置。按整块对齐时，有时要重算整个尾块。",
        },
        {
          num: 22,
          prompt: "调度器如何分配预算，处理复用和抢占？",
          id: "vllm-scheduler",
          title: "Scheduler：预算、队列、复用与抢占的总枢纽",
          coreQuestion: "预算、队列、前缀复用与抢占怎样汇入单步 Scheduler.schedule() 决策？",
          oneLineInsight:
            "vLLM V1 的常规调度先考虑运行中的请求，再在预算允许时接纳等待请求。前缀命中可减少新计算量。块不足时可能抢占，选择顺序取决于调度策略。",
        },
      ],
      challenge: {
        prompt:
          "破招实战拷问：在昇腾默认 block_size = 128 且开启 Prefix Caching 的服务上，两条请求发送了完全相同的 256 个 Token 提示词。第二条请求进入调度器时，预期会发生什么？",
        options: [
          {
            label: "A",
            text: "256 恰好整除 128，两块 KV 100% 命中后前向计算量直接归零，调度器直接从 KV 缓存里读出首词 logits 返回。",
            correct: false,
            explain:
              "破招失败！KV Cache 只存各层历史 K/V，根本不存末层 hidden 和词表 logits；如果 1 个 Token 都不进前向，引擎就拿不到 logits 选第一个输出词。",
          },
          {
            label: "B",
            text: "由于两条请求的物理块号不同，第二条请求必须把整块显存拷贝一份到连续地址，才能启动 PagedAttention 计算。",
            correct: false,
            explain:
              "破招失败！PagedAttention 正是靠块表（Block Table）把同一物理块号映射给多条请求，实现零拷贝只读共享，并用引用计数保护该块不被误回收。",
          },
          {
            label: "C",
            text: "命中上限被硬性压在末词之前，受 128 块长整块对齐约束，仅第 1 块被直接复用，第 2 块仍需重算以产出首词 logits。",
            correct: true,
            explain:
              "精准破招！这就是「末词重算铁律」：KV 池不存 logits，至少要留最后 1 个 Token 进前向；因为哈希按 128 整块对齐，256 词只能复用前 128 词（第 1 块），后 128 词必须重新前向算出 logits。",
          },
        ],
      },
    },
    {
      act: 6,
      shortName: "昇腾与 AI Core",
      phaseChapters: [[24, 23], [27, 25, 26], [28, 29]],
      id: "act-6-memory-and-chip",
      buildingName: "昇腾芯片与存储流水熔炉",
      guardianName: "带宽屋顶与双缓冲铸造师",
      actTitle: "第六幕 · 模型要搬多少数据，芯片为什么会等",
      actSummary:
        "从 config.json 算清参数与显存账，用量化与 Roofline 穿透昇腾硬件体系、五级存储层级、AI Core 双缓冲与 FlashAttention 分块省访存。",
      telemetryChannel: "weight",
      stops: [
        {
          num: 23,
          shortTitle: "模型目录与配置",
          prompt: "下载权重前，怎样从配置估算显存需求？",
          id: "hf-model-anatomy",
          title: "读懂模型目录与 config.json：未下权重先算账",
          coreQuestion: "从 config.json 估算权重和 KV 大小时，哪些假设还需要对照模型文件和部署配置？",
          oneLineInsight:
            "读取层数、词表、投影尺寸、专家数及权重是否共享，结合存储精度估算容量。再核对权重索引、量化元数据和运行时开销。",
        },
        {
          num: 24,
          prompt: "位宽和离群值怎样影响量化精度？",
          id: "quantization",
          title: "W8A8 与昇腾量化：位宽压缩、缩放与算子选路",
          coreQuestion: "低比特位宽、缩放因子与离群值怎样同时影响显存体积、计算路径与精度边界？",
          oneLineInsight:
            "降低位宽可减少权重本体字节数。缩放因子和布局仍占空间，离群值会影响精度，实际速度还取决于算子支持和额外转换。",
        },
        {
          num: 25,
          shortTitle: "Roofline 模型",
          id: "roofline-and-metrics",
          title: "Roofline 模型与性能三角：算力墙 vs 带宽墙",
          coreQuestion: "算术强度与硬件脊点怎样区分带宽受限与算力受限？何时证据不足以归因？",
          oneLineInsight:
            "Roofline 的理论上界取计算峰值和带宽乘算术强度中的较小值。判断实际瓶颈还要对照实测流量、耗时和利用率。",
        },
        {
          num: 26,
          shortTitle: "昇腾四族硬件",
          prompt: "一颗 NPU 的算力和带宽分别来自哪里？",
          id: "hardware-devices",
          title: "昇腾四族硬件体系：裸片、板卡与整机互联",
          coreQuestion: "一颗 NPU 裸片、板卡与整机服务器的算力、显存带宽与互联通道各自来自哪里？",
          oneLineInsight:
            "芯片上的计算单元提供算力，HBM 和内存接口影响显存带宽。卡间带宽取决于拓扑及实际通信路径，机内互联和跨机网络要分别看。",
        },
        {
          num: 27,
          prompt: "数据怎样分块搬运才能减少核外访存？",
          id: "memory-hierarchy-and-data-movement",
          title: "存储层级与数据搬运：从 SSD 到片上 SRAM",
          coreQuestion: "数据在 HBM、共享 L2 与片上 SRAM 之间怎样分块搬运以压低核外访存？",
          oneLineInsight:
            "把数据分成能放入片上缓冲的块，在写回前多次复用，减少对 HBM 的访问。块太大也可能挤掉并行处理或双缓冲需要的空间。",
        },
        {
          num: 28,
          prompt: "双缓冲怎样让 AI Core\n同时搬数据和做计算？",
          id: "ai-core",
          title: "AI Core：Cube / Vector 分工与 MTE 双缓冲",
          coreQuestion: "Cube、Vector 与 MTE 双缓冲怎样交接？为什么算子样本中矩阵乘的加速比为 1.312×，整段却只有 1.095×？",
          oneLineInsight:
            "双缓冲让计算当前块与预取下一块重叠。另看 910B3 的量化算子样本，矩阵乘从 256.61 降到 195.61 微秒，计入归一化和动态量化后，整段从 320.19 降到 292.44 微秒。",
        },
        {
          num: 29,
          shortTitle: "FlashAttention",
          prompt: "FlashAttention 怎样避免写回完整的注意力矩阵？",
          id: "ascend-flash-attention",
          title: "FlashAttention 与昇腾算子族：片上 Tiling 与在线 Softmax",
          coreQuestion: "FlashAttention 怎样靠分块与在线 Softmax 避免把完整注意力分数矩阵写回 HBM？",
          oneLineInsight:
            "FlashAttention 分块计算注意力，用在线 Softmax 更新每行最大值、归一化项和输出累加值，避免把完整分数矩阵写回 HBM。浮点舍入可能有差异。",
        },
      ],
      challenge: {
        prompt:
          "破招实战拷问：在 Ascend 910B3 上对某线性层开启 W8A8 动态量化后，纯矩阵乘算子从 256.61 µs 提速到 195.61 µs（快了 1.312 倍），但连同前序 AddRmsNorm 整段却只快了 1.095 倍。下列哪项归因最切中 AI Core 的硬件真相？",
        options: [
          {
            label: "A",
            text: "未提速的 Vector 归一化段耗时仍在，且动态量化新增了额外向量计算，按阿姆达尔定律大幅稀释了整段加速比。",
            correct: true,
            explain:
              "精准破招！W8A8 只加速了 Cube 侧的矩阵乘（MatMulV3 → QuantBatchMatmulV3），前序 AddRmsNorm 仍在 Vector 单元按原速运行，还多出一道 DynamicQuant 量化步骤，共同拉低了端到端提速倍率。",
          },
          {
            label: "B",
            text: "开启 W8A8 后 FlashAttention 不得不把完整的 N×N 注意力分数矩阵写回 HBM，把矩阵乘省下的时间全抵消了。",
            correct: false,
            explain:
              "破招失败！线性投影的 W8A8 量化并不会破坏 FlashAttention 的片上分块与在线 Softmax 机制，两者属于不同算子段，不能混为一谈。",
          },
          {
            label: "C",
            text: "因为单层矩阵乘的算术强度一定高于硬件脊点，只要继续压低位宽到 W4，整段耗时就能无视归一化段线性缩水一半。",
            correct: false,
            explain:
              "破招失败！不仅低并发下矩阵乘常常落在带宽斜坡而非算力屋顶，即便矩阵乘耗时压缩到接近零，前面几十微秒的 Vector 归一化与搬运下限也依然无法靠纯缩位宽消除。",
          },
        ],
      },
    },
    {
      act: 7,
      shortName: "多卡互联与分工",
      phaseChapters: [[33, 34], [35, 30], [35, 31, 32]],
      id: "act-7-multi-device-division",
      buildingName: "多卡互联与集群分工枢纽",
      guardianName: "群组通信与路由仲裁者",
      actTitle: "第七幕 · 一张卡放不下或算不快时怎样分工",
      actSummary:
        "掌握 HCCL 集合通信原语，厘清 TP、PP、DP、EP 四类并行切分与同步代价，客观判断 PD 分离何时增益、何时反噬。",
      telemetryChannel: "comm",
      stops: [
        {
          num: 30,
          prompt: "四种集合通信怎样改变每张卡上的数据？",
          id: "collective-communication",
          title: "通信基础：四大集合原语与跨机带宽悬崖",
          coreQuestion: "All-Reduce、All-Gather、Reduce-Scatter 与 All-to-All 发前发后各卡数据怎样变化？",
          oneLineInsight:
            "All-Reduce 让每卡得到完整归约结果。All-Gather 收齐各分片。Reduce-Scatter 让每卡得到归约结果的一片。All-to-All 按目的卡交换分片。",
        },
        {
          num: 31,
          id: "tensor-parallel",
          title: "Tensor Parallel：先列切后行切与中小批拐点",
          coreQuestion: "为什么线性层成对采用先列切后行切？为什么多卡 TP 在中小批下反而可能更慢？",
          oneLineInsight:
            "在常见的列并行、行并行线性层组合中，第一层输出可直接作为第二层分片的输入，末端再归约。批量小时，通信开销可能抵消计算收益。",
        },
        {
          num: 32,
          prompt: "微批数和流水线阶段数怎样影响气泡？",
          id: "pipeline-parallel",
          title: "流水线并行（PP）：层分段、状态交接与气泡",
          coreQuestion: "按层分段怎样传递激活，流水线气泡为何随微批数与阶段数变化？",
          oneLineInsight:
            "流水线并行把连续层分给不同阶段，阶段间传递激活。总工作量和阶段平衡等条件相同时，增加微批通常能减少流水线填充与排空所占的时间比例。",
        },
        {
          num: 33,
          id: "data-parallel",
          title: "Data Parallel：请求分流与 MoE 空闲组陪跑",
          coreQuestion: "请求怎样分给不同的 DP 副本？什么情况下空闲副本还要参与通信？",
          oneLineInsight:
            "数据并行把请求分给不同副本。若专家通信组跨越多个副本，空闲副本也可能需要执行空步，配合其他副本完成集合通信。",
        },
        {
          num: 34,
          prompt: "EP 怎样分发词元并合并专家的输出？",
          id: "expert-parallel",
          title: "Expert Parallel：分发、回收与长尾负载均衡",
          coreQuestion: "EP 怎样在 dispatch 与 combine 间路由 token？为什么单专家负载与跨机通信会拖慢尾延迟？",
          oneLineInsight:
            "专家并行按路由结果把词元激活分发到对应设备，再回收结果并加权合并。热点专家和跨机传输都可能增加等待。",
        },
        {
          num: 35,
          prompt: "预填充和解码分离后，两个节点怎样交接缓存？",
          id: "pd-disaggregation",
          title: "PD 分离：跨实例 KV 交接与得不偿失边界",
          coreQuestion: "拆分 Prefill 与 Decode 节点怎样交接 KV，什么条件下 PD 分离反而得不偿失？",
          oneLineInsight:
            "预填充和解码使用不同实例，通过连接器交接 KV。长输入对解码的干扰可能减轻。短输入或传输代价较高时，拆分未必划算。",
        },
      ],
      challenge: {
        prompt:
          "破招实战拷问：线上把一个 8B 稠密模型跑在短提示词、中小并发场景下，团队同时尝试了「单卡硬扩到 8 卡 TP」和「拆成同机 1P1D 做 PD 分离」，结果端到端延迟反而双双变差。以下哪项分析同时抓住了两者的根因？",
        options: [
          {
            label: "A",
            text: "8 卡 TP 需要把全部模型权重每步用 All-to-All 在卡间搬运一次，而 PD 分离不支持 PagedAttention 分页块表。",
            correct: false,
            explain:
              "破招失败！TP 权重常驻各自卡上，每层仅对激活做 All-Reduce 而非搬权重；PD 分离也完全基于分页 KV 块号映射做跨实例交接，并非不支持分页。",
          },
          {
            label: "B",
            text: "中小批 8 卡 TP 每层频繁 All-Reduce 的固定通信延迟盖过了计算减半收益；短输入 PD 分离中 KV 跨实例传输与调度开销大于解耦收益。",
            correct: true,
            explain:
              "精准破招！多卡分工永远是「算力/显存红利」与「通信/交接税」的博弈：中小批盲目扩 TP 会让通信占比暴涨，短输入强拆 PD 则让跨实例 KV 传输和协同成本反超混跑收益。",
          },
          {
            label: "C",
            text: "因为稠密模型开启 TP 后空闲卡必须陪跑 MoE 的专家路由，且 PD 分离会把 Prefill 强行退化成逐词 Decode 计算。",
            correct: false,
            explain:
              "破招失败！空闲组陪跑是 MoE 结合 DP+EP 跨组集合通信时的特有要求，稠密模型不存在专家路由；PD 分离的 P 节点依然是整段并行执行 Prefill。",
          },
        ],
      },
    },
    {
      act: 8,
      shortName: "启动与排障",
      phaseChapters: [[37, 36], [40, 39], [38]],
      id: "act-8-production-and-evidence",
      buildingName: "冷启动与线上取证指挥台",
      guardianName: "录图爆仓与末正常点猎手",
      actTitle: "第八幕 · 让模型跑起来，并用证据解释性能",
      actSummary:
        "走通 NPUWorker 六步冷启动与显存预算核算，规范配置起服参数与压测口径，按「最后正常点」完成线上故障取证分诊。",
      telemetryChannel: "danger",
      stops: [
        {
          num: 36,
          shortTitle: "NPUWorker 冷启动",
          id: "npu-worker-lifecycle",
          title: "NPUWorker 冷启动：六步流水线与录图 OOM",
          coreQuestion: "NPUWorker 冷启动的六个阶段怎样衔接？为什么物理 KV 池已经切好，录图时仍可能耗尽显存？",
          oneLineInsight:
            "启动时完成设备与通信初始化、加载权重、试跑和 KV 分配后，图捕获仍可能额外申请显存。需要结合具体版本的预算方式与实际空闲显存检查。",
        },
        {
          num: 37,
          prompt: "怎样从显存总量算出可用的 KV 块数？",
          id: "kv-cache-memory-profiling",
          title: "KV 显存预算核算：试跑摸峰与逐项扣减",
          coreQuestion: "扣除权重、激活峰值与框架开销后，实际可用 KV 块池怎样一步步核算出来？",
          oneLineInsight:
            "按可见显存和利用率上限估算预算，扣除权重、试跑峰值及其他开销。简化的同规格块池用剩余字节数除以每块字节数，再向下取整。",
        },
        {
          num: 38,
          prompt: "起服时如何避免环境变量和命令行参数冲突？",
          id: "ascend-env-and-serve",
          title: "昇腾起服清单：容器挂载、环境变量与参数排雷",
          coreQuestion: "起服时怎样组合环境变量与核心 CLI 参数，避开静默覆盖与启动冲突？",
          oneLineInsight:
            "先核对版本支持的参数与环境变量，区分共同配置和各实例专用配置。启动后检查生效配置、就绪状态及实际请求结果。",
        },
        {
          num: 39,
          prompt: "怎样保证不同压测结果可以直接比较？",
          id: "inference-benchmarking",
          title: "推理性能压测：口径对齐与防失真对照",
          coreQuestion: "压测时怎样控制输入输出分布与并发度，才不会拿失真数字误判吞吐与延迟？",
          oneLineInsight:
            "固定模型、输入输出长度、缓存条件和发压方式。约定测量起止点、失败和跨窗请求的处理方式，再对比吞吐、延迟与达标吞吐。",
        },
        {
          num: 40,
          prompt: "遇到故障时，如何从最后正常点找出首错？",
          id: "inference-troubleshooting",
          title: "推理排障入口：定界「最后正常点」与首错取证",
          coreQuestion:
            "遇到 OOM、挂死或尾延迟飙升时，怎样按「最后正常点」收集首错证据、缩小故障范围并确定下一份该取的证据？",
          oneLineInsight:
            "先对齐各卡时钟，从最后正常点核对最早异常、调用栈和资源记录。通信超时可能由另一张卡先失败引起，需保留各卡日志验证。",
        },
      ],
      challenge: {
        prompt:
          "破招实战拷问：单卡 Ascend 910B3 部署小模型 Qwen3-0.6B，设置了 --gpu-memory-utilization 0.90。启动日志显示权重加载与试跑均已通过，物理 KV 池也顺利切出 53.47 GiB，却在紧接着的 ACLGraph 录图阶段突发 OOM。最稳妥的根因判断与首步处置是？",
        options: [
          {
            label: "A",
            text: "权重体积太大导致第③步装不下，应当立刻开启 W8A8 量化并把 --gpu-memory-utilization 继续提高到 0.95。",
            correct: false,
            explain:
              "破招失败！小模型权重仅约 1.14 GiB 且日志明确已过装权重与建池阶段；继续把利用率拉高到 0.95 会进一步挤爆预算外余量，让录图 OOM 更严重。",
          },
          {
            label: "B",
            text: "录图一定发生了跨机 HCCL 死锁，必须先重装容器驱动并关闭 Prefix Caching 才能解决。",
            correct: false,
            explain:
              "破招失败！单卡场景不存在跨机 HCCL 通信死锁，日志「最后正常点」已经明确指向第⑥步 ACLGraph 捕获期显存不足，关闭前缀缓存并不能释放静态图工作区。",
          },
          {
            label: "C",
            text: "物理 KV 池按 0.90 水位切太满，留给第⑥步 ACLGraph 录图的预算外余量不足；应适当调低利用率（如 0.82~0.85）或收窄捕获档位。",
            correct: true,
            explain:
              "精准破招！按「最后正常点」定位到第⑥步 capture_model()：ACLGraph 录图工作区是从切完 KV 池后的预算外余量（1 − u）支付的；适当调低利用率或先加 --enforce-eager 隔离验证即可迅速破局。",
          },
        ],
      },
    },
  ];

  var TOTAL_STOPS = 40;

  function getActByNumber(actNumber) {
    var num = Number(actNumber);
    for (var i = 0; i < ACTS_DATA.length; i++) {
      if (ACTS_DATA[i].act === num) {
        return ACTS_DATA[i];
      }
    }
    return null;
  }

  function getStopById(stopId) {
    if (!stopId) {
      return null;
    }
    for (var i = 0; i < ACTS_DATA.length; i++) {
      var actObj = ACTS_DATA[i];
      for (var j = 0; j < actObj.stops.length; j++) {
        var stop = actObj.stops[j];
        if (stop.id === stopId) {
          return {
            num: stop.num,
            id: stop.id,
            title: stop.title,
            coreQuestion: stop.coreQuestion,
            oneLineInsight: stop.oneLineInsight,
            act: actObj.act,
            actId: actObj.id,
            actTitle: actObj.actTitle,
            buildingName: actObj.buildingName,
          };
        }
      }
    }
    return null;
  }

  
  PJ.Spine40 = {
    ACTS_DATA: ACTS_DATA,
    TOTAL_STOPS: TOTAL_STOPS,
    getActByNumber: getActByNumber,
    getStopById: getStopById,
  };
}
