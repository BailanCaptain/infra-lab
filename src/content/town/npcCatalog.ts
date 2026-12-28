import type { ActId } from "../../sim/town/districts";
import { ENCLAVES_BY_ACT } from "../../sim/town/enclaves";
import type { RpgEmoteKind, RpgMechanicSpec, RpgSpriteId } from "../../sim/town/rpgStation";
import type { NpcVisualAnchor } from "../../viz2d/town/npcStations";
import type { Lesson } from "./lessons";

export type GameAliasId = 1 | 2 | 3 | 4;
export type NpcHeadgearId = "none" | "straw_hat" | "goggles" | "scarf" | "apron";
export type NpcHandPropId = "none" | "teacup" | "ledger" | "calipers" | "scroll" | "wrench" | "lantern";
export type NpcIdleRecipeId = "tea" | "read" | "inspect" | "forge" | "watch";

export interface EnclaveOrigin {
  readonly x: number;
  readonly z: number;
  readonly y: number;
}

/**
 * Synced 1:1 with `ACT_ENCLAVES` (`3 · 2 · 3` S-Ribbon in `src/sim/town/enclaves.ts`).
 */
export const DEFAULT_ENCLAVE_CENTERS: Readonly<Record<ActId, EnclaveOrigin>> = {
  1: { x: ENCLAVES_BY_ACT[1].center[0], z: ENCLAVES_BY_ACT[1].center[1], y: ENCLAVES_BY_ACT[1].elevation },
  2: { x: ENCLAVES_BY_ACT[2].center[0], z: ENCLAVES_BY_ACT[2].center[1], y: ENCLAVES_BY_ACT[2].elevation },
  3: { x: ENCLAVES_BY_ACT[3].center[0], z: ENCLAVES_BY_ACT[3].center[1], y: ENCLAVES_BY_ACT[3].elevation },
  4: { x: ENCLAVES_BY_ACT[4].center[0], z: ENCLAVES_BY_ACT[4].center[1], y: ENCLAVES_BY_ACT[4].elevation },
  5: { x: ENCLAVES_BY_ACT[5].center[0], z: ENCLAVES_BY_ACT[5].center[1], y: ENCLAVES_BY_ACT[5].elevation },
  6: { x: ENCLAVES_BY_ACT[6].center[0], z: ENCLAVES_BY_ACT[6].center[1], y: ENCLAVES_BY_ACT[6].elevation },
  7: { x: ENCLAVES_BY_ACT[7].center[0], z: ENCLAVES_BY_ACT[7].center[1], y: ENCLAVES_BY_ACT[7].elevation },
  8: { x: ENCLAVES_BY_ACT[8].center[0], z: ENCLAVES_BY_ACT[8].center[1], y: ENCLAVES_BY_ACT[8].elevation },
};

export interface NpcStationDef {
  readonly id: string;
  readonly act: ActId;
  readonly name: string;
  readonly roleTitle: string;
  readonly sprite: RpgSpriteId;
  readonly emote: RpgEmoteKind;
  readonly propLabel: string;
  readonly spineChapters: readonly number[];
  readonly primaryChapter: number;
  readonly primaryWikiId: string;
  readonly relatedWikiIds: readonly string[];
  readonly offsetFromEnclave: { readonly dx: number; readonly dz: number };
  readonly standOffset: { readonly dx: number; readonly dz: number };
  readonly greeting: string;
  readonly takeaway: string;
  readonly formulaMono: string;
  readonly mechanic: RpgMechanicSpec;
  readonly triggersFlagship?: boolean;
  readonly lessonKey?: Lesson;
  readonly gameAlias?: GameAliasId;
  readonly isCozyEasterEgg?: boolean;
  readonly mirror?: boolean;
  readonly variant?: number;
  readonly existingBody?: boolean;
  readonly headgear?: NpcHeadgearId;
  readonly handProp?: NpcHandPropId;
  readonly idleRecipe?: NpcIdleRecipeId;
}

const ACT_1_TO_4_STATIONS: readonly NpcStationDef[] = [
  // ======================== ACT 1 · 北林字坊 (#01–#04, 4 stations) ========================
  {
    id: "npc-a1-courier",
    act: 1,
    name: "阿源",
    roleTitle: "源流递信使",
    sprite: "scholar_down_idle",
    variant: 0,
    headgear: "scarf",
    handProp: "scroll",
    idleRecipe: "read",
    emote: "book",
    propLabel: "两轮递信木盘",
    spineChapters: [1],
    primaryChapter: 1,
    primaryWikiId: "request-overview",
    relatedWikiIds: ["api-server-entry", "request-call-chain", "vllm-v1-shape"],
    offsetFromEnclave: { dx: -3.75, dz: 2 },
    standOffset: { dx: -3.75, dz: 2.95 },
    greeting:
      "欢迎来到溪谷源头！这封「我喜欢」来信设了 `max_tokens=2`，输入两词、输出「猫」「。」两词即满额停机——为什么蓄水池只写了 3 格 KV？",
    takeaway:
      "句号「。」(#1773) 只是普通标点词元（第三、四幕还会继续续写「你呢？」；Qwen3-8B 的 EOS 控制符是 151645）；本例因命中 max_tokens=2 满额停机（遇到真 EOS 同理），末词不再送回下一轮前向，故只写 2+1=3 格 KV。",
    formulaMono: "Prefill(2) + Decode_in(1) = 3 KV slots · 满 max_tokens=2 (或遇真 EOS) 即停",
    mechanic: {
      kind: "tile-slot",
      trayLabel: "两轮前向 KV 记账槽",
      options: [
        {
          id: "four-kv",
          label: "达到 max_tokens=2 吐出的「。」也要再写第 4 格 KV",
          monoTag: "KV = 4 slots",
          correct: false,
          readoutMono: "✕ 已达 max_tokens=2 上限当场停机，末词不会送回下一轮前向",
          feedback:
            "刚采样出的末词触发了 max_tokens=2 停止条件（遇真 EOS=151645 同理），不再做下一轮前向，不写第 4 格 KV！",
        },
        {
          id: "three-kv",
          label: "「我·喜欢」写 2 格 + 送回「猫」写 1 格，「。」满额即停",
          monoTag: "2 + 1 = 3 KV slots",
          correct: true,
          readoutMono: "✓ KV[0..1]=我/喜欢 · KV[2]=猫 · 「。」(#1773) 满 max_tokens=2 停表",
          feedback:
            "一击即中！只有真正作为输入进入前向的词元才写 KV；普通句号若未满长度（如第四幕）仍可继续续写。",
        },
      ],
    },
  },
  {
    id: "npc-a1-carver",
    act: 1,
    name: "墨叔",
    roleTitle: "梓人刻字匠",
    sprite: "carver",
    variant: 0,
    headgear: "apron",
    handProp: "calipers",
    idleRecipe: "inspect",
    emote: "gear",
    propLabel: "活字切词木水车",
    spineChapters: [2],
    primaryChapter: 2,
    primaryWikiId: "token",
    relatedWikiIds: ["vllm-ascend-overview", "vllm-ascend-repo-map"],
    offsetFromEnclave: { dx: 1.4, dz: 1.8 },
    standOffset: { dx: 1.4, dz: 2.7 },
    greeting:
      "字节级 BPE 可不按汉字个数切木牌！生僻字的一个 UTF-8 汉字可能拆成两枚 token——猜猜词牌编号和位置号能互换吗？",
    takeaway:
      "Token ID 是固定词表行号（决定查哪一行语义），Position 是句中先后次序（决定 RoPE 旋转角），互换即乱码。",
    formulaMono: "UTF-8 bytes → BPE merge → token_id ∈ [0, 151936) ≠ position",
    triggersFlagship: true,
    mechanic: {
      kind: "tile-slot",
      trayLabel: "BPE 活字与位置卡槽",
      options: [
        {
          id: "swap-id-pos",
          label: "把词牌 #ID 与句中位置号互换",
          monoTag: "ID ↔ pos",
          correct: false,
          readoutMono: "✕ 查出错误词向量：位置 0 被当成 0 号标点词牌!",
          feedback: "糟啦！词牌编号负责去词表取向量，位置号负责标记语序，两者职责截然不同。",
        },
        {
          id: "bpe-merge",
          label: "「喜+欢」合并为 #9942，保留位置 pos=1",
          monoTag: "id=#9942 · pos=1",
          correct: true,
          readoutMono: "✓ [我 #1516 @0] [喜欢 #9942 @1] [猫 #4081 @2]",
          feedback: "刻得漂亮！高频词合并省序列长度，编号查表、位置记序各司其职。",
        },
      ],
    },
  },
  {
    id: "npc-a1-prism",
    act: 1,
    name: "清岚",
    roleTitle: "三棱司南师",
    sprite: "researcher",
    variant: 1,
    mirror: true,
    headgear: "goggles",
    handProp: "ledger",
    idleRecipe: "read",
    emote: "bulb",
    propLabel: "水晶三棱分光石槽",
    spineChapters: [3],
    primaryChapter: 3,
    primaryWikiId: "embedding",
    relatedWikiIds: ["multimodal-inference", "multimodal-encoder-cache", "lora", "engram-conditional-memory"],
    offsetFromEnclave: { dx: 4.1, dz: 2 },
    standOffset: { dx: 4.1, dz: 2.95 },
    greeting:
      "词牌 #9942 比 #1516 大六倍，能直接拿编号去乘权重吗？来拔动三棱镜插销，看看首轮与续写各查几行表！",
    takeaway:
      "编号大小没有线性语义关系，必须按行查出 4096 维学习向量；解码续写时前文已有 KV，每步只查最新 1 行。",
    formulaMono: "E ∈ ℝ^{151936×4096} · Prefill 查 S 行 vs Decode 查 1 行",
    mechanic: {
      kind: "pin-routing",
      boardLabel: "词表行索引插销板",
      pins: [
        {
          id: "prefill-3",
          label: "首轮读入三词",
          routeMono: "lookup([#1516, #9942, #4081])",
          readoutMono: "取出 3 × 4096 矩阵 (示意 3 × 6 光轨)",
          feedback: "首次没有历史缓存，三个位置并行查出三行嵌入向量。",
        },
        {
          id: "decode-1",
          label: "前两处已有 KV 续写",
          routeMono: "lookup([#4081]) · 仅末词",
          readoutMono: "✓ 仅查 1 × 4096 · 省去前两词重复查表与前向",
          feedback: "精准省工！常规单步解码只送入最新 1 个词元，因此只需查 1 行嵌入表。",
          target: true,
        },
      ],
    },
  },
  {
    id: "npc-a1-loom",
    act: 1,
    name: "鲁矩",
    roleTitle: "行列织梁木匠",
    sprite: "patcher",
    variant: 1,
    headgear: "straw_hat",
    handProp: "wrench",
    idleRecipe: "forge",
    emote: "bolt",
    propLabel: "黄铜行列织梁架",
    spineChapters: [4],
    primaryChapter: 4,
    primaryWikiId: "matmul-and-weights",
    relatedWikiIds: ["pooling-and-non-ar", "prepare-inputs-flow"],
    offsetFromEnclave: { dx: 2.5, dz: 5.25 },
    standOffset: { dx: 2.5, dz: 6.2 },
    greeting:
      "搬一次黄铜权重梁可费劲啦！拉动梭子改变同批输入行数 S，看看同一套权重 W 怎样批量织出所有输出行！",
    takeaway:
      "按 Y = XW，X 的每一行共用同一张权重矩阵 W 做点积——凑成批量一次性扫过权重，算力利用率成倍跃升。",
    formulaMono: "Y[S×d_out] = X[S×d_in] · W[d_in×d_out] · 权重搬 1 次复用 S 行",
    mechanic: {
      kind: "valve-tune",
      knobLabel: "批量输入行数梭阀",
      initialStop: 0,
      stops: [
        {
          id: "s1",
          label: "单行独织",
          valueMono: "S = 1 row",
          readoutMono: "X[1×6] · W[6×4] → Y[1×4] (权重仅用 1 次)",
          insight: "单行向量乘矩阵（GEMV）每搬一次权重只算一行，容易卡在显存带宽。",
          tone: "weight",
        },
        {
          id: "s3",
          label: "三词并织",
          valueMono: "S = 3 rows",
          readoutMono: "✓ X[3×6] · W[6×4] → Y[3×4] (同一套 W 并行算出 3 行!)",
          insight: "三行激活共用同一套权重列点积，正是预填充高吞吐的根基！",
          tone: "success",
          sweetSpot: true,
        },
      ],
    },
  },
];

const ACT_2_TO_4_STATIONS: readonly NpcStationDef[] = [
  // ======================== ACT 2 · 镜台分水 (#05–#10, 5 stations) ========================
  {
    id: "npc-a2-optician",
    act: 2,
    name: "星衡",
    roleTitle: "司天光学师",
    sprite: "optician",
    variant: 0,
    headgear: "goggles",
    handProp: "calipers",
    idleRecipe: "inspect",
    emote: "probe",
    propLabel: "静水聚光镜与旋位星盘",
    spineChapters: [5, 6],
    primaryChapter: 5,
    primaryWikiId: "attention-qkv",
    relatedWikiIds: ["rope", "sparse-attention", "attention-backend-family", "attention-cost"],
    offsetFromEnclave: { dx: 0, dz: 1 },
    standOffset: { dx: 0, dz: 1.95 },
    greeting:
      "只转动查询镜 Q 并加上 RoPE 旋角 Δ = n − m，注意力光束粗细变了——那池底存好的历史 V 晶块本身变了吗？",
    takeaway:
      "改变 Q 只重算 Q·Kᵀ 打分与 Softmax 权重，缓存中的历史 K、V 值纹丝不动；RoPE 让位置影响仅取决于相对距离 n − m。",
    formulaMono: "Attn(Q,K,V) = softmax(R(m)Q · (R(n)K)ᵀ / √d) V · Δ = n − m",
    triggersFlagship: true,
    mechanic: {
      kind: "pin-routing",
      boardLabel: "星盘旋角与 QKV 光路盘",
      pins: [
        {
          id: "v-mutates",
          label: "改 Q 会改写池底历史 V",
          routeMono: "V_cache ← mutate(Q)",
          readoutMono: "✕ 错误：历史 V 一旦写入缓存便保持只读不变",
          feedback: "如果每次新词查询都要改写旧位置的 V，KV 缓存就无法复用啦！",
        },
        {
          id: "rope-qkv",
          label: "旋角 Δ=n−m 变权重，历史 V 只读",
          routeMono: "score(m,n) = f(Q_m, K_n, n − m) · V 只读",
          readoutMono: "✓ 未来词遮蔽 −∞ · Softmax 重分配权重 · V 零改写",
          feedback: "明察秋毫！铜镜偏转只改变各历史水柱的加权比例，池中 V 原封不动。",
          target: true,
        },
      ],
    },
  },
  {
    id: "npc-a2-gqa",
    act: 2,
    name: "汲叔",
    roleTitle: "共享分水井管事",
    sprite: "harbormaster",
    variant: 2,
    headgear: "straw_hat",
    handProp: "ledger",
    idleRecipe: "read",
    emote: "scale",
    propLabel: "四头共井分水盘",
    spineChapters: [7],
    primaryChapter: 7,
    primaryWikiId: "gqa",
    relatedWikiIds: ["mla", "linear-attention"],
    offsetFromEnclave: { dx: -4.25, dz: 4.75 },
    standOffset: { dx: -4.25, dz: 5.7 },
    greeting:
      "32 根查询水管按 4:1 共喝 8 口 KV 水井，每词 KV 缓存字节立降到 25%！但要是把多卡 TP 开到 16 张卡，水井会发生什么拐点？",
    takeaway:
      "GQA 将每词每层 KV 缓存字节压至 MHA 的 25%（省 75%，非整卡总 HBM）；TP > n_kv_heads（如 16 > 8）时须跨卡复制 KV 头。（延伸 MLA 则将 KV 压缩为低秩潜向量 c_KV 并解耦旋转位置键 k^R。）",
    formulaMono: "32 Q : 8 KV → 单词 KV 字节 25% · TP > n_kv 时复制 · MLA: 低秩 c_KV + k^R",
    mechanic: {
      kind: "pin-routing",
      boardLabel: "GQA 分组与 TP 切分阀",
      pins: [
        {
          id: "tp8",
          label: "TP = 8 (每卡 4Q + 1KV)",
          routeMono: "8 cards × 1 KV head/card",
          readoutMono: "总 KV 头 = 8 (零复制 · 相对 MHA 省 75%)",
          feedback: "卡数恰好等于 KV 头数，每张卡独管一口 KV 井，无需复制。",
        },
        {
          id: "tp16",
          label: "TP = 16 (跨过复制拐点!)",
          routeMono: "16 cards > 8 KV heads → 2× 复制",
          readoutMono: "✓ 每口 KV 井复制 2 份 (总存 16 份 · 命中 TP 复制拐点!)",
          feedback: "抓住了 GQA 容量核算的关键陷阱！TP 超出 KV 头数时单卡 KV 不再继续减半。",
          target: true,
        },
      ],
    },
  },
  {
    id: "npc-a2-mlp",
    act: 2,
    name: "砥石",
    roleTitle: "残差合流匠",
    sprite: "forgesmith",
    variant: 1,
    mirror: true,
    headgear: "apron",
    handProp: "wrench",
    idleRecipe: "forge",
    emote: "gear",
    propLabel: "SwiGLU 双门合流槽",
    spineChapters: [8],
    primaryChapter: 8,
    primaryWikiId: "mlp-residual-norm",
    relatedWikiIds: ["glm-5-3-flash-mhc-and-moe"],
    offsetFromEnclave: { dx: 5, dz: 0.5 },
    standOffset: { dx: 5, dz: 1.45 },
    greeting:
      "注意力刚汇聚完前文，子层内部该按什么先后顺序过筛（RMSNorm）、双门非线性（SwiGLU）并汇回残差主溪？",
    takeaway:
      "现代 Pre-RMSNorm 结构先归一化输入，算完 SwiGLU 逐位置增量后，再直接加回未经归一化的干净残差主干。",
    formulaMono: "h' = h + Down(SiLU(Gate(RMSNorm(h))) ⊙ Up(RMSNorm(h)))",
    mechanic: {
      kind: "tile-slot",
      trayLabel: "Pre-Norm 子层管路拼装槽",
      options: [
        {
          id: "kill-res",
          label: "先过 SwiGLU 再把残差一起归一化截断",
          monoTag: "RMSNorm(MLP(h))",
          correct: false,
          readoutMono: "✕ 残差直通车被切断，深层梯度与原表示衰减!",
          feedback: "漏了原路残差相加，深层叠瀑传到第 36 层早就失真啦！",
        },
        {
          id: "pre-norm",
          label: "Pre-RMSNorm → SwiGLU 增量 → 加回原残差 h",
          monoTag: "h + SwiGLU(RMSNorm(h))",
          correct: true,
          readoutMono: "✓ 残差主溪畅通无阻 · 逐位置增量稳健注入",
          feedback: "管路严丝合缝！Pre-RMSNorm 护住深层数值稳定，残差主干直通到底。",
        },
      ],
    },
  },
  {
    id: "npc-a2-layers",
    act: 2,
    name: "拾级",
    roleTitle: "叠瀑传灯学徒",
    sprite: "scholar_notes",
    variant: 1,
    headgear: "scarf",
    handProp: "lantern",
    idleRecipe: "watch",
    emote: "bulb",
    propLabel: "三十六级叠瀑石阶",
    spineChapters: [9],
    primaryChapter: 9,
    primaryWikiId: "layers-and-hidden",
    relatedWikiIds: ["glm-5-3-flash-attention-and-dsa"],
    offsetFromEnclave: { dx: -2, dz: 0.5 },
    standOffset: { dx: -2, dz: 1.45 },
    greeting: "水灯沿 36 级石阶逐层递推——下一层能直接偷用上一层存好的 K、V 吗，还是得拿新 hidden 重新投影？",
    takeaway:
      "每层更新后的 hidden 传给下一层后，必须经该层自己的权重投影出专属 Q_l、K_l、V_l，因此 KV 显存按层数 L 线性累加。",
    formulaMono: "h_{l+1} = Layer_l(h_l) · KV_total = L × n_kv × d_h × 2 × bytes",
    mechanic: {
      kind: "tile-slot",
      trayLabel: "跨层 KV 归属验印台",
      options: [
        {
          id: "share-all",
          label: "36 层共用第 1 层的同一份 K、V",
          monoTag: "KV × 1 layer",
          correct: false,
          readoutMono: "✕ 标准 Transformer 各层语义空间不同，未共享跨层 KV",
          feedback: "标准多层模型里每层都有独立的 W_K、W_V，每一层都得单独存自己的 KV 槽！",
        },
        {
          id: "per-layer",
          label: "本层输出 h_l 作为下一层输入，各层独立存 K_l, V_l",
          monoTag: "KV × 36 layers",
          correct: true,
          readoutMono: "✓ Qwen3-8B: 36 层独立投影并保存各自 KV 账本",
          feedback: "答对啦！这正是为什么算 KV 容量账时第一项就要乘总层数 L。",
        },
      ],
    },
  },
  {
    id: "npc-a2-moe",
    act: 2,
    name: "璇玑",
    roleTitle: "专家分水司闸官",
    sprite: "timekeeper",
    variant: 2,
    mirror: true,
    headgear: "none",
    handProp: "scroll",
    idleRecipe: "inspect",
    emote: "bolt",
    propLabel: "一分八扇形分水转盘",
    spineChapters: [10],
    primaryChapter: 10,
    primaryWikiId: "moe",
    relatedWikiIds: ["glm-5-3-flash", "deepseek-v4-1-flash", "megamoe-shared-expert-fusion-5a99901d47e6"],
    offsetFromEnclave: { dx: 1.6, dz: 2.9 },
    standOffset: { dx: 0.8, dz: 3.4 },
    greeting:
      "教学稀疏层的八口转盘（6 候选专家 + 入口/合流 2 辅助口，独立于稠密 Qwen3-8B）里，词元「猫」只拨开 E2(0.61) 和 E5(0.39)！要是同批来 32 个词，整卡要搬几份专家权重？",
    takeaway:
      "本盘 8 个接口含 1 入口、1 合流口与 6 路候选专家；单词元只激活 Top-2 省 FLOPs，但同批多词元命中的专家并集变大，小中批解码仍可能从 HBM 搬运全部 6 路专家权重！",
    formulaMono: "8口=入口+6专家+合流 · Y = h + 0.61·E₂ + 0.39·E₅ · 批并集 |⋃ TopK(xᵢ)|",
    mechanic: {
      kind: "valve-tune",
      knobLabel: "批次词元并集拨盘",
      initialStop: 0,
      stops: [
        {
          id: "tok1",
          label: "单词元路由",
          valueMono: "Batch = 1 tok",
          readoutMono: "✓ 仅激活 E2, E5 (2/6 专家 · 计算与搬运均省)",
          insight: "单条词元只唤醒 2 个路由专家，其余 4 道支渠滴水不沾。",
          tone: "success",
          sweetSpot: true,
        },
        {
          id: "tok32",
          label: "32 词并发并集",
          valueMono: "Batch = 32 tok",
          readoutMono: "命中并集 6/6 专家! (单步 FLOPs 仍按 Top-2，权重全搬)",
          insight: "虽然每个词仍只算 2 个专家，但全批并集可能把所有专家权重都读一遍！",
          tone: "weight",
        },
      ],
    },
  },

  // ======================== ACT 3 · 浅滩水琴 (#11–#12 + M4, 3 stations) ========================
  {
    id: "npc-a3-lmhead",
    act: 3,
    name: "竹音",
    roleTitle: "司琴切片生",
    sprite: "scholar_down_idle",
    variant: 1,
    headgear: "scarf",
    handProp: "scroll",
    idleRecipe: "read",
    emote: "music",
    propLabel: "末行切片词表水位琴",
    spineChapters: [11],
    primaryChapter: 11,
    primaryWikiId: "lm-head",
    relatedWikiIds: ["enable-pcp-embedding-lmhead-weight-sharding-91c5a17a08c9"],
    offsetFromEnclave: { dx: -3.5, dz: 2.25 },
    standOffset: { dx: -3.5, dz: 3.2 },
    greeting:
      "提示词有 4 行隐藏向量，词表有 151,936 根竹管！只预测下一个词时，为什么要先把前 3 行切掉，只留最后 1 行乘 lm_head？",
    takeaway:
      "因果注意力已把前文信息汇聚进末位隐藏向量；只切末行 [1 × 4096] 乘 [4096 × 151936] 可省去全部历史位置的庞大词表投影。",
    formulaMono: "logits = RMSNorm(H[S−1, :]) · W_headᵀ ∈ ℝ^{1×151936}",
    mechanic: {
      kind: "pin-routing",
      boardLabel: "lm_head 投影切片闸",
      pins: [
        {
          id: "all-rows",
          label: "4 行全乘词表矩阵",
          routeMono: "[4 × 4096] × [4096 × 151936]",
          readoutMono: "4× 算力开销 (仅在索要 prompt_logprobs 时才需开启)",
          feedback: "除非用户显式请求提示词逐位 logprobs，否则前 3 行算出的分数根本不用！",
        },
        {
          id: "last-row",
          label: "仅切末行 H[−1] 投影",
          routeMono: "[1 × 4096] × [4096 × 151936]",
          readoutMono: "✓ 算力立省 75% · 8 根示意候选水柱精准注水",
          feedback: "切得干脆！长提示词下只取末行投影能省下巨量显存峰值与矩阵乘耗时。",
          target: true,
        },
      ],
    },
  },
  {
    id: "npc-a3-sampler",
    act: 3,
    name: "茗心",
    roleTitle: "翠竹茶寮调温师",
    sprite: "sampler",
    variant: 0,
    headgear: "straw_hat",
    handProp: "teacup",
    idleRecipe: "tea",
    emote: "scale",
    propLabel: "黄铜温控阀与 Top-p 竹浮标",
    spineChapters: [12],
    primaryChapter: 12,
    primaryWikiId: "sampling",
    relatedWikiIds: ["sampling-advanced", "batch-invariance"],
    offsetFromEnclave: { dx: 2.5, dz: 2.25 },
    standOffset: { dx: 2.5, dz: 3.2 },
    greeting:
      "口渴的小学徒来讨「采样茶」啦！亲手拧拧温控铜阀 T 和 Top-p 浮标，看看低温定心茶与高温奇思茶怎么改变选词概率！",
    takeaway:
      "低温拉大高分水柱优势（T→0 退化为贪心拍板），高温抹平差距放大随机性；Top-p 截断长尾后必须对保留项重归一化再抽样。",
    formulaMono: "pᵢ = exp(zᵢ / T) / Σ exp(zⱼ / T) · Top-p=0.90 截尾重归一化",
    triggersFlagship: true,
    mechanic: {
      kind: "valve-tune",
      knobLabel: "茶寮采样温度阀 T",
      initialStop: 1,
      stops: [
        {
          id: "t02",
          label: "冰镇定心茶",
          valueMono: "T = 0.20",
          readoutMono: "✓ 「。」99.4% 独占鳌头 · 近乎确定性贪心选词",
          insight: "代码与数学推理常用低温，让最高分候选稳稳胜出！",
          tone: "success",
          sweetSpot: true,
        },
        {
          id: "t10",
          label: "清泉标准茶",
          valueMono: "T = 1.00 · Top-p 0.90",
          readoutMono: "前 3 词累计 90.45% 保留重归一化 · 抽中「。」#1773",
          insight: "标准温度配合 Top-p 核截断，兼顾自然流畅与防胡言乱语。",
          tone: "token",
        },
        {
          id: "t14",
          label: "沸腾奇思茶",
          valueMono: "T = 1.40",
          readoutMono: "水柱被压平 · 冷门尾词概率翻倍跃升!",
          insight: "高温让低分候选也有机会冒头，适合创意发散，但过高容易跑偏。",
          tone: "weight",
        },
      ],
    },
  },
  {
    id: "npc-a3-stencil",
    act: 3,
    name: "规矩",
    roleTitle: "榫卯模具刻工",
    sprite: "patcher",
    variant: 2,
    mirror: true,
    headgear: "goggles",
    handProp: "calipers",
    idleRecipe: "inspect",
    emote: "gear",
    propLabel: "JSON 结构化掩码木模",
    spineChapters: [],
    primaryChapter: 12,
    primaryWikiId: "structured-output",
    relatedWikiIds: ["sampling-advanced", "batch-invariance"],
    offsetFromEnclave: { dx: 0.2, dz: 2.9 },
    standOffset: { dx: 0.2, dz: 3.7 },
    greeting:
      '要是下游账房只收合法 JSON `{"ok": `，哪怕高温沸腾也不能吐出乱括号！试试把有限状态机木模扣到水位琴上！',
    takeaway:
      "结构化输出在采样前按语法状态机生成位掩码（Bitmask），把非法词元的 logit 直接置为 −∞，保证每一步 100% 合法。",
    formulaMono: "z'ᵢ = zᵢ (i ∈ Valid_FSM) else −∞ → Softmax 仅在合法词内抽样",
    mechanic: {
      kind: "tile-slot",
      trayLabel: "语法状态机掩码模具",
      options: [
        {
          id: "post-retry",
          label: "随便采样整篇文本，报错再整句重跑",
          monoTag: "reject & full retry",
          correct: false,
          readoutMono: "✕ 尾延迟爆炸，长 JSON 一处错字全盘白算!",
          feedback: "事后整篇丢弃重算太浪费算力，引擎是在每步采样前直接盖掩码！",
        },
        {
          id: "fsm-mask",
          label: "采样前扣上 FSM 位掩码将非法词置 −∞",
          monoTag: "mask illegal → −∞",
          correct: true,
          readoutMono: "✓ 仅 `true`/`false` 水柱放行 · 非法词概率 = 0.0%",
          feedback: "严丝合缝！配合确定性归约（Batch Invariance）更能让同输入跨批复现一致。",
        },
      ],
    },
  },

  // ======================== ACT 4 · 上埠舟行 (#13–#16, 3 stations) ========================
  {
    id: "npc-a4-abacus",
    act: 4,
    name: "算珠",
    roleTitle: "蓄渠账房掌柜",
    sprite: "lockkeeper",
    variant: 1,
    headgear: "apron",
    handProp: "ledger",
    idleRecipe: "read",
    emote: "bulb",
    propLabel: "记忆蓄渠与 144KiB 算盘",
    spineChapters: [13, 14],
    primaryChapter: 14,
    primaryWikiId: "kv-cache",
    relatedWikiIds: ["prefill", "speculative-decoding", "kv-cache-quantization", "swa-bounded-replay"],
    offsetFromEnclave: { dx: -0.5, dz: 0.5 },
    standOffset: { dx: 0.45, dz: 0.5 },
    greeting:
      "长筏预填充算力吃紧，小舟单步解码带宽吃紧！拨拨算盘：Qwen3-8B（BF16）每写 1 个位置占多少 KV，刚吐出的末词入库了吗？",
    takeaway:
      "刚采样出的词下一步送回时才写入 KV；Qwen3-8B 每词占 36×8×128×2×2B = 144 KiB（4K 占 576 MiB）。（延伸投机解码用草稿模型连猜 k 词，目标模型一次并行按 min(1, p_target/q_draft) 校验并残差重采样。）",
    formulaMono: "144 KiB/tok · 4K=576 MiB · 投机解码校验: accept = min(1, p_target / q_draft)",
    triggersFlagship: true,
    mechanic: {
      kind: "valve-tune",
      knobLabel: "上下文蓄水刻度尺",
      initialStop: 0,
      stops: [
        {
          id: "ctx4k",
          label: "4K 标准航程",
          valueMono: "4,096 tok",
          readoutMono: "✓ 144 KiB × 4096 = 576 MiB / 请求 (刚吐末词下轮才入库)",
          insight: "留存历史 KV 让生成 4 词的新算位置从 22 个骤降到 7 个！",
          tone: "success",
          sweetSpot: true,
        },
        {
          id: "ctx32k",
          label: "32K 长文巨筏",
          valueMono: "32,768 tok",
          readoutMono: "单条独占 4.50 GiB KV! · 并发一高即顶满显存池",
          insight: "上下文拉长 8 倍，单请求 KV 突破数 GiB，引出第五幕按需分页与前缀共享！",
          tone: "kv",
        },
      ],
    },
  },
  {
    id: "npc-a4-timekeeper",
    act: 4,
    name: "叩钟",
    roleTitle: "首响双钟司辰员",
    sprite: "timekeeper",
    variant: 0,
    headgear: "goggles",
    handProp: "calipers",
    idleRecipe: "watch",
    emote: "game",
    propLabel: "首响双钟计时架",
    spineChapters: [15],
    primaryChapter: 15,
    primaryWikiId: "request-journey",
    relatedWikiIds: ["one-request", "engine-processes"],
    offsetFromEnclave: { dx: -0.5, dz: 4.75 },
    standOffset: { dx: -0.5, dz: 5.7 },
    greeting:
      "在 `v0.30.0` `/v1/chat/completions` 基线下，快船 18 ms 先发含非空 `choices` 的空 `role` 帧，142 ms 才发首个非空正文「。」！`vllm bench serve` 的 TTFT 与客户端立即渲染下的 TTFC 各停在哪一刻？",
    takeaway:
      "在 `v0.30.0` 基线中，`vllm bench serve`（chat 接口）收到首条含非空 `choices` 的 SSE 帧（含 18 ms 的空 `content` `role` 帧）即停表记客户端 TTFT（注：`v0.34.0+` 客户端已改为过滤空 `delta.content`）；而 142 ms 收到首个非空文本「。」，在客户端立即上屏无额外缓冲的教学假设下对应首次内容可见（TTFC）！",
    formulaMono: "v0.30.0 bench TTFT: 首条含 choices 帧 (18ms; v0.34+ 滤空) · 立即渲染 TTFC: 142ms",
    lessonKey: "request",
    mechanic: {
      kind: "beat-forensic",
      promptMono:
        "v0.30.0 chat SSE: 18ms choices:[{delta:{role:'assistant',content:''}}] · 142ms content:'。'",
      suspects: [
        {
          id: "mix-metrics",
          label: "认为 v0.30.0 vllm bench serve 也一定跳过 choices 空内容帧按 142 ms 记 TTFT",
          logMono: "忽略压测器版本差异 (v0.30.0 vs v0.34.0+) 与前端渲染边界",
          readoutMono: "✕ 错判版本口径! v0.30.0 bench 见首条含非空 choices 帧 (18ms) 即停表记 TTFT",
          verdict: "v0.30.0 chat 压测遇到空 role 首帧会记出 18 ms TTFT，直到 v0.34.0+ 才过滤空 delta！",
          isRootCause: false,
        },
        {
          id: "align-ttft-ttfc",
          label:
            "v0.30.0 bench 见含 choices 首帧 (18ms) 记 TTFT（v0.34+ 滤空）；立即渲染下非空正文 (142ms) 为 TTFC",
          logMono: "v0.30.0: 18 ms = first choices SSE · 142 ms = first text (immediate-render TTFC)",
          readoutMono: "✓ 版本与渲染口径严丝合缝：v0.30.0 18ms 停 TTFT · 立即上屏假设下 142ms 停 TTFC!",
          verdict: "停表精准！点下方「专题实验」还能亲手推演排队与前缀复用对首词时延的拆解。",
          isRootCause: true,
        },
      ],
    },
  },
  {
    id: "npc-a4-streamer",
    act: 4,
    name: "顺流",
    roleTitle: "快舟拼字邮差",
    sprite: "ferryman",
    variant: 1,
    mirror: true,
    headgear: "straw_hat",
    handProp: "scroll",
    idleRecipe: "inspect",
    emote: "ferry",
    propLabel: "SSE 增量反分词快舟",
    spineChapters: [16],
    primaryChapter: 16,
    primaryWikiId: "streaming-output",
    relatedWikiIds: ["dspark"],
    offsetFromEnclave: { dx: 5.5, dz: 4 },
    standOffset: { dx: 5.5, dz: 4.95 },
    greeting:
      "字节级分词器刚吐出半个生僻汉字的 UTF-8 前两字节 `E7 8C`，要是立刻发 SSE 给客官，屏幕上会冒出替换符 ` (U+FFFD)` 吗？",
    takeaway:
      "增量反分词器会暂存不完整的 UTF-8 字节与疑似命中停止串（Stop String）的尾部，凑齐合法字符确认不触发停止才推帧，故词元数 ≠ SSE 帧数。",
    formulaMono: "Token IDs → Incremental Detokenizer (hold partial UTF-8 / stop) → SSE",
    mechanic: {
      kind: "tile-slot",
      trayLabel: "快舟字节暂存邮袋",
      options: [
        {
          id: "flush-raw",
          label: "每吐 1 个编号立刻强推 1 帧 SSE",
          monoTag: "1 token = 1 SSE",
          correct: false,
          readoutMono: "✕ 半截字节解码成  (U+FFFD)，停止串前缀也漏发给用户了!",
          feedback: "强行一词一推不仅会摔碎跨 token 汉字，还会把本该截断的停止串漏出去！",
        },
        {
          id: "buffer-utf8",
          label: "暂存残字节与疑似停止串，凑齐合法正文再合并推帧",
          monoTag: "hold & merge frames",
          correct: true,
          readoutMono: "✓ 4 枚词元稳妥合成 3 帧干净正文 SSE「。」「你呢」「？」",
          feedback: "老练邮差！压测数词元吞吐时也要按实际解码词元计，不能简单数 SSE 包个数。",
        },
      ],
    },
  },
];

const ACT_5_TO_6_STATIONS: readonly NpcStationDef[] = [
  // ======================== ACT 5 · 西岸晶格 (#17–#22 + 橘猫露台, 6 stations) ========================
  {
    id: "npc-a5-lockkeeper",
    act: 5,
    name: "闸叔",
    roleTitle: "排班船闸司闸长",
    sprite: "watchkeeper",
    variant: 2,
    headgear: "straw_hat",
    handProp: "lantern",
    idleRecipe: "watch",
    emote: "gear",
    propLabel: "连续批处理双道船闸",
    spineChapters: [17],
    primaryChapter: 17,
    primaryWikiId: "continuous-batching",
    relatedWikiIds: ["short-request-first", "batch-job-aware-scheduler", "concurrent-requests"],
    offsetFromEnclave: { dx: -0.25, dz: -3.7 },
    standOffset: { dx: -0.25, dz: -2.7 },
    greeting:
      "短请求小船 B 刚吐出句号完工啦！明明本步 Token 预算还剩 512 词，为什么岸边候闸的新船 E 有时还是进不了运行水道？",
    takeaway:
      "连续批处理在每步边界即刻退旧补新，但准入需同时满足三道门槛：剩余 token 预算、最大并发序列数 max_num_seqs 与空闲 KV 物理块。",
    formulaMono: "Admit ⟺ budget_left ≥ tok ∧ running < max_num_seqs ∧ free_blocks ≥ need",
    mechanic: {
      kind: "beat-forensic",
      promptMono: "B 完工退闸 · token_budget 剩 512 · 新船 E 仍排队等待",
      suspects: [
        {
          id: "static-wait",
          label: "必须等同批最慢的长船 C 写完才能换批",
          logMono: "Static Batching 旧规",
          readoutMono: "✕ 连续批处理每步迭代边界都能动态退旧补新!",
          verdict: "B 一结束当步就能出闸归还独占块，不用干等长请求 C！",
          isRootCause: false,
        },
        {
          id: "kv-or-seq-cap",
          label: "并发序列槽位已满或空闲 KV 物理块不足",
          logMono: "running == max_num_seqs ∨ free_kv_blocks < E.blocks",
          readoutMono: "✓ 三门槛缺一不可：算力预算够，显存块或并发上限仍会拦船!",
          verdict: "老道司闸长！排查 waiting 队列积压时，别忘了同时核对 KV 块池水位与 max_num_seqs。",
          isRootCause: true,
        },
      ],
    },
  },
  {
    id: "npc-a5-patcher",
    act: 5,
    name: "阿织",
    roleTitle: "晶格块表织线匠",
    sprite: "patcher",
    variant: 0,
    existingBody: true,
    headgear: "apron",
    handProp: "calipers",
    idleRecipe: "inspect",
    emote: "bulb",
    propLabel: "4×4 沉降晶格池与块表织架",
    spineChapters: [18, 19],
    primaryChapter: 19,
    primaryWikiId: "block-table",
    relatedWikiIds: ["paged-attention", "kv-cache-spec", "vllm-kv-block-allocation", "kv-cache-cpu-offload"],
    offsetFromEnclave: { dx: 6.89, dz: 2.71 },
    standOffset: { dx: 6.89, dz: 1.71 },
    greeting:
      "池里块长 128 词，请求 A 的块表记着 [P#4, P#1, P#3]，尾块已写 96 词！快抛铜插销：逻辑位置 pos=300 落在哪，再写 1 词要新块吗？",
    takeaway:
      "逻辑位置整除块长 ⌊300/128⌋=2 查出物理块 P#3、余数 44 为块内偏移；独占尾块未满（96 < 128）时追加词元无需申请新块。",
    formulaMono: "logical = ⌊300/128⌋ = 2 → P#3 · offset = 300 mod 128 = 44",
    triggersFlagship: true,
    gameAlias: 1,
    mechanic: {
      kind: "pin-routing",
      boardLabel: "块表逻辑→物理跳接插销架",
      pins: [
        {
          id: "wrong-block",
          label: "落入 P#1 且立刻新开第 4 块",
          routeMono: "L#1 → P#1 · alloc new",
          readoutMono: "✕ 128..255 才归 L#1 (P#1)，且尾块还有 32 个空位",
          feedback: "再算算整除：2 × 128 = 256，第 300 号位置已经跨进第 3 块（L#2）啦！",
          crystalsLit: [4, 1],
        },
        {
          id: "tail-reuse",
          label: "落入 L#2 → P#3 (偏移 44)，尾块余槽直接续写",
          routeMono: "L#2 → P#3 + 44 · 96→97/128",
          readoutMono: "✓ 命中物理晶格 P#3 · 尾块尚余 31 槽 · 0 新块申请!",
          feedback: "神准织手！非连续物理页消除外部碎片，仅尾块未满处留有少量内部余槽。",
          target: true,
          crystalsLit: [4, 1, 3],
        },
      ],
    },
  },
  {
    id: "npc-a5-operator",
    act: 5,
    name: "阿轮",
    roleTitle: "分块水车调速工",
    sprite: "operator",
    variant: 0,
    existingBody: true,
    headgear: "goggles",
    handProp: "wrench",
    idleRecipe: "forge",
    emote: "bolt",
    propLabel: "黄铜预算拉杆与水轮台",
    spineChapters: [20],
    primaryChapter: 20,
    primaryWikiId: "chunked-prefill",
    relatedWikiIds: ["glm-5-3-flash-kv-and-mtp"],
    offsetFromEnclave: { dx: -3.76, dz: -4.07 },
    standOffset: { dx: -2.8, dz: -3.4 },
    greeting:
      "8K 超长木筏冲过来了，隔壁 1 条在途解码老客 C 正按教学样本 ~19ms 蹦字！快拉预算杆（每步先扣解码 1 词再分预填充），守住老客 ITL ≤ 50ms 线！",
    takeaway:
      "Chunked Prefill 每步先为在途解码预留预算（256−1=255 词分给预填充，8192 词约 33 步过完），只有算完最后一片才吐首词；教学样本下将并发解码 ITL 从 80ms 压回 ~22ms。",
    formulaMono: "budget=256 (解码1+预填255 → ⌈8192/255⌉=33步) · 样本 ITL: 80ms → ~22ms",
    gameAlias: 2,
    mechanic: {
      kind: "valve-tune",
      knobLabel: "单步混排词元预算拉杆",
      initialStop: 2,
      stops: [
        {
          id: "chunk256",
          label: "256 词薄片档",
          valueMono: "budget = 256 tok",
          readoutMono: "✓ 教学样本 ITL ~22 ms ≤ 50 ms · 扣 1 解码词后 8K 长筏分 33 步过轮",
          insight: "薄片混排显著压低并发解码抖动（落入样本目标线内），代价是长请求首词稍晚。",
          tone: "success",
          sweetSpot: true,
        },
        {
          id: "chunk1024",
          label: "1024 词均衡档",
          valueMono: "budget = 1024 tok",
          readoutMono: "教学样本单步抖动 ~39 ms · 算力利用率 MFU 更高",
          insight: "常用折中档位，兼顾矩阵核吞吐与流式解码间隔目标。",
          tone: "action",
        },
        {
          id: "chunk8k",
          label: "16384 词巨额不切块",
          valueMono: "budget = 16384 tok (≥ 8193)",
          readoutMono: "⚠️ 水轮冒烟! 1 解码词 + 8192 预填充单步同塞 (8193 ≤ 16384)，样本第 6 词飙至 80 ms!",
          insight: "总预算 ≥ 8193 时整艘 8K 巨筏无需切块单步挤入前向，同批流式解码遭遇明显停顿！",
          tone: "danger",
        },
      ],
    },
  },
  {
    id: "npc-a5-lotus",
    act: 5,
    name: "荷衣",
    roleTitle: "莲池盖印女学者",
    sprite: "sampler",
    variant: 3,
    mirror: true,
    headgear: "scarf",
    handProp: "teacup",
    idleRecipe: "tea",
    emote: "bulb",
    propLabel: "前缀莲池与链式铜印",
    spineChapters: [21],
    primaryChapter: 21,
    primaryWikiId: "prefix-caching",
    relatedWikiIds: ["kv-pool", "lmcache", "ucm", "rfork"],
    offsetFromEnclave: { dx: -3.5, dz: 3.5 },
    standOffset: { dx: -2.8, dz: 4.2 },
    greeting:
      "块长 128 词时，请求 B 带相同 256 词公共前缀 + 64 词新后缀能整块复用两格（ref: 1→2）；但若请求是一字不差的 256 词完全重复，猜猜能免算几块？",
    takeaway:
      "APC 按 128 词整块指纹匹配且须留至少末 1 词算首词 logits（max_cache_hit_length = N−1）：256t 前缀 + ≥1t 后缀可满复两块；若仅 256t 完全重复，N−1=255 向下整除 128 仅复用第 1 块（128t），第 2 块整块 128t 须重算！",
    formulaMono: "256t+64t → 复用 2 块 · 纯 256t 重复 → ⌊(256−1)/128⌋ = 1 块 (尾块 128t 重算)",
    gameAlias: 3,
    mechanic: {
      kind: "pin-routing",
      boardLabel: "128t 链式整块哈希与 N−1 末词边界台",
      pins: [
        {
          id: "zero-compute",
          label: "纯 256t 完全重复时 0 计算直接吐首词",
          routeMono: "N=256 → max_hit = 255 → ⌊255/128⌋ = 1 块",
          readoutMono: "✕ 池中只存 KV 无 logits；N−1=255 不足两整块，第 2 块 128t 须重算!",
          feedback: "命中 128t 整块对齐的精妙边界！必须保留至少 1 词前向，导致刚巧整除的尾块退回重算。",
        },
        {
          id: "pin-and-tail",
          label: "256t 公共前缀 + 64t 新后缀：整块共扣两块 ref=2，仅算后缀",
          routeMono: "N=320 → reuse 256t (P#4,P#1 ref=2) + compute 64t",
          readoutMono: "✓ 前两整块 256t 零拷贝共享 · 仅 64t 新后缀进模型产出首词!",
          feedback: "通透！直到所有共享请求释放使 ref_cnt 归零，前缀晶格才进入可淘汰队列。",
          target: true,
          crystalsLit: [4, 1],
        },
      ],
    },
  },
  {
    id: "npc-a5-scheduler",
    act: 5,
    name: "枢衡",
    roleTitle: "调度总闸司水官",
    sprite: "researcher",
    variant: 0,
    existingBody: true,
    headgear: "none",
    handProp: "ledger",
    idleRecipe: "read",
    emote: "gear",
    propLabel: "vLLM V1 调度分水总闸",
    spineChapters: [22],
    primaryChapter: 22,
    primaryWikiId: "vllm-scheduler",
    relatedWikiIds: ["vllm-engine-core", "async-scheduling", "request-teardown", "recompute-scheduler"],
    offsetFromEnclave: { dx: 3.9, dz: -3.31 },
    standOffset: { dx: 2.5, dz: -3.8 },
    greeting:
      "单步 `Scheduler.schedule()` 钟声响了：在途请求都要续写 1 词，晶格池偏偏 0 空块！总闸该按什么次序决断？",
    takeaway:
      "vLLM V1 优先调度 Running 队列续写；空闲块枯竭时按默认重算（Recompute）策略抢占队尾释放物理块——且 v0.30.0 默认路径一旦本步发生抢占，当步直接跳过接纳新 Waiting 请求（无抢占时余量再纳 Waiting）。",
    formulaMono: "Running → 缺块抢占(默认重算) → 本步有抢占则跳过 Waiting；无抢占再纳 Waiting",
    mechanic: {
      kind: "tile-slot",
      trayLabel: "单步调度优先级闸板",
      options: [
        {
          id: "admit-first",
          label: "不管在途死活，先放新请求进闸把池子挤爆",
          monoTag: "Waiting before Running",
          correct: false,
          readoutMono: "✕ 全员死锁：半途请求与新请求双双缺块停摆!",
          feedback: "先接纳新请求会导致正在吐字的老请求全部卡死触发雪崩抢占！",
        },
        {
          id: "running-preempt",
          label: "先保 Running（缺块抢占队尾且当步跳过 Waiting；无抢占时余量再纳新）",
          monoTag: "Running → Preempt(skip Waiting) / Admit",
          correct: true,
          readoutMono: "✓ 抢占步专心止血不纳新 · 无抢占步余量准入 Waiting · 稳守状态机!",
          feedback: "稳坐中军帐！牢记 v0.30.0 默认一旦发生抢占，本步绝不同时放新 Waiting 进池争块。",
        },
      ],
    },
  },
  {
    id: "npc-a5-cat",
    act: 5,
    name: "橘猫团子",
    roleTitle: "樱畔留声机守望喵",
    sprite: "cat",
    variant: 0,
    existingBody: true,
    headgear: "none",
    handProp: "none",
    idleRecipe: "watch",
    emote: "music",
    propLabel: "暖阳木露台与黄铜留声机",
    spineChapters: [],
    primaryChapter: 18,
    primaryWikiId: "sleep-mode",
    relatedWikiIds: ["vllm-ascend-for-rl", "paged-attention"],
    offsetFromEnclave: { dx: -6.18, dz: 3.23 },
    standOffset: { dx: -5.3, dz: 3.4 },
    greeting: "呼噜……呼噜……（橘猫团子蜷在黄铜留声机旁晒着樱花暖阳，尾巴尖随着节拍轻轻晃动。）",
    takeaway:
      "溪谷彩蛋 · vLLM Sleep Mode：就像团子原地打盹，RL 训练切换阶段时可一键休眠卸载 NPU 权重与丢弃 KV；910B3 Qwen3-8B Level 1 实测唤醒仅需 ≈2.48s（对比冷启动 95.8s 快 38.6×）！",
    formulaMono: "sleep(level=1) → 释放 HBM · wake_up() ≈ 2.48s vs 冷启 95.8s (38.6×)",
    isCozyEasterEgg: true,
    mechanic: {
      kind: "cozy-companion",
      companionName: "橘猫团子",
      actions: [
        {
          id: "chin-rub",
          label: "轻轻挠挠团子下巴",
          reactionLine: "喵呜~ ♥ 团子翻出毛茸茸肚皮：不接请求时记得开 Sleep Mode 腾出 HBM 给训练哟！",
          readoutMono: "🐾 呼噜指数 +1 · Sleep Mode Level 1 权重迁回 Host 休眠",
        },
        {
          id: "crank-music",
          label: "给黄铜留声机上发条",
          reactionLine: "🎵 清脆溪谷八音盒响起，团子抖抖耳朵原地复工——910B3 实测唤醒仅 ≈2.48s！",
          readoutMono: "🎵 wake_up() ≈ 2.48s (对比冷启 95.8s 快 38.6×) · 进程常驻免重建!",
        },
      ],
    },
  },
  {
    id: "npc-a5-shiba",
    act: 5,
    name: "小柴",
    roleTitle: "溪谷巡桥犬",
    sprite: "cat",
    variant: 1,
    existingBody: true,
    headgear: "scarf",
    handProp: "none",
    idleRecipe: "watch",
    emote: "game",
    propLabel: "西岸青石桥四拍巡游哨",
    spineChapters: [],
    primaryChapter: 22,
    primaryWikiId: "async-scheduling",
    relatedWikiIds: ["continuous-batching", "vllm-scheduler", "speculative-decoding"],
    offsetFromEnclave: { dx: -6.9, dz: 0.9 },
    standOffset: { dx: -7.75, dz: 0.9 },
    greeting:
      "汪！（巡桥柴犬小柴迈着「右后→右前→左后→左前」四拍小碎步停在桥头，歪着毛茸茸脑袋冲你直摇卷尾巴。）",
    takeaway:
      "溪谷彩蛋 · vLLM V1 Async Scheduling：就像小柴前爪探路先占脚印，CPU 趁 NPU 正在算第 k 步前向时提前排好第 k+1 步计划（记 num_output_placeholders 输出占位，Worker 在设备侧原地补齐真值，回传后再核销）——提前的是计划而非前向！1:3 示意 200 步下忙碌比从 ~74.9% 跃升至 ~99.7%。",
    formulaMono: "AsyncScheduler: CPU排k+1 ∥ NPU算k (输出占位+设备侧回填) · 200步示意 ~74.9%→~99.7%",
    isCozyEasterEgg: true,
    mechanic: {
      kind: "cozy-companion",
      companionName: "巡桥犬小柴",
      actions: [
        {
          id: "pat-head",
          label: "摸摸小柴毛茸茸脑袋",
          reactionLine:
            "汪呜~ ♥ 小柴眯眼蹭蹭手心：CPU 趁 NPU 算第 k 步时提前排好 k+1 步计划，提前的是排步计划可不是抢跑前向哟！",
          readoutMono: "🐕 摇尾指数 +1 · AsyncScheduler 记 num_output_placeholders 输出占位",
        },
        {
          id: "four-beat-trot",
          label: "陪小柴练四拍探路步",
          reactionLine:
            "嗒、嗒、嗒、嗒！右后→右前→左后→左前无缝衔接——Worker 在设备侧原地补齐上一轮采样真值，把 CPU 排步气泡藏进前向耗时里！",
          readoutMono: "🐾 1:3 示意 200 步 NPU 忙碌比: 同步 ~74.9% (600/801) → 异步 ~99.7% (600/602)",
        },
        {
          id: "treat-biscuit",
          label: "奖励小柴一块脆骨饼干",
          reactionLine: "咔嚓咔嚓！小柴竖起耳朵叼稳饼干，和露台打盹的橘猫团子一动一静守护西岸中枢石桥！",
          readoutMono: "🦴 batch_queue 在途批次核销完成 · 点「本幕藏书」直达《Async scheduling》!",
        },
      ],
    },
  },

  // ======================== ACT 6 · 西湾铜坊 (#23–#29, 6 stations) ========================
  {
    id: "npc-a6-anatomy",
    act: 6,
    name: "卷尺",
    roleTitle: "拆箱验账员",
    sprite: "scholar_notes",
    variant: 2,
    headgear: "scarf",
    handProp: "ledger",
    idleRecipe: "read",
    emote: "book",
    propLabel: "权重木箱与 config.json 账册",
    spineChapters: [23],
    primaryChapter: 23,
    primaryWikiId: "hf-model-anatomy",
    relatedWikiIds: ["device-memory", "host-memory-and-hugepages", "ascend-model-onboarding"],
    offsetFromEnclave: { dx: -8.5, dz: 5.5 },
    standOffset: { dx: -8.5, dz: 6.45 },
    greeting:
      "几十 GiB 的 safetensors 还没下载，光看几 KB 的 `config.json` 先算显存账时，最容易漏查哪两处机关？",
    takeaway:
      "由层数、隐藏维、中间维、词表与专家数可先算参数体积，但必须核对 `tie_word_embeddings` 是否共享词表权重，以及量化缩放元数据与运行时开销。",
    formulaMono: "Bytes ≈ Params(config.json, tie_embeddings) × bytes_per_param + scales",
    mechanic: {
      kind: "tile-slot",
      trayLabel: "未下权重先算账核验单",
      options: [
        {
          id: "blind-folder",
          label: "只按模型名字里的 8B 乘 2 字节当成总显存需求",
          monoTag: "8 × 2 = 16 GiB 完事",
          correct: false,
          readoutMono: "✕ 漏算词表非共享头、量化索引、激活峰值与 CANN 运行时!",
          feedback: "命名约数往往省略词表/共享专家细节，更不含激活与框架常驻内存！",
        },
        {
          id: "check-config",
          label: "核对层数/头数/专家数/词表共享，再加权重索引与运行时余量",
          monoTag: "config.json + index.json + runtime",
          correct: true,
          readoutMono: "✓ 估算理论显存下界与单词 KV (144KiB)，再结合起服实测复核卡数门槛",
          feedback: "精打细算！理论下界先排掉明显放不下的配置，起服后再用 profile_run 实测核准。",
        },
      ],
    },
  },
  {
    id: "npc-a6-quant",
    act: 6,
    name: "赤锤",
    roleTitle: "铜片轧制匠",
    sprite: "optician",
    variant: 1,
    mirror: true,
    headgear: "goggles",
    handProp: "calipers",
    idleRecipe: "inspect",
    emote: "scale",
    propLabel: "W8A8 低比特轧铜机",
    spineChapters: [24],
    primaryChapter: 24,
    primaryWikiId: "quantization",
    relatedWikiIds: [
      "low-precision-formats",
      "quantization-methods",
      "quantization-evaluation",
      "fuse-norm-quant-65db0ee6a4f3",
    ],
    offsetFromEnclave: { dx: -3, dz: 5.5 },
    standOffset: { dx: -3, dz: 6.45 },
    greeting:
      "把 BF16 厚铜锭轧成 8 位薄铜片，体积立减一半还能走 INT8 Cube 快车道！可激活里突然冒出一根超高离群值毛刺怎么办？",
    takeaway:
      "W8A8 同时压权重体积、省 HBM 搬运并启用低比特矩阵核；面对激活离群值需配合平滑迁移（SmoothQuant）与逐 token 动态缩放护住精度。",
    formulaMono: "BF16(2B) → W8A8(1B + scale) → W4A8(0.5B) · Smooth + Dynamic Per-Token",
    mechanic: {
      kind: "valve-tune",
      knobLabel: "轧机位宽与离群值护甲档",
      initialStop: 0,
      stops: [
        {
          id: "bf16",
          label: "BF16 原生厚锭",
          valueMono: "16-bit (2.0 B/param)",
          readoutMono: "精度基准 · 权重体积 100% · HBM 搬运负担重",
          insight: "无量化损失，但大模型单卡放不下且解码带宽受限。",
          tone: "neutral",
        },
        {
          id: "w8a8-dyn",
          label: "W8A8 动态平滑轧制",
          valueMono: "8-bit (1.0 B/param)",
          readoutMono: "✓ 权重省半 + INT8 Cube 加速 · 动态缩放稳压离群毛刺!",
          insight: "昇腾主力生产甜点档（特别是 MoE 大模型 `w8a8_dynamic`）！",
          tone: "success",
          sweetSpot: true,
        },
        {
          id: "naive-clip",
          label: "粗暴静态硬截断",
          valueMono: "naive static INT8",
          readoutMono: "⚠️ 单根离群值撑爆量程，其余 99% 正常通道被压成 0 阶梯!",
          insight: "没有平滑或逐 token 动态缩放，离群通道会毁掉整层量化分辨率。",
          tone: "danger",
        },
      ],
    },
  },
  {
    id: "npc-a6-roofline",
    act: 6,
    name: "脊点",
    roleTitle: "坡道称重师",
    sprite: "timekeeper",
    variant: 1,
    headgear: "straw_hat",
    handProp: "scroll",
    idleRecipe: "watch",
    emote: "probe",
    propLabel: "双铜轮带宽坡道与 A1 实测碑",
    spineChapters: [25],
    primaryChapter: 25,
    primaryWikiId: "roofline-and-metrics",
    relatedWikiIds: ["ascend-910b3-measured-baseline", "inference-performance-analysis", "ai-qos"],
    offsetFromEnclave: { dx: -8.5, dz: 1 },
    standOffset: { dx: -7.8, dz: 1.7 },
    greeting:
      "两只青箱同样搬 1 GB 数据（500 GB/s 需 2 ms），左轮算 100 GFLOP、右轮算 400 GFLOP（100 TFLOP/s）——推到第 2 ms 谁还在转？",
    takeaway:
      "算术强度低于硬件脊点（左轮 1ms < 2ms）卡在带宽墙，高于脊点（右轮 4ms > 2ms）卡在算力墙；即便搬算完全重叠，耗时也不低于 max(T_mem, T_comp)。",
    formulaMono: "1GB÷500GB/s = 2ms · 100/400 GFLOP÷100T = 1ms/4ms → 下界 max(2, T_c)",
    mechanic: {
      kind: "pin-routing",
      boardLabel: "Roofline 算存脊点天平",
      pins: [
        {
          id: "low-ai",
          label: "左轮 100 GFLOP / 1 GB (小批解码态)",
          routeMono: "访存 2 ms > 计算 1 ms",
          readoutMono: "下界 = 2.0 ms · 受限于 HBM 带宽墙 (铜轮空等来料)",
          feedback: "典型小批量 Decode！光堆算力没用，得靠量化减重或凑批提高权重复用。",
        },
        {
          id: "high-ai",
          label: "右轮 400 GFLOP / 1 GB (越过脊点!)",
          routeMono: "计算 4 ms > 访存 2 ms",
          readoutMono: "✓ 2 ms 时货已搬完但第 2 排仍在算 · 下界 = 4.0 ms (算力受限!)",
          feedback: "一眼看穿 Roofline！旁边的 A1 档案碑收录了 910B3 完整实测基线。",
          target: true,
        },
      ],
    },
  },
  {
    id: "npc-a6-hardware",
    act: 6,
    name: "拓片",
    roleTitle: "昇腾四族博物匠",
    sprite: "carver",
    variant: 1,
    mirror: true,
    headgear: "none",
    handProp: "lantern",
    idleRecipe: "inspect",
    emote: "gear",
    propLabel: "裸片→板卡→整机拓扑沙盘",
    spineChapters: [26],
    primaryChapter: 26,
    primaryWikiId: "hardware-devices",
    relatedWikiIds: ["ascend-950-architecture", "npu-platform", "npu-model-runner", "cpu-binding"],
    offsetFromEnclave: { dx: 4.5, dz: 1 },
    standOffset: { dx: 5.45, dz: 1 },
    greeting:
      "从一颗达芬奇 Die 裸片放大到多机机柜，算力看核、单卡看 HBM——那机内多卡 TP 和跨机 EP 分别走哪条水路？",
    takeaway:
      "芯片计算核决定峰值算力，封装旁 HBM 决定核外访存带宽，机内卡间走高速 HCCS 总线，跨机节点间则跨越 RoCE 网卡带宽悬崖。",
    formulaMono: "On-Chip SRAM > HBM > Intra-Node HCCS > Inter-Node RoCE",
    mechanic: {
      kind: "tile-slot",
      trayLabel: "四级物理带宽层级卡槽",
      options: [
        {
          id: "flat-net",
          label: "跨机网线与机内 HCCS 带宽一样，随便跨机开 TP=16",
          monoTag: "RoCE == HCCS",
          correct: false,
          readoutMono: "✕ 跨机每层 All-Reduce 撞上带宽与延迟悬崖，吞吐骤降!",
          feedback: "机内互联与跨机网络差着数量级，高通信频次的 TP 优先锁在机内高带宽域！",
        },
        {
          id: "hierarchy-match",
          label: "机内高频通信走 HCCS，跨机低频/流水/专家分发走 RoCE",
          monoTag: "Intra HCCS · Inter RoCE",
          correct: true,
          readoutMono: "✓ 拓扑对齐物理带宽阶梯（可去顶栏「硬件」看 5 级 3D 拆解!）",
          feedback: "软硬协同行家！顶栏 `/#/hardware` 还能直接钻进昇腾 Die 内部看数据流。",
        },
      ],
    },
  },
  {
    id: "npc-a6-aicore",
    act: 6,
    name: "百炼",
    roleTitle: "达芬奇司锤总匠",
    sprite: "forgesmith",
    variant: 0,
    headgear: "apron",
    handProp: "wrench",
    idleRecipe: "forge",
    emote: "game",
    propLabel: "MTE 轨道吊斗与方阵冲压铜水锤",
    spineChapters: [27, 28],
    primaryChapter: 28,
    primaryWikiId: "ai-core",
    relatedWikiIds: [
      "memory-hierarchy-and-data-movement",
      "ops-and-kernels",
      "op-to-ai-core",
      "tensor-layout",
    ],
    offsetFromEnclave: { dx: -4.25, dz: 1 },
    standOffset: { dx: -3.3, dz: 1 },
    greeting:
      "910B 分离核里 Cube 锤完矩阵经 FixPipe 落回 GM，再进 UB/Vector 调温！调调片上分块看 18→12 拍双缓冲重叠；再想想 W8A8 量化矩阵乘快 1.312×，为何整段只快 1.095×？",
    takeaway:
      "L1 乒乓双缓冲让 MTE 搬运与 Cube 计算并行重叠（教学时序 18→12 拍，1.5×）；另在 910B3 [2048,4096]×[4096,4096]ᵀ 量化实测中，BF16 MatMulV3(256.61μs) 换 W8A8 QuantBatchMatmulV3(195.61μs) 快 1.312×，但计入 Vector 侧 AddRmsNorm 与 DynamicQuant(31.79μs) 后整段为 320.19→292.45μs（1.095× 阿姆达尔稀释）。",
    formulaMono: "双缓冲重叠: 18→12 拍 (1.5×) · W8A8 实测: 256.61→195.61μs (1.312×) / 全段 1.095×",
    triggersFlagship: true,
    lessonKey: "hardware",
    mechanic: {
      kind: "valve-tune",
      knobLabel: "片上 SRAM 分块与双缓冲阀",
      initialStop: 0,
      stops: [
        {
          id: "tiny-tile",
          label: "碎片小块单缓冲",
          valueMono: "Single Buffer · 18 units",
          readoutMono: "串行耗时 18 拍 (1.0×) · 铜水锤频繁停机等待 HBM 吊斗来料",
          insight: "串行搬一块算一块，昂贵的 Cube 矩阵核大半时间在空转。",
          tone: "weight",
        },
        {
          id: "pingpong-sweet",
          label: "L1 乒乓双缓冲甜点块",
          valueMono: "Ping-Pong 2×Tile · 12 units",
          readoutMono: "✓ 双缓冲压至 12 拍 (1.5× 重叠) · 另 W8A8 实测 1.312× GEMM → 1.095× 全段",
          insight:
            "半容量算当前块、半容量预取下一块实现搬算重叠；全局加速仍受 Vector 非矩阵段阿姆达尔定律约束！",
          tone: "success",
          sweetSpot: true,
        },
        {
          id: "oversize-tile",
          label: "贪大塞满整座 L1",
          valueMono: "1×Giant Tile > ½ SRAM",
          readoutMono: "✕ 挤占第二块缓冲空间，乒乓双缓冲退化回串行停顿!",
          insight: "片上分块不是越大越好——塞太满放不下预取缓冲，反而丢掉流水重叠！",
          tone: "danger",
        },
      ],
    },
  },
  {
    id: "npc-a6-flash",
    act: 6,
    name: "流云",
    roleTitle: "速记冷却师",
    sprite: "lockkeeper",
    variant: 2,
    mirror: true,
    headgear: "scarf",
    handProp: "teacup",
    idleRecipe: "tea",
    emote: "bulb",
    propLabel: "在线 Softmax 分块冷却槽",
    spineChapters: [29],
    primaryChapter: 29,
    primaryWikiId: "ascend-flash-attention",
    relatedWikiIds: ["enable-mlapo-e6204d2b22cd", "weight-nz-mode-b9cf06865b95"],
    offsetFromEnclave: { dx: 4.5, dz: 5.5 },
    standOffset: { dx: 4.5, dz: 6.45 },
    greeting:
      "长序列如果把 `[S × S]` 注意力巨阵写回 HBM 再读回来做 Softmax，水渠早漫顶啦！看我小石板只记哪三样就能边流边算？",
    takeaway:
      "FlashAttention 在片上对 K、V 分块流式扫描，靠在线维护每行运行最大值 mᵢ、指数和 lᵢ 与缩放累加输出 Oᵢ，彻底免去 [S×S] 分数矩阵落盘 HBM。",
    formulaMono: "Online Softmax state: (mᵢ, lᵢ, Oᵢ) in SRAM · 0 [S×S] HBM writeback",
    mechanic: {
      kind: "pin-routing",
      boardLabel: "片上在线 Softmax 速记板",
      pins: [
        {
          id: "dump-ss",
          label: "把完整 [S × S] 分数矩阵先写回 HBM",
          routeMono: "Write S² to HBM → Read S²",
          readoutMono: "✕ 32K 序列单头即爆数 GiB 临时显存与往返带宽!",
          feedback: "朴素注意力正是栽在 S² 中间矩阵的 HBM 读写风暴上！",
        },
        {
          id: "online-rescale",
          label: "片上仅维护 (mᵢ, lᵢ, Oᵢ) 遇新峰值动态重缩放",
          routeMono: "O_new = exp(m_old − m_new)·O_old + P̃·V_tile",
          readoutMono: "✓ 完整 [S×S] 中间矩阵 0 B 写回 HBM · 分块流式显著削减 HBM 往返!",
          feedback: "精妙绝伦！计算复杂度仍为 O(S²d)，但免去了庞大 S×S 中间矩阵落盘与重读。",
          target: true,
        },
      ],
    },
  },
];

const ACT_7_TO_8_STATIONS: readonly NpcStationDef[] = [
  // ======================== ACT 7 · 环洲渡口 (#30–#35, 6 stations) ========================
  {
    id: "npc-a7-collectives",
    act: 7,
    name: "同心",
    roleTitle: "环渠接力匠",
    sprite: "operator",
    variant: 1,
    mirror: true,
    headgear: "goggles",
    handProp: "wrench",
    idleRecipe: "forge",
    emote: "game",
    propLabel: "四水轮同步环形接力水渠",
    spineChapters: [30],
    primaryChapter: 30,
    primaryWikiId: "collective-communication",
    relatedWikiIds: ["cann-hccl", "hccl-buffer", "ascend-950-execution-interconnect"],
    offsetFromEnclave: { dx: 1, dz: -2 },
    standOffset: { dx: 0.3, dz: -1.3 },
    greeting:
      "R0 揣着 [3, 2]、R1 揣着 [5, 4]！拨动四道集合水闸，看看 All-Reduce、Reduce-Scatter、All-Gather 与 All-to-All 各分到什么！",
    takeaway:
      "All-Reduce 每卡拿完整归约和 [8,6]；Reduce-Scatter 每卡各留半片和 [8] / [6]（常与 All-Gather 配成环形两阶段）；All-to-All 按目的卡交叉互换 [3,5] / [2,4]。",
    formulaMono: "AllReduce = ReduceScatter + AllGather · Ring 耗时 ∝ 2(N−1)/N × M / BW",
    triggersFlagship: true,
    lessonKey: "network",
    mechanic: {
      kind: "pin-routing",
      boardLabel: "四大集合原语拨水盘 ([3,2] & [5,4])",
      pins: [
        {
          id: "ar-vs-rs",
          label: "Reduce-Scatter (归约并按卡分片)",
          routeMono: "[3,2] + [5,4] → R0:[8] · R1:[6]",
          readoutMono: "✓ 求和后各留负责分片，比完整 All-Reduce 少传一轮收集!",
          feedback: "后续如果是按序列切分的 LayerNorm（SP），停在 Reduce-Scatter 正好省一半通信！",
          target: true,
        },
        {
          id: "all-to-all",
          label: "All-to-All (专家并行交叉互换)",
          routeMono: "R0:[3,2], R1:[5,4] → R0:[3,5], R1:[2,4]",
          readoutMono: "按目标卡投递专属词元激活 · MoE EP 分发与回收主力原语",
          feedback: "不做求和而是交叉投递，正是专家并行 Dispatch / Combine 的通信底座。",
        },
      ],
    },
  },
  {
    id: "npc-a7-tp",
    act: 7,
    name: "双锯",
    roleTitle: "并列分轴木匠",
    sprite: "researcher",
    variant: 2,
    headgear: "apron",
    handProp: "calipers",
    idleRecipe: "inspect",
    emote: "gear",
    propLabel: "先列切后行切双轴锯台",
    spineChapters: [31],
    primaryChapter: 31,
    primaryWikiId: "tensor-parallel",
    relatedWikiIds: [
      "sequence-parallel",
      "fine-grained-tp",
      "context-parallel",
      "glm-5-3-flash-parallel-comm",
    ],
    offsetFromEnclave: { dx: -5.75, dz: 0 },
    standOffset: { dx: -5.05, dz: 0.7 },
    greeting:
      "两层相连的线性矩阵拆给两张卡时，为什么要默契配合「第一层按列切、第二层顺着按行切」？中小批量下 TP 越多越快吗？",
    takeaway:
      "先列切后行切让第一层分片输出直接对接第二层分片输入（连过激活函数都免同步），整块子层只需末端 1 次 All-Reduce；小批时通信固定延迟会反噬算力收益。",
    formulaMono: "Y = [X·W₁_col] · W₂_row → Partial P₀ + P₁ (6 + 12 = 18 · 仅 1 次归约)",
    mechanic: {
      kind: "tile-slot",
      trayLabel: "双层矩阵切分拼榫台",
      options: [
        {
          id: "row-row",
          label: "两层都按行切分",
          monoTag: "Row → AllReduce → Row → AllReduce",
          correct: false,
          readoutMono: "✕ 中间非线性激活前被迫多加 1 次跨卡归约，通信翻倍!",
          feedback: "第一层按行切出来的是未完成的部分和，不先归约根本没法过 GeLU/SiLU 激活函数！",
        },
        {
          id: "col-row",
          label: "先按列切直接过激活，第二层按行切末端 1 次归约",
          monoTag: "Col (local act) → Row → 1× AllReduce",
          correct: true,
          readoutMono: "✓ R0 算 6 + R1 算 12 = 18 · 每子层省掉一半集合通信!",
          feedback: "Megatron 经典榫卯！也要记住小批量跨机时，过多 TP 会被通信延迟拖慢。",
        },
      ],
    },
  },
  {
    id: "npc-a7-pp",
    act: 7,
    name: "节拍",
    roleTitle: "船梯号子手",
    sprite: "patcher",
    variant: 3,
    mirror: true,
    headgear: "scarf",
    handProp: "teacup",
    idleRecipe: "tea",
    emote: "scale",
    propLabel: "分段过山船梯闸",
    spineChapters: [32],
    primaryChapter: 32,
    primaryWikiId: "pipeline-parallel",
    relatedWikiIds: ["dynamic-chunked-pp", "kvpp"],
    offsetFromEnclave: { dx: -2.5, dz: 0 },
    standOffset: { dx: -1.8, dz: 0.7 },
    greeting:
      "32 层模型按前 16 层、后 16 层分给两级船梯！只放 1 个微批过闸时总有一半时间在干等——拉拉微批闸杆怎么挤掉气泡？",
    takeaway:
      "流水线并行把层切给不同阶段、只传层间激活；在阶段均衡时，增加微批数 m 可摊薄首尾填充与排空的气泡占比 (P−1)/(m+P−1)。",
    formulaMono: "Bubble Ratio ≈ (P − 1) / (m + P − 1) · P=2, m=3 → 忙碌 6/8 (75%)",
    mechanic: {
      kind: "valve-tune",
      knobLabel: "流水线微批切分数 m",
      initialStop: 0,
      stops: [
        {
          id: "m1",
          label: "整批单船过梯",
          valueMono: "P = 2 · m = 1",
          readoutMono: "忙碌 2/4 拍 (气泡高达 50%! 两卡轮流空等)",
          insight: "只有 1 个微批时完全退化成串行接力，算力白白浪费一半。",
          tone: "danger",
        },
        {
          id: "m3",
          label: "三微批连发接力",
          valueMono: "P = 2 · m = 3",
          readoutMono: "✓ 忙碌 6/8 拍 (利用率升至 75% · 首尾仅各空 1 拍)",
          insight: "前段算完微批 A 立刻接手 B，把填充与排空气泡比例显著压低！",
          tone: "success",
          sweetSpot: true,
        },
      ],
    },
  },
  {
    id: "npc-a7-dp",
    act: 7,
    name: "分流",
    roleTitle: "双埠引航员",
    sprite: "sampler",
    variant: 2,
    headgear: "none",
    handProp: "ledger",
    idleRecipe: "read",
    emote: "ferry",
    propLabel: "DP 并行双副本码头",
    spineChapters: [33],
    primaryChapter: 33,
    primaryWikiId: "data-parallel",
    relatedWikiIds: ["dp-request-routing", "balance-scheduling", "cluster-serving"],
    offsetFromEnclave: { dx: -5.25, dz: 4.5 },
    standOffset: { dx: -5.25, dz: 5.45 },
    greeting:
      "两座 DP 码头各有一套副本，请求只进左码头、右码头此刻 0 请求——在跨 DP 共享专家（DP+EP）的大模型里，右码头能直接睡大觉吗？",
    takeaway:
      "纯稠密 DP 副本彼此独立；一旦 MoE 专家并行组横跨多个 DP 副本，本组无真实请求的空闲 DP 副本仍须构造最小占位输入（Dummy Input）陪跑宽度对齐与专家集合通信（All-to-All / MC2 / AllGather-RS），否则忙副本会卡在集合屏障！",
    formulaMono: "Dense DP: 独立无同步 · MoE DP×EP: 空闲组构造 Dummy Input 陪跑集合通信",
    mechanic: {
      kind: "beat-forensic",
      promptMono: "DP0 正在跑 MoE 层专家通信 · 空闲 DP1 未进循环 → 全群挂起!",
      suspects: [
        {
          id: "let-sleep",
          label: "DP1 没请求就跳过模型前向直接休眠",
          logMono: "DP1 skip forward → HCCL collective barrier hang",
          readoutMono: "✕ DP0 在专家集合通信屏障无限期苦等 DP1，最终触发 EI0002 超时!",
          verdict: "跨 DP 通信组要求组内所有 Rank 步调一致进入每一层集合原语！",
          isRootCause: false,
        },
        {
          id: "dummy-step",
          label: "全局协调在途状态，空闲 DP1 构造最小占位输入陪跑对齐与专家通信",
          logMono: "DP1 run dummy forward (padded dummy input) → collective sync OK",
          readoutMono: "✓ 专家集合通信顺畅握手 · 全集群无死锁稳步吐词",
          verdict: "切中 MoE 分布式服务核心陷阱！全局步协调正是 DP+EP 架构的生命线。",
          isRootCause: true,
        },
      ],
    },
  },
  {
    id: "npc-a7-ep",
    act: 7,
    name: "飞骑",
    roleTitle: "专家驿站均衡使",
    sprite: "scholar_down_idle",
    variant: 2,
    mirror: true,
    headgear: "scarf",
    handProp: "scroll",
    idleRecipe: "inspect",
    emote: "bolt",
    propLabel: "EP 分发回收与 EPLB 驿站",
    spineChapters: [34],
    primaryChapter: 34,
    primaryWikiId: "expert-parallel",
    relatedWikiIds: ["eplb", "large-scale-ep", "moe-comm-dispatch", "moe-fault-recovery"],
    offsetFromEnclave: { dx: -2.5, dz: 4.5 },
    standOffset: { dx: -2.5, dz: 5.45 },
    greeting:
      "每张卡分到的专家数量明明一样多，为什么一轮 Dispatch 出去，整批 Combine 还是被 2 号卡上的热门专家拖出了长尾？",
    takeaway:
      "专家数量均等 ≠ 词元流量均等！自然语言常扎堆少数热点专家导致木桶短板；动态专家负载均衡（EPLB）通过热点专家冗余副本与重排摊平最忙卡峰值。",
    formulaMono: "T_step = max_rank(T_expert_r) + T_dispatch + T_combine · EPLB 副本削峰",
    mechanic: {
      kind: "pin-routing",
      boardLabel: "EPLB 热点专家分流沙盘",
      pins: [
        {
          id: "static-even",
          label: "静态平分专家号，任由热专家单卡硬扛 4× 流量",
          routeMono: "Rank2: Hot E₃ (400 tok) · Rank0..3 wait at Combine",
          readoutMono: "单卡算力爆表 · 其余各卡在 Combine 闸口干等最慢卡",
          feedback: "静态编号均分挡不住真实语料的偏斜分布，最忙的那张卡决定全步耗时！",
        },
        {
          id: "eplb-replica",
          label: "监测负载窗口，为热点专家布置跨卡冗余副本 (EPLB)",
          routeMono: "Hot E₃ → Replica on Rank2 & Rank3 · 流量对半分摊",
          readoutMono: "✓ 峰值卡负载削半 · Combine 同步等待显著收敛!",
          feedback: "高招！本幕藏书亭铜阀架上整套 EPLB 参数阀（V14–V27）正是干这件大事的。",
          target: true,
        },
      ],
    },
  },
  {
    id: "npc-a7-ferryman",
    act: 7,
    name: "渡川",
    roleTitle: "跨溪摆渡老船夫",
    sprite: "ferryman",
    variant: 0,
    headgear: "straw_hat",
    handProp: "lantern",
    idleRecipe: "watch",
    emote: "ferry",
    propLabel: "Mooncake 跨溪 KV 摆渡码头",
    spineChapters: [35],
    primaryChapter: 35,
    primaryWikiId: "pd-disaggregation",
    relatedWikiIds: ["mooncake-connector", "epd-disaggregation", "dyntra-lb", "glm-5-3-flash-pd-and-offload"],
    offsetFromEnclave: { dx: 1, dz: 4.5 },
    standOffset: { dx: 1, dz: 5.45 },
    greeting:
      "把预填充 P 和解码 D 拆到两岸后，MooncakeConnectorV1 与 Layerwise 连接器一个靠拉、一个靠推！来调调 xPyD 船期：什么负载下拆开跑反而得不偿失？",
    takeaway:
      "传输通知≠立即可解码：MooncakeConnectorV1 中 D 端完成读取尝试后通知 P 端回收暂留源块，而 D 端自身仅在传输成功时才放行解码就绪（纯注意力路径下 D 端还须重算末 1 词产出首词 logits）；Layerwise 连接器则由 P 端逐层异步推送（P-Push）。短输入或慢网下强拆反而得不偿失。",
    formulaMono: "MooncakeV1: D读毕通知P释块 · D校验成功(+末词重算)就绪 · Layerwise: 逐层P-Push",
    gameAlias: 4,
    mechanic: {
      kind: "valve-tune",
      knobLabel: "xPyD 负载与跨溪交接调配阀",
      initialStop: 1,
      stops: [
        {
          id: "short-slow-net",
          label: "短提示词 + 慢网强拆 PD",
          valueMono: "64 tok prompt · 窄带宽",
          readoutMono: "⚠️ KV 跨网握手、末词重算与双端排队 > 省下的干扰，得不偿失!",
          insight: "短输入本身几乎不卡解码，强行拆分白白多一道网络交接与卡数切分损耗。",
          tone: "danger",
        },
        {
          id: "long-roce-pd",
          label: "8K 长提示潮汐 + 高速 RoCE xPyD",
          valueMono: "8K prompt · MooncakeV1 D-Pull / Layerwise Push",
          readoutMono: "✓ P 专心吞吐重算力 · D 拉齐 KV 稳守低 TPOT · ACK 即释 P 岸源块!",
          insight: "重预填充与稳态解码各得其所，同时盯紧 RDMA 背压防 P 岸暂留块憋满！",
          tone: "success",
          sweetSpot: true,
        },
      ],
    },
  },

  // ======================== ACT 8 · 南湾灯塔 (#36–#40, 4 stations) ========================
  {
    id: "npc-a8-harbormaster",
    act: 8,
    name: "量潮",
    roleTitle: "港务水位工程师",
    sprite: "harbormaster",
    variant: 0,
    headgear: "goggles",
    handProp: "calipers",
    idleRecipe: "inspect",
    emote: "scale",
    propLabel: "60.96 GiB 透明刻度干船坞",
    spineChapters: [36, 37],
    primaryChapter: 37,
    primaryWikiId: "kv-cache-memory-profiling",
    relatedWikiIds: ["npu-worker-lifecycle", "graph-mode-layer", "acl-graph", "npugraph-ex"],
    offsetFromEnclave: { dx: -4.5, dz: -0.25 },
    standOffset: { dx: -4.5, dz: 0.7 },
    greeting:
      "910B3 可见 60.96 GiB，扣掉运行时 5.2、权重 28、试跑峰值 13.4 GiB，KV 池明明切好了，为什么最后一步录图（Graph Capture）还会漫堤 OOM？",
    takeaway:
      "NPUWorker 按 `T × u` 扣减权重与试跑峰值切出 KV 池，录图可用余量为 `F − u × T`（F 为初始空闲显存；净卡 F=T=60.96 GiB 假设下即 60.96×(1−u)）；若余量小于某卡录图需求（如 R3 需 6 GiB > 4.88 GiB）即在冷启动末段 OOM。",
    formulaMono: "KV = 60.96×u − 46.6 · 录图余量 = F − u×T (净卡 F=T=60.96 下为 60.96×(1−u))",
    triggersFlagship: true,
    mechanic: {
      kind: "valve-tune",
      knobLabel: "船坞显存利用率闸轮 u",
      initialStop: 0,
      stops: [
        {
          id: "u092",
          label: "激进蓄水 u = 0.92",
          valueMono: "KV 9.48 GiB · 余 4.88 GiB",
          readoutMono: "⚠️ R3 录图需 6.00 GiB (差 −1.12 GiB) → 录图阶段漫堤 OOM!",
          insight: "KV 池虽大，但留给图捕获的坞顶超高不够，Rank 3 在启动最后一刻翻船！",
          tone: "danger",
        },
        {
          id: "u085",
          label: "稳健安全超高 u = 0.85",
          valueMono: "KV 5.22 GiB · 余 9.14 GiB",
          readoutMono: "✓ 9.14 ≥ 6.00 GiB · 4/4 卡顺利完成录图起服 (KV 少 4.27 GiB)",
          insight: "调低 u（或减小编译图档位）为录图留足空间，起服后仍须用真实并发复测 KV 容量！",
          tone: "success",
          sweetSpot: true,
        },
      ],
    },
  },
  {
    id: "npc-a8-quartermaster",
    act: 8,
    name: "排雷",
    roleTitle: "起服军需官",
    sprite: "lockkeeper",
    variant: 3,
    mirror: true,
    headgear: "apron",
    handProp: "scroll",
    idleRecipe: "read",
    emote: "gear",
    propLabel: "容器挂载与起服排雷清单架",
    spineChapters: [38],
    primaryChapter: 38,
    primaryWikiId: "ascend-env-and-serve",
    relatedWikiIds: [
      "core-cli-params",
      "v030-release-baseline",
      "ascend-config-system",
      "ascend-patch-system",
    ],
    offsetFromEnclave: { dx: -1.5, dz: 0 },
    standOffset: { dx: -1.5, dz: -0.95 },
    greeting:
      "出航前最后核对起服卷轴！容器设备挂载、环境变量与 `vllm serve` CLI 参数混写时，怎样避开静默覆盖与启动暗雷？",
    takeaway:
      "先核对当前基线版本支持的参数与环境变量，区分全局公共变量与单实例设备映射（如可见卡号与端口），起服后务必从启动日志核验实际生效配置并发真实请求探活。",
    formulaMono: "Check Version Baseline → Mounts & ASCEND_RT_VISIBLE_DEVICES → Effective Log",
    mechanic: {
      kind: "tile-slot",
      trayLabel: "昇腾起服出航签派单",
      options: [
        {
          id: "blind-copy",
          label: "照搬旧版脚本混填环境变量，只要进程没退就算起服成功",
          monoTag: "copy old env · skip log verify",
          correct: false,
          readoutMono: "✕ 参数被环境变量静默覆盖或卡号冲突，首条真实请求即报错!",
          feedback: "不同版本参数语义可能演进，光看进程存活不查生效日志与探活请求可不行！",
        },
        {
          id: "audit-effective",
          label: "对齐版本基线，隔离实例专属卡号/端口，核验生效日志与首请求返回",
          monoTag: "baseline + isolated devices + probe",
          correct: true,
          readoutMono: "✓ 容器挂载齐全 · 生效参数零冲突 · 首条健康推理探活通过!",
          feedback: "严谨军需官！配合本幕藏书亭里的 45 枚铜轮参数词条核对更稳妥。",
        },
      ],
    },
  },
  {
    id: "npc-a8-buoy",
    act: 8,
    name: "准星",
    roleTitle: "压测航标计时员",
    sprite: "timekeeper",
    variant: 3,
    headgear: "straw_hat",
    handProp: "ledger",
    idleRecipe: "read",
    emote: "game",
    propLabel: "两秒窗 SLO 压测航标池与 A2 碑",
    spineChapters: [39],
    primaryChapter: 39,
    primaryWikiId: "inference-benchmarking",
    relatedWikiIds: [
      "glm-5-3-flash-baseline",
      "aisbench-and-evalscope",
      "inference-capacity-and-reliability",
      "inference-performance-walkthrough",
    ],
    offsetFromEnclave: { dx: 1.75, dz: 0 },
    standOffset: { dx: 1.75, dz: -0.95 },
    greeting:
      "固定 2000ms 观测窗发出 A–F 六艘测试船：A–E 五艘在窗内冲线（QPS = 2.5），其中 E 首词耗时 540ms > 500ms 红线，F 在 2120ms 窗外才到——达标吞吐 Goodput 是多少？",
    takeaway:
      "压测须对齐输入输出分布、缓存冷热、开环发压（常设 burstiness=1.0 泊松到达防同步共振）与跨窗规则；本 2s 教学样本窗内完成且满足 TTFT ≤ 500ms 的共 4 条请求，样本 Goodput = 2.0 req/s。",
    formulaMono: "2s教学样本(burstiness=1.0): Done=5 (2.5/s) · Met_SLO=4 → Goodput=2.0 req/s",
    lessonKey: "benchmark",
    mechanic: {
      kind: "beat-forensic",
      promptMono: "2s 窗：A..D 达标 · E 首词 540ms · F 2120ms 窗外完成",
      suspects: [
        {
          id: "inflate-qps",
          label: "把超时的 E 和跨窗的 F 全算进去，报告达标吞吐 3.0 req/s",
          logMono: "6 / 2.0s = 3.0 req/s",
          readoutMono: "✕ 混淆发出率、完成 QPS 与 SLO 达标吞吐，压测数字严重失真!",
          verdict: "F 跨出了 2s 统计窗，E 违反了 500ms 首词目标，两者都不能计入达标吞吐！",
          isRootCause: false,
        },
        {
          id: "strict-goodput",
          label: "完成 QPS 记 2.5 req/s，扣除超时 E 后报告 Goodput = 2.0 req/s",
          logMono: "Done = 5/2s (2.5) · Goodput = 4/2s (2.0 req/s)",
          readoutMono: "✓ 口径无懈可击! 空完成样本时绝不伪造分位数 (旁立 A2 实测碑)",
          verdict: "金牌计时员！点下方「专题实验」还能切换定时发压 vs 闭环补发亲手实测。",
          isRootCause: true,
        },
      ],
    },
  },
  {
    id: "npc-a8-watchkeeper",
    act: 8,
    name: "溯光",
    roleTitle: "首错灯塔守望员",
    sprite: "watchkeeper",
    variant: 0,
    headgear: "none",
    handProp: "lantern",
    idleRecipe: "watch",
    emote: "alert",
    propLabel: "防波石堤四联跨溪探照灯塔",
    spineChapters: [40],
    primaryChapter: 40,
    primaryWikiId: "inference-troubleshooting",
    relatedWikiIds: [
      "inference-performance-troubleshooting",
      "inference-correctness-troubleshooting",
      "msprobe-accuracy-debug",
      "npu-op-timeout-seconds-b0b26172f243",
    ],
    offsetFromEnclave: { dx: 5.75, dz: 3.75 },
    standOffset: { dx: 5.75, dz: 4.7 },
    greeting:
      "夜航警报！Rank 0、1、2 满屏都在刷 `EI0002` 集合通信超时，唯独角落里的 Rank 3 早在 10 秒前熄了灯——提上探照灯，谁才是真凶？",
    takeaway:
      "多卡排障铁律：先对齐全卡时钟找到「最后正常点」，逆流锁定最早抛异常的首错卡（Rank 3 录图显存分配失败）；其余卡的通信超时只是等待死卡的次生连锁反应！",
    formulaMono: "Align Clocks → Last Normal Point → First Fault (R3 OOM @04.2s ≪ R0–2 EI0002 @14.8s)",
    mechanic: {
      kind: "beat-forensic",
      promptMono: "最后正常点: 12:00:03.9 KV Pool Ready · 随后四塔相继告警",
      suspects: [
        {
          id: "chase-ei0002",
          label: "看 R0–R2 三张卡都报 EI0002，猛调 HCCL 超时阈值与交换机",
          logMono: "R0..R2 @ 12:00:14.8 · HCCL EI0002 Notify Wait Timeout",
          readoutMono: "✕ 陷入次生报错迷雾! 超时拉得再长，死掉的同伴也不会回话",
          verdict: "多数卡报同一通信超时，往往是因为缺了最早崩溃的那一张卡！",
          isRootCause: false,
          highlightRank: 0,
        },
        {
          id: "first-fault-r3",
          label: "对齐时钟逆查最早异常：Rank 3 @ 12:00:04.2 录图显存分配失败",
          logMono: "R3 @ 12:00:04.2 · ACL Graph Alloc Failed (6.0 GiB > 4.88 GiB)",
          readoutMono: "✓ 锁定真凶 Rank 3 首错! 距最后正常点仅 +0.3s，早于超时 −10.6s",
          verdict: "八幕巡礼圆满点亮！从第一幕活字源流到第八幕首错灯塔，溪谷八幕推理真经尽在掌握！",
          isRootCause: true,
          highlightRank: 3,
        },
      ],
    },
  },
];

export const NPC_STATIONS: readonly NpcStationDef[] = [
  ...ACT_1_TO_4_STATIONS,
  ...ACT_2_TO_4_STATIONS,
  ...ACT_5_TO_6_STATIONS,
  ...ACT_7_TO_8_STATIONS,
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

export function resolveNpcWorldCoord(
  station: NpcStationDef,
  enclaveCenter: { readonly x: number; readonly z: number } = DEFAULT_ENCLAVE_CENTERS[station.act],
): { readonly x: number; readonly z: number } {
  return {
    x: Number((enclaveCenter.x + station.offsetFromEnclave.dx).toFixed(3)),
    z: Number((enclaveCenter.z + station.offsetFromEnclave.dz).toFixed(3)),
  };
}

export function resolveNpcStandCoord(
  station: NpcStationDef,
  enclaveCenter: { readonly x: number; readonly z: number } = DEFAULT_ENCLAVE_CENTERS[station.act],
): { readonly x: number; readonly z: number } {
  return {
    x: Number((enclaveCenter.x + station.standOffset.dx).toFixed(3)),
    z: Number((enclaveCenter.z + station.standOffset.dz).toFixed(3)),
  };
}

export function toNpcVisualAnchor(
  station: NpcStationDef,
  enclaveCenter?: { readonly x: number; readonly z: number },
  existingBody?: boolean,
): NpcVisualAnchor {
  const pos = resolveNpcWorldCoord(station, enclaveCenter);
  const useExistingBody = Boolean(existingBody) || Boolean(station.existingBody);
  return {
    stationId: station.id,
    act: station.act,
    chapter: station.primaryChapter,
    x: pos.x,
    z: pos.z,
    sprite: station.sprite,
    emote: station.emote,
    emoteAtRest: true,
    ...(station.mirror ? { mirror: true } : {}),
    ...(station.variant !== undefined ? { variant: station.variant } : {}),
    ...(station.headgear ? { headgear: station.headgear } : {}),
    ...(station.handProp ? { handProp: station.handProp } : {}),
    ...(station.idleRecipe ? { idleRecipe: station.idleRecipe } : {}),
    ...(useExistingBody ? { existingBody: true } : {}),
  };
}
