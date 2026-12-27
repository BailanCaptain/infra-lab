// Single-source specification for Qwen3-8B (dense baseline) and Qwen3-30B-A3B (sparse MoE comparison).
// Every tensor dimension and KV cache byte count mirrors src/sim/model/qwen-teaching.ts & official config.json.

export const QWEN_TOKENS = [
  { text: '大', id: 26288 },
  { text: '模型', id: 104949 },
  { text: '推理', id: 113272 },
  { text: '需要', id: 85106 },
  { text: '显', id: 99580 },
  { text: '存', id: 24360 },
];

export const QWEN_MODELS = {
  '8b': {
    variant: '8b',
    name: 'Qwen3-8B',
    shortName: '8B Dense',
    badge: '标准稠密基座',
    tagline: '36 层同构稠密 · GQA 4:1 (32Q:8KV) · 逐头 QK-Norm · SwiGLU',
    numLayers: 36,
    hidden: 4096,
    intermediate: 12288,
    numHeads: 32,
    numKvHeads: 8,
    headDim: 128,
    gqaRatio: 4,
    qDim: 4096,
    kvDim: 1024,
    qkNorm: true,
    ropeTheta: 1_000_000,
    vocab: 151_936,
    tieWordEmbeddings: false,
    ffnKind: 'dense',
    numExperts: 1,
    topK: 1,
    numSharedExperts: 0,
    normTopkProb: false,
    kvBytesPerTokenLayer: 4096,
    kvKiBPerTokenTotal: 144,
  },
  '30b-a3b': {
    variant: '30b-a3b',
    name: 'Qwen3-30B-A3B',
    shortName: '30B-A3B MoE',
    badge: '稀疏 MoE 对照',
    tagline: '48 层同构 MoE · GQA 8:1 (32Q:4KV) · 128 选 8 Softmax 重归一 · 0 共享专家',
    numLayers: 48,
    hidden: 2048,
    intermediate: 768,
    numHeads: 32,
    numKvHeads: 4,
    headDim: 128,
    gqaRatio: 8,
    qDim: 4096,
    kvDim: 512,
    qkNorm: true,
    ropeTheta: 1_000_000,
    vocab: 151_936,
    tieWordEmbeddings: false,
    ffnKind: 'moe',
    numExperts: 128,
    topK: 8,
    numSharedExperts: 0,
    normTopkProb: true,
    kvBytesPerTokenLayer: 2048,
    kvKiBPerTokenTotal: 96,
  },
};

export function getQwenVariant(raw) {
  return raw === '30b-a3b' ? '30b-a3b' : '8b';
}

export function segComp(seg, variant = '8b') {
  if (variant === '30b-a3b' && seg.comp30b) return seg.comp30b;
  return seg.comp;
}

export function segShortTitle(seg, variant = '8b') {
  if (variant === '30b-a3b' && seg.shortTitle30b) return seg.shortTitle30b;
  return seg.shortTitle || seg.title;
}

export function segBeats(seg, variant = '8b') {
  if (variant === '30b-a3b' && seg.beats30b) return seg.beats30b;
  return seg.beats;
}

export function segSummary(seg, variant = '8b') {
  if (variant === '30b-a3b' && seg.summary30b) return seg.summary30b;
  return seg.summary;
}

export const QWEN_PARTS = [
  { id: 'input', tag: '阶段 1', title: '分词与词嵌入（输入起点）' },
  { id: 'attn', tag: '阶段 2', title: '单层注意力（Pre-RMSNorm · GQA · QK-Norm · RoPE）' },
  { id: 'ffn', tag: '阶段 3', title: '前馈与残差（SwiGLU / 128选8 MoE）' },
  { id: 'stack', tag: '阶段 4', title: '同构深层堆叠（36 层 / 48 层）' },
  { id: 'output', tag: '阶段 5', title: '末层归一化、独立输出头与选词' },
];

export const QWEN_SEGMENTS = [
  {
    n: 1,
    part: 'input',
    shortTitle: '输入分词',
    title: '输入分词（词 → token ID）',
    comp: 'embed',
    focusIds: ['token_ids'],
    cameraIds: ['token_ids', 'W_embed', 'embed_out'],
    recvIds: [],
    readIds: [],
    writeIds: ['token_ids'],
    camera: 'input',
    flow8b: ['文本 6 词', 'token ID [6]（1词1列）'],
    flow30b: ['文本 6 词', 'token ID [6]（1词1列）'],
    formula: () => 'ids = [26288, 104949, 113272, 85106, 99580, 24360]  (6 个词元编号)',
    summary: '将「大模型推理需要显存」按 Qwen3 分词器（151,643 BPE + 26 新增词元 = 151,669，词表矩阵对齐至 151,936）切分为 6 个离散词元，并逐列落入 token_ids [6] 槽位。',
    beats: [
      { text: '点亮 token_ids [6] 接收槽位，将原句「大模型推理需要显存」切分为 6 个待查词元', dur: 3.2 },
      { text: '查第 1 词「大」在 Qwen3 分词器（矩阵对齐 vocab_size=151,936）中的整数编号 #26288，落入第 1 列', dur: 3.8 },
      { text: '连续查出第 2 词「模型」(#104949) 与第 3 词「推理」(#113272) 依次落列', dur: 4.0 },
      { text: '扫过第 4–6 词「需要」(#85106)、「显」(#99580)、「存」(#24360)，填满全部 6 列', dur: 4.6 },
      { text: '6 列整数编号全部落稳保留在原位，准备按行号索引下方词嵌入表 E', dur: 3.4 },
    ],
  },
  {
    n: 2,
    part: 'input',
    shortTitle: '词表查表',
    title: '词嵌入查表（Embedding）',
    comp: 'embed',
    focusIds: ['token_ids', 'W_embed', 'embed_out', 'residual_in'],
    cameraIds: ['token_ids', 'W_embed', 'embed_out', 'residual_in'],
    readIds: ['token_ids', 'W_embed'],
    writeIds: ['embed_out', 'residual_in'],
    camera: 'input',
    flow8b: ['ids [6]', '查表 E [151936, 4096]', 'X₀ [6词, 4096维]'],
    flow30b: ['ids [6]', '查表 E [151936, 2048]', 'X₀ [6词, 2048维]'],
    formula: (m) => `X₀[t] = E[ids[t]]  →  [6 词, ${m.hidden} 维]（按行号直取，非矩阵乘）`,
    summary: '每个 token ID 直接按行号抽出独立词嵌入表 E 的对应行（0 次乘法），拼出 X₀ 并交接至第 0 层右侧单路残差主干。',
    beats: [
      { text: '点亮词向量接收槽 X₀，读取末词「存」编号 #24360 并定位词表 E 第 24,360 行', dur: 3.2 },
      { text: '按行号直接抽出 E[#24360, :] 各通道浮点数（纯查表搬运，不做矩阵乘法）', dur: 4.2 },
      { text: '末词词向量沿输出引线落入 X₀ 第 6 列并点亮该列', dur: 4.0 },
      { text: '对其余 5 个词元依次按各自编号直取 E 对应行，6 列拼齐完整 X₀ [6, H]', dur: 4.8 },
      { text: '完整 X₀ 沿顶部长主干连线交接至第 0 层右侧单路残差入口 residual_in', dur: 4.1 },
      { text: '单路残差起点 X₀ 落稳在主干上，准备进入第 0 层注意力前 RMSNorm', dur: 3.2 },
    ],
  },
  {
    n: 3,
    part: 'attn',
    shortTitle: '前归一化',
    title: '注意力前 RMSNorm（Pre-Norm）',
    comp: 'norm',
    focusIds: ['residual_in', 'gamma_attn', 'x_attn'],
    readIds: ['residual_in', 'gamma_attn'],
    writeIds: ['x_attn'],
    camera: 'attnTop',
    flow8b: ['X₀ [6, 4096]', 'γ₁ [4096]', 'X_n [6, 4096]'],
    flow30b: ['X₀ [6, 2048]', 'γ₁ [2048]', 'X_n [6, 2048]'],
    formula: (m) => `X_n = (X₀ / √(mean(X₀²)+10⁻⁶)) ⊙ γ₁  →  [6, ${m.hidden}]`,
    summary: '从单路残差主干分叉读入 X₀，逐词先求各维平方与均方根 RMS，再除以 RMS 乘 γ₁；主干 X₀ 保持原值旁路直通。',
    beats: [
      { text: '点亮 X_n 接收槽；右侧单路残差主干 X₀ 原地保留，向左分叉读出末词「存」副本', dur: 3.2 },
      { text: '逐维计算平方 xᵢ²（仅在当前词 H 维内部，绝不跨 token 求均值）', dur: 4.4 },
      { text: '将全部维度平方求和取均值、加 ε=10⁻⁶ 后开方，坍缩得出本词均方根 rms', dur: 4.2 },
      { text: '每个通道除以本词 rms 拉齐幅值，再逐维乘可学习缩放向量 γ₁', dur: 4.4 },
      { text: '归一化结果沿输出箭头落入 X_n 第 6 列，确认尺度稳定且形状不变', dur: 3.7 },
      { text: '横扫全部 6 词（每词独立计算各自 rms），填满 X_n [6, H] 准备扇出 Q/K/V', dur: 4.6 },
    ],
  },
  {
    n: 4,
    part: 'attn',
    shortTitle: 'GQA投影',
    title: 'Q / K / V 线性投影（GQA 分组）',
    comp: 'attn',
    focusIds: ['x_attn', 'W_q', 'Q', 'W_k', 'K', 'W_v', 'V'],
    readIds: ['x_attn', 'W_q', 'W_k', 'W_v'],
    writeIds: ['Q', 'K', 'V'],
    camera: 'qkv',
    flow8b: ['X_n [6, 4096]', 'Q [6, 32头, 128]', 'K/V [6, 8头, 128] (4:1)'],
    flow30b: ['X_n [6, 2048]', 'Q [6, 32头, 128]', 'K/V [6, 4头, 128] (8:1)'],
    formula: (m) => `Q:[6,${m.numHeads},128]  K,V:[6,${m.numKvHeads},128]  (GQA ${m.gqaRatio}Q:1KV, g=⌊h/${m.gqaRatio}⌋)`,
    summary: 'X_n 分别与 W_q、W_k、W_v 做矩阵乘：Q 投出 32 个查询头；K 与 V 各仅投出 8 个 KV 头（GQA 4:1），源头压缩 4× KV 显存。',
    summary30b: 'X_n 分别与 W_q、W_k、W_v 做矩阵乘：Q 仍投出 32 头×128 维（4096 宽，高于 H=2048）；K 与 V 各仅投出 4 个 KV 头（GQA 8:1），压缩 8× KV 显存。',
    beats: [
      { text: '点亮 Q 槽位并聚焦权重 W_q 头 0 切片，读入末词 X_n[5] 与对应权重列', dur: 4.0 },
      { text: 'X_n[5] 与 W_q 头 0 逐维相乘并坍缩累加（含其余维度和），得出查询分量 Q₀', dur: 4.6 },
      { text: 'Q₀ 落入 Q 第 6 列，随后逐头扫过全部 32 个查询头与 6 个词填满 Q [6, 32, 128]', dur: 4.6 },
      { text: '切换至共享键投影 W_k（仅 8 个 KV 头）：X_n[5] · W_k 逐维乘加算出 K 头 0', dur: 4.4 },
      { text: 'K₀ 落格并扫过全部 8 个 KV 头（每 4 个 Q 头共读 1 个 K 头），填满 K [6, 8, 128]', dur: 4.2 },
      { text: '切换至内容值投影 W_v（同样 8 个 KV 头）：X_n[5] · W_v 逐维乘加算出 V 头 0', dur: 4.2 },
      { text: 'V₀ 落格并扫过全部 8 个 KV 头填满 V [6, 8, 128]（V 后续将跳过 QK-Norm 与 RoPE）', dur: 3.8 },
      { text: 'Q、K、V 三组多头叠板全部落位，进入 Qwen3 标志性的逐头 QK-Norm', dur: 3.2 },
    ],
    beats30b: [
      { text: '点亮 Q 槽位并聚焦权重 W_q 头 0 切片（显式 head_dim=128，32 头总宽 4096）', dur: 4.0 },
      { text: 'X_n[5] [2048] 与 W_q 头 0 逐维相乘并坍缩累加，得出查询分量 Q₀', dur: 4.6 },
      { text: 'Q₀ 落入 Q 第 6 列，逐头扫过全部 32 个查询头与 6 个词填满 Q [6, 32, 128]', dur: 4.6 },
      { text: '切换至 GQA 8:1 键投影 W_k（仅 4 个 KV 头）：X_n[5] · W_k 乘加算出 K 头 0', dur: 4.4 },
      { text: 'K₀ 落格并扫过 4 个 KV 头（每 8 个 Q 头共读 1 个 K 头），填满 K [6, 4, 128]', dur: 4.2 },
      { text: '切换至内容值投影 W_v（仅 4 个 KV 头）：X_n[5] · W_v 乘加算出 V 头 0', dur: 4.2 },
      { text: 'V₀ 落格并扫过 4 个 KV 头填满 V [6, 4, 128]（V 后续将跳过 QK-Norm 与 RoPE）', dur: 3.8 },
      { text: 'Q、K、V 三组多头叠板全部落位，进入逐头 QK-Norm', dur: 3.2 },
    ],
  },
  {
    n: 5,
    part: 'attn',
    shortTitle: '逐头QKN',
    title: '逐头 QK-Norm（Qwen3 标志设计）',
    comp: 'norm',
    focusIds: ['Q', 'K', 'V', 'q_norm', 'k_norm', 'Q_norm', 'K_norm'],
    readIds: ['Q', 'K', 'q_norm', 'k_norm'],
    writeIds: ['Q_norm', 'K_norm'],
    camera: 'qknorm',
    flow8b: ['Q/K [6, n_h, 128]', 'q_norm/k_norm [128]', '逐头归一 Q̂/K̂ (V直通)'],
    flow30b: ['Q/K [6, n_h, 128]', 'q_norm/k_norm [128]', '逐头归一 Q̂/K̂ (V直通)'],
    formula: () => 'Q̂_h = RMSNorm(Q_h, γ_q[128]),  K̂_h = RMSNorm(K_h, γ_k[128])  (V 原值直通)',
    summary: '在 RoPE 旋转前对每个 Q 头与 K 头的 128 维独立做 RMSNorm（同层跨头共享 γ_q / γ_k），抑制深层注意力打分漂移；V 不参与。',
    beats: [
      { text: '点亮 Q_norm 接收槽，抽取末词 Q 头 0 的 128 维向量与共享增益 q_norm [128]', dur: 3.8 },
      { text: '仅在 Q 头 0 的 128 维内部求 rms_q，逐维除以 rms_q 并乘 γ_q 锁住幅值', dur: 4.4 },
      { text: '归一化后的 Q̂₀ 落格，随后逐头扫过全部 32 个 Q 头与 6 词填满 Q_norm', dur: 4.4 },
      { text: '转至键支路：对 K 头 0 的 128 维独立求 rms_k 并乘 k_norm [128]（下方 V 保持原值直通）', dur: 4.4 },
      { text: 'K̂₀ 落格并扫过全部 KV 头与 6 词填满 K_norm；V 跳过归一化直接通往 KV Cache', dur: 3.8 },
      { text: '幅值受控的 Q̂ 与 K̂ 全部落稳，准备进入右侧 RoPE 旋转位置编码', dur: 3.2 },
    ],
  },
  {
    n: 6,
    part: 'attn',
    shortTitle: 'RoPE旋转',
    title: 'RoPE 旋转位置编码（θ = 1,000,000）',
    comp: 'attn',
    focusIds: ['Q_norm', 'K_norm', 'Q_rope', 'K_rope'],
    readIds: ['Q_norm', 'K_norm'],
    writeIds: ['Q_rope', 'K_rope'],
    camera: 'qknorm',
    flow8b: ['位置 pos 0..5', '64对 NeoX 半维旋转 (θ=10⁶)', "Q'/K' 保模长编码相对距离"],
    flow30b: ['位置 pos 0..5', '64对 NeoX 半维旋转 (θ=10⁶)', "Q'/K' 保模长编码相对距离"],
    formula: () => "θ_k = pos · (10⁶)^(-2k/128),  NeoX 配对 (d_k, d_{k+64})  →  保模长旋转得 Q', K'",
    summary: '按 GPT-NeoX 前后半区配对 (d_k, d_{k+64}) 对每头 64 对分量施加二维旋转，pos=0 不转、越靠后转角越大；V 不旋转。',
    beats: [
      { text: '点亮 Q_rope 接收槽：先看 pos=0「大」，转角 φ=0 rad，NeoX 半维对 (d₄, d₆₈) 原样不转', dur: 3.6 },
      { text: '切换至末词 pos=5「存」，按 φ=5·ω₄ 对 Q̂ 半维对执行二维旋转（前后模长严格守恒）', dur: 4.6 },
      { text: '旋转后的 Q′ 落入 Q_rope 第 6 列，再从 pos=0→5 依次扫过全部 6 词与 32 头', dur: 4.6 },
      { text: '对键支路实际 K̂（与 Q̂ 数值不同）施加同频率 NeoX 二维旋转，算出带相位 K′', dur: 4.4 },
      { text: 'K′ 落入 K_rope 第 6 列并从 pos=0→5 扫过全部 KV 头，已旋转的 K′ 准备写入缓存', dur: 4.1 },
      { text: 'Q′ 与 K′ 全部带上绝对位置相位（点积只剩相对词距），交接写入 KV Cache', dur: 3.2 },
    ],
  },
  {
    n: 7,
    part: 'attn',
    shortTitle: '写缓存',
    title: '写入 KV Cache 与显存核算',
    comp: 'attn',
    focusIds: ['K_rope', 'V', 'kv_cache'],
    readIds: ['K_rope', 'V'],
    writeIds: ['kv_cache'],
    camera: 'kv',
    flow8b: ["K'/V [6, 8, 128]", 'KV Cache [6, 2, 8, 128]', '4 KiB/词/层 · 36层 144 KiB/词'],
    flow30b: ["K'/V [6, 4, 128]", 'KV Cache [6, 2, 4, 128]', '2 KiB/词/层 · 48层 96 KiB/词'],
    formula: (m) => `2(K+V) × ${m.numKvHeads}头 × 128维 × 2B = ${m.kvBytesPerTokenLayer} B/词/层 → ${m.numLayers}层共 ${m.kvKiBPerTokenTotal} KiB/词`,
    summary: '将旋转后的 K′ 与直通的 V 成对写入本层 KV Cache（每词每层 4 KiB，36 层合计 144 KiB/词，较 32KV MHA 省 4×）。',
    summary30b: '将旋转后的 K′ 与直通的 V 成对写入本层 KV Cache（仅 4 个 KV 头，每词每层 2 KiB，48 层仅 96 KiB/词，较 MHA 省 8×）。',
    beats: [
      { text: '点亮本层 KV Cache 槽位 [6, 2, 8, 128]，对齐右侧已旋转 K′ 与直通 V 的第 6 词槽', dur: 3.4 },
      { text: '成对读取末词「存」的真实 K′₀ 与 V₀ 通道数值，打包为本层 KV 缓存条目', dur: 4.2 },
      { text: 'K′ 与 V 成对落入 kv_cache 第 6 槽，核算单词单层 4,096 B (4 KiB) BF16 字节账', dur: 4.2 },
      { text: '横扫 pos=0..5 将 6 个历史位置的 K′/V 全部落槽（6 词 36 层共 864 KiB）', dur: 4.8 },
      { text: '本层常驻 KV Cache 落稳，接下来直接供 GQA 打分读取并在后续 Decode 复用', dur: 3.4 },
    ],
    beats30b: [
      { text: '点亮本层 KV Cache 槽位 [6, 2, 4, 128]，对齐右侧已旋转 K′ 与直通 V 的第 6 词槽', dur: 3.4 },
      { text: '成对读取末词「存」的真实 K′₀ 与 V₀ 通道数值，打包为 GQA 8:1 缓存条目', dur: 4.2 },
      { text: 'K′ 与 V 成对落入 kv_cache 第 6 槽，核算单词单层仅 2,048 B (2 KiB) BF16 字节账', dur: 4.2 },
      { text: '横扫 pos=0..5 将 6 个历史位置的 K′/V 全部落槽（48 层 6 词仅 576 KiB）', dur: 4.8 },
      { text: '本层常驻 KV Cache 落稳，接下来直接供 GQA 8:1 打分读取并在 Decode 复用', dur: 3.4 },
    ],
  },
  {
    n: 8,
    part: 'attn',
    shortTitle: 'GQA打分',
    title: '分组注意力打分 QKᵀ/√128 与因果掩码',
    comp: 'attn',
    focusIds: ['Q_rope', 'kv_cache', 'attn_scores'],
    readIds: ['Q_rope', 'kv_cache'],
    writeIds: ['attn_scores'],
    camera: 'attnBot',
    flow8b: ["Q'[6,32,128] 共读 K'[6,8,128]", 'Scores [32, 6, 6]', 'j>i 置 −∞'],
    flow30b: ["Q'[6,32,128] 共读 K'[6,4,128]", 'Scores [32, 6, 6]', 'j>i 置 −∞'],
    formula: (m) => `S_h[i,j] = (Q'_h[i] · K'_{⌊h/${m.gqaRatio}⌋}[j]) / √128 + Mask(j>i → −∞)`,
    summary: '每组 4 个 Q 头按索引 g=⌊h/4⌋ 零复制共读同 1 个 K′ 头做缩放点积，并对上三角未来位置 j>i 置 −∞。',
    summary30b: '每组 8 个 Q 头按索引 g=⌊h/8⌋ 零复制共读同 1 个 K′ 头做缩放点积，并对上三角未来位置 j>i 置 −∞。',
    beats: [
      { text: '锁定第 0 组查询头 Q′₀ 与共享键头 K′₀（GQA 4:1，Q′₀..Q′₃ 零复制共读 K′₀）', dur: 3.8 },
      { text: '计算末词 Q′₀[5] 与 K′₀[5] 的 128 维逐对乘加（含剩余维和），再除以 √128 得打分', dur: 4.6 },
      { text: '打分落入 attn_scores 末词行（索引 5）索引 5 列，并展开末词对全部 6 个历史键 j=0..5 的打分', dur: 4.6 },
      { text: '切换同组 Q′₁ 共读完全相同的 K′₀：键不变而查询不同，算出独立的第 1 头打分', dur: 4.4 },
      { text: '逐行扫过查询 pos=0..5 并施加因果掩码：未来位置 j>i 严格置 −∞ 屏蔽偷看', dur: 4.9 },
      { text: '32 个头的 [6, 6] 下三角因果打分矩阵全部就位，交接给逐行 Softmax', dur: 3.2 },
    ],
    beats30b: [
      { text: '锁定第 0 组查询头 Q′₀ 与共享键头 K′₀（GQA 8:1，Q′₀..Q′₇ 共读同 1 个 K′₀）', dur: 3.8 },
      { text: '计算末词 Q′₀[5] 与 K′₀[5] 的 128 维逐对乘加（含剩余维和），再除以 √128 得打分', dur: 4.6 },
      { text: '打分落入 attn_scores 末词行（索引 5）索引 5 列，并展开末词对全部 6 个历史键 j=0..5 的打分', dur: 4.6 },
      { text: '切换同组 Q′₁ 共读完全相同的 K′₀：键不变而查询不同，算出独立的第 1 头打分', dur: 4.4 },
      { text: '逐行扫过查询 pos=0..5 并施加因果掩码：未来位置 j>i 严格置 −∞ 屏蔽偷看', dur: 4.9 },
      { text: '32 个头的 [6, 6] 下三角因果打分矩阵全部就位，交接给逐行 Softmax', dur: 3.2 },
    ],
  },
  {
    n: 9,
    part: 'attn',
    shortTitle: '加权合头',
    title: 'Softmax 概率与 P·V 加权合头',
    comp: 'attn',
    focusIds: ['attn_scores', 'kv_cache', 'attn_pv'],
    readIds: ['attn_scores', 'kv_cache'],
    writeIds: ['attn_pv'],
    camera: 'attnBot',
    flow8b: ['P [32, 6, 6] (每行Σ=1)', 'P·V [6, 32, 128]', '拼接 [6, 4096]'],
    flow30b: ['P [32, 6, 6] (每行Σ=1)', 'P·V [6, 32, 128]', '拼接 [6, 4096]'],
    formula: (m) => `P_h = Softmax(S_h),  Ctx = Concat_{h=0..31}(P_h · V_{⌊h/${m.gqaRatio}⌋}) → [6, 4096]`,
    summary: '逐行 Softmax 将打分转为和等于 1 的注意力概率，按概率对全部可见历史 V 向量加权求和，并拼接 32 个头为 4096 维。',
    beats: [
      { text: '读取 attn_scores 末词「存」（索引 5）的 6 个原始分数，准备做数值稳定的逐行 Softmax', dur: 3.6 },
      { text: '每项减去行最大值取 exp 再除以行和，得到严格和为 1.00 的 6 词注意力权重 P[5, :]', dur: 4.4 },
      { text: '从 KV Cache 读出全部 6 个历史位置的共享 V₀ 向量，按权重 P[5, 0..5] 逐项乘加求和', dur: 4.6 },
      { text: '加权汇聚后的末词上下文向量落入 attn_pv 末词列（索引 5，融合前 5 词与自身信息）', dur: 3.8 },
      { text: '扫过 pos=0..5（注意 pos=0 仅看自己，结果严格等于 1.00·V₀）并拼接 32 头为 4096 维', dur: 4.9 },
      { text: '多头上下文张量 Ctx [6, 4096] 落稳，准备进入跨头输出投影 W_o', dur: 3.2 },
    ],
  },
  {
    n: 10,
    part: 'attn',
    shortTitle: '投影残差①',
    title: '输出投影 W_o 与残差相加①',
    comp: 'resid',
    focusIds: ['attn_pv', 'W_o', 'attn_out', 'residual_in', 'residual_mid'],
    readIds: ['attn_pv', 'W_o', 'residual_in'],
    writeIds: ['attn_out', 'residual_mid'],
    camera: 'attnBot',
    flow8b: ['Ctx [6,4096] · W_o [4096,4096]', 'Attn [6,4096]', 'res₁ = X₀ + Attn'],
    flow30b: ['Ctx [6,4096] · W_o [4096,2048]', 'Attn [6,2048]', 'res₁ = X₀ + Attn'],
    formula: (m) => `Attn = Ctx · W_o[4096, ${m.hidden}],  res₁ = X₀ + Attn  (单路残差直接相加)`,
    summary: 'W_o [4096, 4096] 跨头融合并映射回隐藏维 4096，再与右侧旁路原样保留的 X₀ 逐元素相加写回单路残差 res₁。',
    summary30b: 'W_o [4096, 2048] 跨头融合并将 32×128=4096 维压回隐藏维 2048，再与右侧旁路 X₀ 逐元素相加写回单路残差 res₁。',
    beats: [
      { text: '点亮 attn_out 槽位，读入合头向量 Ctx[5] [4096] 与输出投影权重 W_o 对应列', dur: 3.6 },
      { text: 'Ctx[5] 与 W_o 逐维乘加坍缩求和，完成 32 个注意力头的跨头线性融合', dur: 4.4 },
      { text: '注意力增量落入 attn_out 第 6 列并横扫全部 6 词填满 Attn [6, H]', dur: 4.4 },
      { text: '点亮主干 res₁ 槽位：对齐右侧无损旁路的 X₀[5] 与 attn_out[5] 做逐维加法', dur: 4.4 },
      { text: '相加结果写入单路主干 residual_mid 并扫过全部 6 词（无 mHC 4 路混合开销）', dur: 4.5 },
      { text: '注意力半层闭环完成，新残差 res₁ 留在主干上供前馈半层读取', dur: 3.2 },
    ],
  },
  {
    n: 11,
    part: 'ffn',
    shortTitle: '前馈归一',
    title: '前馈前 RMSNorm（第二处 Pre-Norm）',
    comp: 'norm',
    focusIds: ['residual_mid', 'gamma_ffn', 'x_ffn'],
    readIds: ['residual_mid', 'gamma_ffn'],
    writeIds: ['x_ffn'],
    camera: 'ffn',
    flow8b: ['res₁ [6, 4096]', 'γ₂ [4096]', 'X_ffn [6, 4096]'],
    flow30b: ['res₁ [6, 2048]', 'γ₂ [2048]', 'X_ffn [6, 2048]'],
    formula: (m) => `X_ffn = (res₁ / √(mean(res₁²)+10⁻⁶)) ⊙ γ₂  →  [6, ${m.hidden}]`,
    summary: '进入前馈子块前从单路主干 res₁ 分叉再做一次逐词 RMSNorm（乘 γ₂），主干 res₁ 保持原值继续向下旁路。',
    beats: [
      { text: '点亮 X_ffn 接收槽；主干 res₁ 保持原值旁路向下，向左分叉读入末词 res₁[5]', dur: 3.2 },
      { text: '对 res₁[5] 逐维求平方（与注意力前 RMSNorm 相同规则，独立权重 γ₂）', dur: 4.2 },
      { text: '求全部维度平方均值、加 ε=10⁻⁶ 开方，得出前馈入口均方根 rms₂', dur: 4.0 },
      { text: '逐通道除以本词 rms₂ 并乘缩放向量 γ₂，生成尺度稳定的前馈输入', dur: 4.2 },
      { text: '归一化向量落入 X_ffn 第 6 列并确认形状保持 [6, H]', dur: 3.5 },
      { text: '横扫全部 6 词各自求 rms₂ 填满 X_ffn，准备进入前馈网络', dur: 4.4 },
    ],
  },
  {
    n: 12,
    part: 'ffn',
    shortTitle: 'SwiGLU',
    shortTitle30b: '128选8',
    title: '前馈：SwiGLU 稠密 vs 128选8 稀疏 MoE',
    comp: 'dense',
    comp30b: 'expert',
    focusIds: [
      'x_ffn', 'W_gate', 'W_up', 'gate_ffn', 'up_ffn', 'h_ffn', 'W_down',
      'W_router', 'router_logits', 'topk_idx', 'topk_prob', 'W_moe_gu', 'moe_gu', 'moe_h', 'W_moe_down', 'moe_down', 'ffn_out',
    ],
    readIds: ['x_ffn', 'W_gate', 'W_up', 'W_down', 'W_router', 'W_moe_gu', 'W_moe_down'],
    writeIds: ['gate_ffn', 'up_ffn', 'h_ffn', 'router_logits', 'topk_idx', 'topk_prob', 'moe_gu', 'moe_h', 'moe_down', 'ffn_out'],
    camera: 'ffn',
    flow8b: ['X_ffn [6, 4096]', 'gate/up [6, 12288]', 'SiLU(gate)⊙up · W_down [12288,4096] → [6,4096]'],
    flow30b: ['Router [2048,128] → Softmax Top-8 (Σw=1)', '8×SwiGLU (768) → W_down → moe_down [6,8,2048]', 'Σ w_k·E_k(x) [6, 2048]'],
    formula: (m) => m.ffnKind === 'moe'
      ? 'w = Norm(Top8(Softmax_FP32(x·W_r))), Σw=1.0000, 0 共享专家, out = Σ_{k=1..8} w_k·E_k(x)'
      : 'FFN(x) = (SiLU(x·W_gate) ⊙ (x·W_up)) · W_down   (4096 → 12288 → 4096)',
    summary: 'Qwen3-8B 执行 100% 稠密 SwiGLU：X_ffn 先经 W_gate 与 W_up 双路 3× 升维至 12,288，无截断门控相乘后经 W_down 压回 4,096。',
    summary30b: 'Qwen3-30B-A3B 执行 128 选 8 纯路由稀疏 MoE：FP32 Softmax 选 Top-8 重归一（Σw=1，0 共享专家），仅唤醒 8 个专家完成 gate/up/SwiGLU/down 后加权归约。',
    beats: [
      { text: '门控升维：读入末词 X_ffn[5] [4096] 与 W_gate [4096, 12288] 逐维乘加算出 gate₀', dur: 4.6 },
      { text: 'gate[5,0] 落入 gate_ffn 末词行（索引 5）并扫过全部 6 词，完成 3× 升维门控支路 [6, 12288]', dur: 4.2 },
      { text: '内容升维：同一 X_ffn[5] 送入 W_up [4096, 12288] 逐维乘加算出内容支路 up₀', dur: 4.4 },
      { text: 'up₀ 落入 up_ffn 第 6 行并扫过全部 6 词，与 gate_ffn 通道一一对齐 [6, 12288]', dur: 4.2 },
      { text: '逐通道门控激活：算 SiLU(gate) = gate·σ(gate)（无 ±10 截断）并与 up 逐位对应相乘', dur: 4.4 },
      { text: '门控结果写入 h_ffn [6, 12288] 并扫过全部 6 词（完成非线性特征筛选）', dur: 4.0 },
      { text: '降维投影：h_ffn[5] [12288] 与 W_down [12288, 4096] 逐维乘加压回隐藏维 4,096', dur: 4.4 },
      { text: '降维结果落入 ffn_out 第 6 列并扫满 6 词 [6, 4096]，稠密前馈计算完成', dur: 3.8 },
    ],
    beats30b: [
      { text: '路由器打分：X_ffn[5] [2048] 乘 W_router [2048, 128]，给全部 128 个专家打出原始分数', dur: 3.6 },
      { text: '128 维路由 logits 落入 router_logits [6, 128]（每词各自独立选路）', dur: 3.2 },
      { text: '全池 FP32 Softmax 转概率并挑出前 8 大专家编号（如 #19, #57, #4…）写入 topk_idx [6, 8]', dur: 3.4 },
      { text: 'Top-8 原始概率除以 8 项之和做重归一（norm_topk_prob=true, Σw=1.0）写入 topk_prob [6, 8]', dur: 3.4 },
      { text: '仅唤醒命中的 8/128 专家切片（其余 120 专家零计算）：X_ffn 与 W_moe_gu 算 gate|up', dur: 3.6 },
      { text: '8 个命中专家的 gate|up 投影写入 moe_gu [6, 8, 1536]（单专家宽度 I_moe=768）', dur: 3.2 },
      { text: '每个命中专家内部独立算 SiLU(gate) ⊙ up，结果写入 moe_h [6, 8, 768]', dur: 3.4 },
      { text: '专家降维投影：8 个命中专家各用对应 W_moe_down [768, 2048] 将 moe_h 压回 2048 维', dur: 3.6 },
      { text: '8 份独立专家输出 E_k(x) 写入 moe_down [6, 8, 2048]（准备按路由权重加权合并）', dur: 3.2 },
      { text: '按重归一权重 w_k 加权归约 Σ_{k=1..8} w_k·E_k(x) 写入 ffn_out [6, 2048]（0 共享专家）', dur: 3.4 },
    ],
  },
  {
    n: 13,
    part: 'ffn',
    shortTitle: '前馈残差②',
    title: '残差相加②与单层输出',
    comp: 'resid',
    focusIds: ['ffn_out', 'residual_mid', 'residual_out'],
    readIds: ['ffn_out', 'residual_mid'],
    writeIds: ['residual_out'],
    camera: 'ffnBot',
    flow8b: ['res₁ [6, 4096] + FFN [6, 4096]', 'X₁ [6, 4096]'],
    flow30b: ['res₁ [6, 2048] + MoE [6, 2048]', 'X₁ [6, 2048]'],
    formula: (m) => `X₁ = res₁ + FFN(X_ffn)  →  [6, ${m.hidden}]`,
    summary: '前馈输出向右加回单路残差主干 res₁，完成第 0 层全部计算，输出形状与本层输入 X₀ 严格一致。',
    beats: [
      { text: '点亮本层出口槽位 X₁，对齐右侧无损旁路主干 res₁[5] 与前馈输出 ffn_out[5]', dur: 3.6 },
      { text: '逐通道精确相加 res₁[5] + ffn_out[5]（注意力增量与前馈增量共同写入残差流）', dur: 4.2 },
      { text: '第 0 层末词输出 X₁[5] 落入 residual_out 第 6 列', dur: 3.8 },
      { text: '横扫全部 6 词逐列完成 res₁ + ffn_out，填满 L00 完整输出 X₁ [6, H]', dur: 4.7 },
      { text: '第 0 层输出 X₁ 落稳，形状与入口严格一致，直接作为第 1 层同构输入向下传递', dur: 3.2 },
    ],
  },
  {
    n: 14,
    part: 'stack',
    shortTitle: '同构堆叠',
    title: '同构深层堆叠（36 层 / 48 层）',
    comp: 'layer',
    focusIds: ['residual_out', 'layer_stack'],
    readIds: ['residual_out'],
    writeIds: ['layer_stack'],
    camera: 'stack',
    flow8b: ['L00 → L01 → … → L35', '36 层全同构稠密'],
    flow30b: ['L00 → L01 → … → L47', '48 层全同构 MoE (0稠密层)'],
    formula: (m) => `L00 → L01 → … → L${m.numLayers - 1}  (${m.numLayers} 层完全同构，各持独立权重与本层 KV Cache)`,
    summary: 'Qwen3-8B 全部 36 层采用完全一致的 GQA 4:1 + 稠密 SwiGLU 同构结构，逐层精炼单路残差并各自写入本层 KV Cache。',
    summary30b: 'Qwen3-30B-A3B 全部 48 层均为 GQA 8:1 + 128选8 稀疏 MoE 同构结构（0 稠密层、0 共享专家），逐层精炼单路残差。',
    beats: [
      { text: 'L00 输出 X₁ 沿单路主干引线送入右侧同构层叠柱起点 L01（36 层全稠密同构）', dur: 3.6 },
      { text: '信号依次穿过前段折叠容器 L01..L10，每层使用独立权重并写入本层 4 KiB/词 KV Cache', dur: 4.4 },
      { text: '继续穿过中段深层容器 L11..L24，单路残差表示不断精炼，累计 KV 显存线性增长', dur: 4.4 },
      { text: '抵达末段 L25..L35 并穿过最后一层 L35，生成最终隐藏表示 X₃₆ [6, 4096]（累计 144 KiB/词）', dur: 4.4 },
      { text: '36 层同构主干全部算完，末层输出 X₃₆ 留在 L35 出口交接右侧最终归一化', dur: 3.2 },
    ],
    beats30b: [
      { text: 'L00 输出 X₁ 沿单路主干引线送入右侧同构层叠柱起点 L01（48 层全 MoE 同构）', dur: 3.6 },
      { text: '信号依次穿过前段折叠 MoE 容器 L01..L14，每层独立 128选8 路由并写 2 KiB/词 KV Cache', dur: 4.4 },
      { text: '继续穿过中段深层容器 L15..L32，全部为纯稀疏 MoE（0 稠密层、0 共享专家）', dur: 4.4 },
      { text: '抵达末段 L33..L47 并穿过最后一层 L47，生成最终隐藏表示 X₄₈ [6, 2048]（累计仅 96 KiB/词）', dur: 4.4 },
      { text: '48 层全 MoE 主干全部算完，末层输出 X₄₈ 留在 L47 出口交接右侧最终归一化', dur: 3.2 },
    ],
  },
  {
    n: 15,
    part: 'output',
    shortTitle: '独立输出头',
    title: '末层 RMSNorm 与独立 LM Head',
    comp: 'embed',
    focusIds: ['layer_stack_11', 'gamma_final', 'final_norm', 'W_lm_head', 'logits'],
    cameraIds: ['layer_stack_11', 'gamma_final', 'final_norm', 'W_lm_head', 'logits', 'probs_next'],
    readIds: ['layer_stack_11', 'gamma_final', 'final_norm', 'W_lm_head'],
    writeIds: ['final_norm', 'logits'],
    camera: 'output',
    flow8b: ['X₃₆ → X_norm [6, 4096]', '取末词 [1,4096] · W_head [4096,151936]', 'logits [1, 151936]'],
    flow30b: ['X₄₈ → X_norm [6, 2048]', '取末词 [1,2048] · W_head [2048,151936]', 'logits [1, 151936]'],
    formula: (m) => `X_norm = RMSNorm(X_${m.numLayers}, γ_f),  logits = X_norm[5] · W_head[${m.hidden}, 151936]  (非绑定)`,
    summary: '从末层输出读取 X_N 并经独立 γ_f 做最终 RMSNorm，仅抽取末词「存」列乘独立输出头 W_head（tie_word_embeddings=false）给 151,936 词打分。',
    beats: [
      { text: '点亮 final_norm 槽位，从右侧末层容器出口读取末词隐藏向量 X_N[5] 与增益 γ_f', dur: 3.6 },
      { text: '末层 RMSNorm：对 X_N[5] 求均方根 rms_f，逐维除以 rms_f 并乘 γ_f 统一最终尺度', dur: 4.4 },
      { text: '归一化结果写入 final_norm，并锁定第 6 列末词「存」（前 5 词无需打分预测下一词）', dur: 4.2 },
      { text: '将末词 X_norm[5] [1, H] 与独立权重 W_lm_head [H, 151936] 做逐维点积（与输入词表 E 不共享）', dur: 4.4 },
      { text: '汇总 151,936 个候选词未归一分数写入 logits [1, 151936]（「容量」#106656 实算点积居首）', dur: 4.5 },
      { text: '全词表 logits 落稳，交接下方 Softmax 与选词采样', dur: 3.4 },
    ],
  },
  {
    n: 16,
    part: 'output',
    shortTitle: '选词循环',
    title: 'Softmax 选词进入下一轮 Decode',
    comp: 'embed',
    focusIds: ['logits', 'probs_next'],
    cameraIds: ['final_norm', 'logits', 'probs_next'],
    readIds: ['logits'],
    writeIds: ['probs_next'],
    camera: 'output',
    flow8b: ['logits [1, 151936]', 'Softmax 候选概率', '选出新词 → 增量 Decode'],
    flow30b: ['logits [1, 151936]', 'Softmax 候选概率', '选出新词 → 增量 Decode'],
    formula: () => 'p = Softmax(logits),  next_id = Argmax(p)  →  下一轮仅输入 1 个新词并复用 KV Cache',
    summary: '将全词表 logits 经减最大值取指数与归一化转为概率分布，选出下一词「容量」(#106656)；随后转入单步 Decode 复用全层 KV Cache。',
    beats: [
      { text: '点亮 probs_next 接收槽，读取 logits [1, 151936] 头部候选词原始得分（此时尚未算概率）', dur: 3.6 },
      { text: '数值稳定指数化：各候选分减去最高分 max 后取 exp(z − max)，把得分映射为正权重', dur: 4.0 },
      { text: '除以全词表 151,936 项指数总和，坍缩得到和严格等于 100% 的候选概率分布', dur: 4.2 },
      { text: '按 Argmax 选出概率最高的新词「容量」(#106656) 沿箭头落入 probs_next 槽位', dur: 4.1 },
      { text: 'Prefill 闭环完成：新词接回句尾进入单步 Decode，历史 6 词直接复用全层 KV Cache', dur: 3.6 },
    ],
  },
];

export function segDuration(seg, variant = '8b') {
  return segBeats(seg, variant).reduce((s, b) => s + b.dur, 0);
}

export function totalDurationFor(variant = '8b') {
  return QWEN_SEGMENTS.reduce((s, seg) => s + segDuration(seg, variant), 0);
}

export const TOTAL_DURATION = totalDurationFor('8b');

const TIMELINE_EPS = 1e-9;

export function resolveTimelineAt(rawSec, rawVariant = '8b') {
  const v = getQwenVariant(rawVariant);
  const total = totalDurationFor(v) || 1;
  const elapsed = Math.max(0, Math.min(total, Number(rawSec) || 0));
  let segStart = 0;
  for (let i = 0; i < QWEN_SEGMENTS.length; i++) {
    const seg = QWEN_SEGMENTS[i];
    const sd = segDuration(seg, v) || 1;
    if (elapsed < segStart + sd - TIMELINE_EPS || i === QWEN_SEGMENTS.length - 1) {
      const segElapsed = Math.max(0, Math.min(sd, elapsed - segStart));
      const bs = segBeats(seg, v);
      let rem = segElapsed;
      let beatIdx = 0;
      let beatFrac = 0;
      for (let b = 0; b < bs.length; b++) {
        const bd = bs[b].dur || 1;
        if (rem < bd - TIMELINE_EPS || b === bs.length - 1) {
          beatIdx = b;
          beatFrac = Math.min(1, Math.max(0, rem / bd));
          break;
        }
        rem = Math.max(0, rem - bd);
      }
      return {
        segN: seg.n,
        segIndex: i,
        segStart,
        segDuration: sd,
        segElapsed,
        beatIdx,
        beatFrac,
        elapsed,
        totalDuration: total,
        normFrac: elapsed / total,
      };
    }
    segStart += sd;
  }
  return {
    segN: 1,
    segIndex: 0,
    segStart: 0,
    segDuration: 1,
    segElapsed: 0,
    beatIdx: 0,
    beatFrac: 0,
    elapsed: 0,
    totalDuration: total,
    normFrac: 0,
  };
}

export function timelineOffsetFor(segN, beatIdx = 0, beatFrac = 0, rawVariant = '8b') {
  const v = getQwenVariant(rawVariant);
  const idx = Math.max(0, Math.min(QWEN_SEGMENTS.length - 1, (Number(segN) || 1) - 1));
  let t = 0;
  for (let i = 0; i < idx; i++) t += segDuration(QWEN_SEGMENTS[i], v);
  const bs = segBeats(QWEN_SEGMENTS[idx], v);
  const clampedBeat = Math.max(0, Math.min(bs.length - 1, Number(beatIdx) || 0));
  for (let b = 0; b < clampedBeat; b++) t += bs[b]?.dur || 1;
  const curDur = bs[clampedBeat]?.dur || 1;
  return t + Math.max(0, Math.min(1, Number(beatFrac) || 0)) * curDur;
}
