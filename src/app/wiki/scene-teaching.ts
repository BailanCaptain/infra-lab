import { swigluTimeline } from "./scene-compute-data";
import { residualFrame } from "./scene-residual-data";
export type TeachingTensor = { name: string; rows: string[][]; active?: number[] | undefined };
export type TeachingFrame = {
  title: string;
  equation: string;
  detail: string;
  tensors: TeachingTensor[];
  operators?: string[];
};

export function spatialTeaching(progress: number): TeachingFrame {
  const phase = swigluTimeline(progress).phase;
  return {
    title: [
      "同一份输入，算出 gate 和 up 两路",
      "gate 变成每个通道的乘数",
      "同通道配对：门控乘数 × 内容",
      "六个通道按权重相加，得到四个输出",
    ][phase]!,
    equation: "g = nW_gate；u = nW_up；h = SiLU(g) ⊙ u；Δ = hW_down",
    detail:
      "完整前馈结构始终保留。输入行与完整权重矩阵展开到旁边，当前权重列突出；同亮的输入项与权重相乘，乘积按顺序排成一行，相加后收回对应输出格。门控按同一通道配对，保留原值轮廓对照改变后的乘积。GLM 的限幅发生在 SiLU 之前，本组示意数未触发限幅。",
    tensors: [],
  };
}
const tensor = (name: string, rows: (string | number)[][], active?: number[]): TeachingTensor => ({
  name,
  rows: rows.map((row) => row.map(String)),
  active,
});

export function modelTeaching(step: number, progress: number) {
  return residualFrame(step, progress);
}

const requestFrames: TeachingFrame[][] = [
  [
    {
      title: "R1 到达：先套模板，再分词",
      equation: "messages → chat template → tokenizer → input_ids",
      detail:
        "客户端发送一句话；API 先补角色与生成前缀，再分词。图中 p₀…p₃ 是正文四位置缩尺，真实模板含 <|assistant|><think>，这句话并非只分成四个 token。",
      tensors: [
        tensor("请求 R1", [["prompt"]]),
        tensor("input_ids", [["p₀", "p₁", "p₂", "p₃"]]),
        tensor("positions", [[0, 1, 2, 3]]),
      ],
    },
    {
      title: "选择执行组：R1 进入 DP0",
      equation: "DP0 等待队列 = [R1]；DP1 = []",
      detail:
        "API 先为 R1 登记输出收集器与增量反分词器，再把请求送入引擎。沿用正文两组空闲、选中 DP0 的条件；MoE 的专家仍跨两组。",
      tensors: [
        tensor("R1 · 4 个输入", [["p₀", "p₁", "p₂", "p₃"]]),
        tensor("DP0 队列", [["R1"]], [0]),
        tensor("DP1 队列", [["空"]]),
      ],
    },
    {
      title: "调度：本步算 4 个，另预留 3 个候选位置",
      equation: "4 + 3 = 7 个位置需求 → 15 个块号",
      detail: "15 个块号来自正文的混合缓存分组规则，不是每 token 一个块；候选预留还不是已生成的输出。",
      tensors: [
        tensor("本步预算", [["p₀", "p₁", "p₂", "p₃"]], [0, 1, 2, 3]),
        tensor("候选预留", [["d₁?", "d₂?", "d₃?"]]),
        tensor("分配块号数", [[15]]),
      ],
    },
    {
      title: "同一计划交给 DP0 的 8 个 worker",
      equation: "input_ids = [p₀…p₃]；positions = [0,1,2,3]",
      detail:
        "8 张卡看到相同的位置计划，随后按 TP 分担计算。调度器已提前登记 4 个已计算位置；这是记账进度，不表示 NPU 此刻已经算完。",
      tensors: [
        tensor("计划 R1", [["p₀", "p₁", "p₂", "p₃"]]),
        tensor(
          "8 个 worker",
          [
            ["r0", "r1", "r2", "r3"],
            ["r4", "r5", "r6", "r7"],
          ],
          [0, 1, 2, 3, 4, 5, 6, 7],
        ),
        tensor("调度预记 / 持有", [[4, 4]]),
      ],
    },
  ],
  [
    {
      title: "Embedding：四个编号，各查一行",
      equation: "[4] 个 ID → [4, 4096] 个数",
      detail: "行对应输入位置，列对应隐藏维度；图中省略中间维度，不虚构模型的真实向量值。",
      tensors: [
        tensor("R1 · input_ids", [["p₀"], ["p₁"], ["p₂"], ["p₃"]]),
        tensor(
          "查表后 · 4 × 4096",
          [
            ["h₀,₀", "…", "h₀,₄₀₉₅"],
            ["h₁,₀", "…", "h₁,₄₀₉₅"],
            ["h₂,₀", "…", "h₂,₄₀₉₅"],
            ["h₃,₀", "…", "h₃,₄₀₉₅"],
          ],
          [9, 10, 11],
        ),
      ],
    },
    {
      title: "四路残差，走过 45 个主干层",
      equation: "[4, 4096] → [4, 4, 4096] → 45 层更新",
      detail: "第一个 4 是位置数，第二个 4 是 residual 流数。每一层更新隐藏表示，输入的四个 ID 保持不变。",
      tensors: [
        tensor("4 个位置", [["p₀", "p₁", "p₂", "p₃"]]),
        tensor("每位置四路", [["r₀"], ["r₁"], ["r₂"], ["r₃"]], [0, 1, 2, 3]),
        tensor("主干层", [["L0", "…", "L44"]]),
      ],
    },
    {
      title: "全位置四路合并与 RMSNorm，再切末位",
      equation: "[4, 4, 4096] → ¼Σ + RMSNorm → [4, 4096]；首 token 仅切位置 3 → [1, 4096]",
      detail:
        "末层先对全部 4 个位置沿 4 路求均值并做最终 RMSNorm，完整 [4, 4096] 留给 MTP 首遍；仅在词表投影生成 y₀ 时切片位置 3，不是先把前三行丢弃。",
      tensors: [
        tensor("归一化输出 · 4 × 4096", [["z₀"], ["z₁"], ["z₂"], ["z₃"]], [0, 1, 2, 3]),
        tensor("切片末位 · 1 × 4096", [["z₃,₀", "…", "z₃,₄₀₉₅"]], [0, 1, 2]),
      ],
    },
    {
      title: "输出头：隐藏向量变成候选分数",
      equation: "[1, 4096] × [4096, 154880] → [1, 154880]",
      detail: "每个分数对应一个词表候选。logits 是未归一化分数；此时还没有选出下一项。",
      tensors: [
        tensor("最后位置 h₃", [["h₀", "…", "h₄₀₉₅"]]),
        tensor("输出头权重", [
          ["W₀,₀", "…", "W₀,ᵥ"],
          ["⋮", "…", "⋮"],
          ["Wₕ,₀", "…", "Wₕ,ᵥ"],
        ]),
        tensor("154880 个 logits", [["ℓ₀", "…", "ℓ₁₅₄₈₇₉"]], [0, 1, 2]),
      ],
    },
  ],
  [
    {
      title: "采样：选出第一个新 token y₀",
      equation: "154880 个 logits → 采样规则 → y₀",
      detail:
        "y₀ 是新选出的 ID，不是 p₃ 的新名字。示例中它可解码为“先”；具体 ID、回答及采样结果由真实运行决定。",
      tensors: [
        tensor("候选分数", [["ℓ₀", "…", "ℓᵥ"]]),
        tensor("已确认输出", [["y₀"]], [0]),
        tensor("引擎已有输入", [["p₀", "p₁", "p₂", "p₃"]]),
      ],
    },
    {
      title: "MTP：首遍 4 行出 d₁?，后两遍单行接力",
      equation:
        "首遍 [h₀…h₃] + [0(pos0清零), p₂, p₃, y₀] ([4,4096]×2 → [4,8192] → [4,4096]) → 末行 d₁?；再猜 d₂?, d₃?",
      detail:
        "首遍把主干 4 行隐藏输出与左移一格的 [p₁,p₂,p₃,y₀] 各自归一化（其中 pos=0 嵌入清零）、拼成 [4,8192] 并投影回 [4,4096]，仅取末行得 d₁?；后两遍单行接力出 d₂?、d₃?，均留在 worker 待验证。",
      tensors: [
        tensor("已确认", [["y₀"]], [0]),
        tensor("待验证 · 留在 worker", [["d₁?", "d₂?", "d₃?"]]),
        tensor("尚未返回", [["d₁", "d₂", "d₃"]]),
      ],
    },
    {
      title: "结果更新与流式返回",
      equation: "引擎持有 5 个 ID；已计算 4 个位置",
      detail:
        "引擎追加 y₀。增量反分词攒够可显示的文字后，通过 SSE（服务端逐段推送的事件流）返回；一个 token 不保证就是一个字或一个网络片段。",
      tensors: [
        tensor("引擎 token 列表", [["p₀", "p₁", "p₂", "p₃", "y₀"]], [4]),
        tensor("已计算 / 持有", [[4, 5]]),
        tensor("客户端", [["增量文字"]]),
      ],
    },
    {
      title: "下一圈：确认的 y₀ 与三个候选一起验证",
      equation: "输入 [y₀,d₁,d₂,d₃]；位置 [4,5,6,7]",
      detail: "确认的 y₀ 与候选身份不同。接下来的画面会把这四个位置送回主模型，演示验证、回退和返回。",
      tensors: [
        tensor("下一步输入", [["y₀", "d₁?", "d₂?", "d₃?"]], [0]),
        tensor("positions", [[4, 5, 6, 7]]),
        tensor("已经返回", [["仅 y₀ 的可显示文字"]]),
      ],
    },
  ],
  [
    {
      title: "首批：y₀ 先变成一小段文字",
      equation: "worker → Engine → API → SSE → 客户端",
      detail:
        "回看 prefill 的输出：Engine 只送回确认的 y₀。API 按 R1 找到增量反分词器，得到“先”，再由输出收集器交给 HTTP 流。首次响应先声明 assistant 角色。",
      tensors: [tensor("已确认", [["y₀"]]), tensor("客户端 content", [["先"]])],
    },
    {
      title: "第二圈：先验证，再返回两个新 token",
      equation: "[y₀,d₁,d₂,d₃] → 接受 d₁、拒绝 d₂ → [y₁,y₂]",
      detail:
        "沿用正文的贪心示例：位置 4 的分数支持 d₁，位置 5 改选 y₂，于是停止检查后续候选，已算计数从 8 回退到 6。确认的两个 ID 再经 Engine、API 反分词，追加到客户端已有的“先”后面；缓存块不在这里释放。",
      tensors: [tensor("本批确认", [["y₁", "y₂"]]), tensor("增量文字", [["解释缓存作用。"]])],
    },
    {
      title: "第三圈：新候选全通过，再返回四个 token",
      equation: "[y₂,d₁′,d₂′,d₃′] → 三个接受 + 一个额外输出",
      detail:
        "从位置 6 继续前向，覆盖上一圈错误候选的位置。假设三个新候选全通过，再使用第四行分数产生额外输出，共确认 y₃…y₆。API 追加可显示文字；本部署未启用 reasoning parser，示例原始 content 保留 </think>。",
      tensors: [tensor("本批确认", [["y₃", "y₄", "y₅", "y₆"]]), tensor("原始 content", [["</think>…答案"]])],
    },
    {
      title: "EOS：先结束请求，再关闭文字流",
      equation: "引擎停止并归还缓存 → finish_reason: stop → [DONE]",
      detail:
        "假设随后生成结束标记 EOS。引擎判停时归还 R1 占用的缓存，再把最终结果发给 API；API 发送 stop 和 [DONE]。EOS 不显示为答案，[DONE] 也不是触发缓存释放的原因。正文下方另演示 200-token 长度上限分支。",
      tensors: [tensor("引擎", [["R1 缓存归还"]]), tensor("最终响应", [["stop"], ["[DONE]"]])],
    },
  ],
];
export function requestTeaching(step: number, progress: number) {
  return requestFrames[step]![Math.min(3, Math.floor(progress * 4))]!;
}
