// Deterministic 3D layout for Qwen3-8B (dense) and Qwen3-30B-A3B (MoE),
// reusing the GLM master coordinate convention (flow-layout.js: toWorld, ptWorld, HEAD_GAP)
// with explicit 3D depth-projection clearances so receding multi-head/expert stacks never occlude neighbors.
import { HEAD_GAP, ptWorld, toWorld } from '../glm-flow/flow-layout.js';
import { DEPTH, DIM, HEAD_THICK, MIN, ROW } from '../glm-flow/truth-layout.js';
import { QWEN_MODELS, getQwenVariant } from './qwen-spec.js';

export { HEAD_GAP, ptWorld, toWorld };

const T = 6;
const Tw = T * ROW;
const GAP_W = 10;
const GAP_V = 18;
const PAD = 1.0;
const P_GAP = 4.2;
const X_OUT = 0;
const XR = X_OUT - Tw;
const SLAB_GAP = 1.05;

const cells = (n) => Math.max(1, Math.round(n / 256));
const dimLen = (n) => Math.max(n * DIM, MIN * 3);

// Horizontal & vertical clearances accounting for 3D perspective projection of -Z stacks:
const clearX = (d) => Math.max(10, Math.ceil(d * 0.62) + 8);
const clearY = (d) => Math.max(16, Math.ceil(d * 0.74) + 12);

function mkBlock({
  id,
  label,
  shapeText,
  comp,
  kind,
  orient,
  x0,
  y0,
  w,
  h,
  d,
  div,
  cut,
  alt = null,
  headGap = 0,
  deck = null,
  group = 'layer',
  elided = null,
  dimHint = '',
  layerStart = null,
  layerEnd = null,
  layerCount = null,
}) {
  return {
    id,
    label,
    shapeText,
    comp,
    kind,
    orient,
    group,
    elided,
    dimHint,
    layerStart,
    layerEnd,
    layerCount,
    x0,
    x1: x0 + w,
    y0,
    y1: y0 + h,
    z0: -d,
    z1: 0,
    div,
    cut,
    alt,
    headGap,
    t: {
      name: label,
      deck,
      colsUnit: orient === 'col' && shapeText.includes('6, 6') ? 'token' : undefined,
    },
  };
}

export const STACK_SHOWN_SLABS = 12;

export function formatLayerTag(n) {
  return `L${String(n).padStart(2, '0')}`;
}

export function formatLayerRange(start, end) {
  return start === end ? formatLayerTag(start) : `${formatLayerTag(start)}–${formatLayerTag(end)}`;
}

/**
 * Deterministic contiguous partition of homogeneous layers L01..L(numLayers-1) onto `shownSlabs`
 * folded layer containers: slab 0 is strictly L01, slab N-1 is strictly L(numLayers-1), and the
 * middle slabs monotonically partition L02..L(numLayers-2) with zero overlap or skipped layers.
 */
export function buildStackLayerPlan(numLayers, shownSlabs = STACK_SHOWN_SLABS) {
  const stackCount = Math.max(1, numLayers - 1);
  const count = Math.min(stackCount, Math.max(2, shownSlabs));
  const plan = [];
  if (count >= stackCount) {
    for (let i = 0; i < stackCount; i++) {
      const l = i + 1;
      plan.push({
        slabIndex: i,
        id: i === 0 ? 'layer_stack' : `layer_stack_${i}`,
        layerStart: l,
        layerEnd: l,
        layerCount: 1,
        rangeText: formatLayerTag(l),
      });
    }
    return plan;
  }
  plan.push({
    slabIndex: 0,
    id: 'layer_stack',
    layerStart: 1,
    layerEnd: 1,
    layerCount: 1,
    rangeText: formatLayerTag(1),
  });
  const midSlabs = count - 2;
  const midStart = 2;
  const midEnd = numLayers - 2;
  const midCount = midEnd - midStart + 1;
  for (let k = 0; k < midSlabs; k++) {
    const layerStart = midStart + Math.floor((k * midCount) / midSlabs);
    const layerEnd = Math.max(layerStart, midStart + Math.floor(((k + 1) * midCount) / midSlabs) - 1);
    const slabIndex = k + 1;
    plan.push({
      slabIndex,
      id: `layer_stack_${slabIndex}`,
      layerStart,
      layerEnd,
      layerCount: layerEnd - layerStart + 1,
      rangeText: formatLayerRange(layerStart, layerEnd),
    });
  }
  const lastL = numLayers - 1;
  plan.push({
    slabIndex: count - 1,
    id: `layer_stack_${count - 1}`,
    layerStart: lastL,
    layerEnd: lastL,
    layerCount: 1,
    rangeText: formatLayerTag(lastL),
  });
  return plan;
}

export function stackSlabIndexForLayer(layerIdx, numLayers, shownSlabs = STACK_SHOWN_SLABS) {
  const plan = buildStackLayerPlan(numLayers, shownSlabs);
  const clamped = Math.max(1, Math.min(numLayers - 1, Math.round(layerIdx)));
  for (let i = 0; i < plan.length; i++) {
    if (clamped >= plan[i].layerStart && clamped <= plan[i].layerEnd) return i;
  }
  return plan.length - 1;
}

function headStackDepth(nHeads) {
  return Math.min(nHeads, 32) * HEAD_THICK * (1 + SLAB_GAP);
}

export function layoutQwenLayer(rawVariant = '8b', { offsetX = 0, offsetY = 0 } = {}) {
  const variant = getQwenVariant(rawVariant);
  const spec = QWEN_MODELS[variant];
  const isMoe = spec.ffnKind === 'moe';
  const H = spec.hidden;
  const hH = dimLen(H);
  const hHead = Math.max(dimLen(spec.headDim) * 2.35, 3.6);
  const qDepth = headStackDepth(spec.numHeads);
  const kvDepth = headStackDepth(spec.numKvHeads);
  const rightClear = clearX(qDepth);
  const LANE_KV = X_OUT + rightClear - 4;
  const LANE_PV = LANE_KV + 4.5;
  const LANE_Q = LANE_PV + 4.5;
  const XS = LANE_Q + 9;

  const blocks = [];
  const arrows = [];
  const B = {};

  const add = (cfg) => {
    const b = mkBlock({ ...cfg, x0: cfg.x0 + offsetX, y0: cfg.y0 + offsetY });
    blocks.push(b);
    B[b.id] = b;
    return b;
  };
  const cx = (b) => (b.x0 + b.x1) / 2;
  const cy = (b) => (b.y0 + b.y1) / 2;
  const arrow = (from, to, pts, extra = {}) =>
    arrows.push({
      from,
      to,
      pts,
      head: true,
      w: extra.spine ? 2.8 : extra.lane ? 1.7 : 2.1,
      comp: B[from]?.comp || 'resid',
      ...extra,
    });
  const down = (a, b, extra) => arrow(a.id, b.id, [[cx(a), a.y1 + PAD], [cx(a), b.y0 - PAD]], extra);
  const across = (a, b, extra) => arrow(a.id, b.id, [[a.x1 + PAD, cy(b)], [b.x0 - PAD, cy(b)]], extra);

  // 1. Single-stream residual input on right spine + Attention Pre-RMSNorm
  const rin = add({
    id: 'residual_in',
    label: '残差输入 X₀',
    shapeText: `[6, ${H}]`,
    dimHint: `6 词 × ${H} 维（1 词 1 列）`,
    comp: 'resid',
    kind: 'data',
    orient: 'col',
    group: 'attn',
    x0: XS,
    y0: 0,
    w: Tw,
    h: hH,
    d: DEPTH,
    div: [T, cells(H), 1],
    cut: [1, 0, 0],
  });
  const xA = add({
    id: 'x_attn',
    label: 'Pre-RMSNorm X_n',
    shapeText: `[6, ${H}]`,
    dimHint: '尺度拉齐，形状不变',
    comp: 'norm',
    kind: 'data',
    orient: 'col',
    group: 'attn',
    x0: XR,
    y0: 0,
    w: Tw,
    h: hH,
    d: DEPTH,
    div: [T, cells(H), 1],
    cut: [1, 0, 0],
  });
  const gA = add({
    id: 'gamma_attn',
    label: 'γ₁ 缩放向量',
    shapeText: `[${H}]`,
    comp: 'norm',
    kind: 'weight',
    orient: 'rod',
    group: 'attn',
    x0: XR - P_GAP - 1.8,
    y0: 0,
    w: 1.8,
    h: hH,
    d: 1.8,
    div: [1, cells(H), 1],
    cut: [0, 0, 0],
  });
  arrow('residual_in', 'x_attn', [[rin.x0 - PAD, cy(xA)], [xA.x1 + PAD, cy(xA)]], { comp: 'resid' });
  across(gA, xA, { w: 1.5 });

  // 2. GQA Q / K / V projections + Per-Head QK-Norm + RoPE (theta = 1,000,000)
  // Align columns right-to-left with full depth-projection clearance so 32-head stacks never overlap.
  const qColGap = clearX(qDepth);
  const X_ROPE = XR;
  const X_QNORM = X_ROPE - qColGap - Tw;
  const X_PROJ = X_QNORM - qColGap - Tw;
  const wProjW = Math.min(hH, 24);
  const X_WPROJ = X_PROJ - qColGap - wProjW;

  let y = xA.y1 + clearY(qDepth) + 8;
  const rows = [
    ['W_q', 'Q', 'q_norm', 'Q_norm', 'Q_rope', spec.numHeads, qDepth, '32头×128', clearY(kvDepth) + 12],
    ['W_k', 'K', 'k_norm', 'K_norm', 'K_rope', spec.numKvHeads, kvDepth, `${spec.numKvHeads}头×128`, clearY(kvDepth) + 10],
    ['W_v', 'V', null, null, null, spec.numKvHeads, kvDepth, `${spec.numKvHeads}头×128 (直通)`, clearY(kvDepth) + 8],
  ];

  for (const [wid, qid, nid, qnid, rid, nH, dH, tag, afterGap] of rows) {
    const Wb = add({
      id: wid,
      label: wid,
      shapeText: `[${H}, ${nH}×128]`,
      comp: 'attn',
      kind: 'weight',
      orient: 'wl',
      group: 'attn',
      x0: X_WPROJ,
      y0: y,
      w: wProjW,
      h: hHead,
      d: dH,
      div: [cells(H), 1, nH],
      cut: [0, 0, 1],
      alt: 'z',
      headGap: SLAB_GAP,
      deck: { kind: 'head', n: nH },
    });
    const Pb = add({
      id: qid,
      label: `${qid} (${tag})`,
      shapeText: `[6, ${nH}, 128]`,
      comp: 'attn',
      kind: 'data',
      orient: 'col',
      group: 'attn',
      x0: X_PROJ,
      y0: y,
      w: Tw,
      h: hHead,
      d: dH,
      div: [T, 1, nH],
      cut: [1, 0, 1],
      alt: 'z',
      headGap: SLAB_GAP,
      deck: { kind: 'head', n: nH },
    });
    across(Wb, Pb);
    let rowBottom = Pb.y1;
    if (nid && qnid && rid) {
      const qnb = add({
        id: qnid,
        label: `${qid} 逐头 QK-Norm`,
        shapeText: `[6, ${nH}, 128]`,
        comp: 'norm',
        kind: 'data',
        orient: 'col',
        group: 'attn',
        x0: X_QNORM,
        y0: y,
        w: Tw,
        h: hHead,
        d: dH,
        div: [T, 1, nH],
        cut: [1, 0, 1],
        alt: 'z',
        headGap: SLAB_GAP,
        deck: { kind: 'head', n: nH },
      });
      // Place per-head 128-d RMSNorm weight bar directly below Q_norm/K_norm (zero -Z overhang below y1!)
      const nbW = Tw * 0.56;
      const nb = add({
        id: nid,
        label: `${nid} 权重`,
        shapeText: `[128]`,
        comp: 'norm',
        kind: 'weight',
        orient: 'bar',
        group: 'attn',
        x0: X_QNORM + (Tw - nbW) * 0.5,
        y0: qnb.y1 + 8.5,
        w: nbW,
        h: 2.2,
        d: 2.2,
        div: [1, 1, 1],
        cut: [0, 0, 0],
      });
      const rb = add({
        id: rid,
        label: `${qid}' RoPE`,
        shapeText: `[6, ${nH}, 128]`,
        comp: 'attn',
        kind: 'data',
        orient: 'col',
        group: 'attn',
        x0: X_ROPE,
        y0: y,
        w: Tw,
        h: hHead,
        d: dH,
        div: [T, 1, nH],
        cut: [1, 0, 1],
        alt: 'z',
        headGap: SLAB_GAP,
        deck: { kind: 'head', n: nH },
      });
      across(Pb, qnb);
      arrow(nb.id, qnb.id, [[cx(nb), nb.y0 - PAD], [cx(qnb), qnb.y1 + PAD]], { w: 1.5 });
      across(qnb, rb);
      rowBottom = nb.y1;
    }
    y = rowBottom + afterGap;
  }

  // Fan out x_attn -> Q, K, V along clean outer-left distributor bus (100% clear of receding -Z stacks)
  const yBusTop = xA.y1 + 8;
  const xOuterK = B.W_q.x0 - 15;
  const xOuterV = B.W_q.x0 - 21;
  arrow('x_attn', 'Q', [
    [cx(xA), xA.y1 + PAD],
    [cx(xA), yBusTop],
    [cx(B.Q), yBusTop],
    [cx(B.Q), B.Q.y0 - PAD],
  ]);
  arrow(
    'x_attn',
    'K',
    [
      [cx(xA), xA.y1 + PAD],
      [cx(xA), yBusTop],
      [xOuterK, yBusTop],
      [xOuterK, B.K.y0 - 10],
      [cx(B.K), B.K.y0 - 10],
      [cx(B.K), B.K.y0 - PAD],
    ],
    { w: 1.6 },
  );
  arrow(
    'x_attn',
    'V',
    [
      [cx(xA), xA.y1 + PAD],
      [cx(xA), yBusTop],
      [xOuterV, yBusTop],
      [xOuterV, B.V.y0 - 10],
      [cx(B.V), B.V.y0 - 10],
      [cx(B.V), B.V.y0 - PAD],
    ],
    { w: 1.6 },
  );

  // 3. KV Cache, GQA Scores/Mask, Softmax/PV, W_o, Residual Add 1
  const kvBox = add({
    id: 'kv_cache',
    label: `KV Cache (${spec.kvBytesPerTokenLayer} B/词/层 · 6词 ${variant === '30b-a3b' ? 12 : 24} KiB)`,
    shapeText: `[6, 2, ${spec.numKvHeads}, 128]`,
    dimHint: `每 ${spec.gqaRatio} 个 Q 头共读 1 组 KV`,
    comp: 'attn',
    kind: 'data',
    orient: 'col',
    group: 'attn',
    x0: XR,
    y0: y,
    w: Tw,
    h: hHead * 1.45,
    d: kvDepth,
    div: [T, 2, spec.numKvHeads],
    cut: [1, 1, 1],
    alt: 'z',
    headGap: SLAB_GAP,
    deck: { kind: 'head', n: spec.numKvHeads },
  });
  const lKV = offsetX + LANE_KV;
  const lPV = offsetX + LANE_PV;
  const lQ = offsetX + LANE_Q;
  arrow(
    'K_rope',
    'kv_cache',
    [
      [B.K_rope.x1 + PAD, cy(B.K_rope)],
      [lKV, cy(B.K_rope)],
      [lKV, cy(kvBox)],
      [kvBox.x1 + PAD, cy(kvBox)],
    ],
    { lane: 1 },
  );
  arrow(
    'V',
    'kv_cache',
    [
      [B.V.x1 + PAD, cy(B.V)],
      [cx(kvBox) - 3.5, cy(B.V)],
      [cx(kvBox) - 3.5, kvBox.y0 - PAD],
    ],
    { lane: 1 },
  );

  y = kvBox.y1 + clearY(qDepth) + 6;
  const scores = add({
    id: 'attn_scores',
    label: `GQA 打分+因果掩码 (${spec.gqaRatio}:1)`,
    shapeText: `[32, 6, 6]`,
    dimHint: '6查询词 × 6键词，上三角置 −∞',
    comp: 'attn',
    kind: 'data',
    orient: 'col',
    group: 'attn',
    x0: XR,
    y0: y,
    w: Tw,
    h: Tw * 0.68,
    d: qDepth,
    div: [T, T, spec.numHeads],
    cut: [1, 1, 1],
    alt: 'z',
    headGap: SLAB_GAP,
    deck: { kind: 'head', n: spec.numHeads },
  });
  arrow(
    'Q_rope',
    'attn_scores',
    [
      [B.Q_rope.x1 + PAD, cy(B.Q_rope)],
      [lQ, cy(B.Q_rope)],
      [lQ, cy(scores)],
      [scores.x1 + PAD, cy(scores)],
    ],
    { lane: 2 },
  );
  down(kvBox, scores);

  y = scores.y1 + clearY(qDepth) + 6;
  const pv = add({
    id: 'attn_pv',
    label: 'Softmax·V 加权合头',
    shapeText: `[6, 32, 128] → [6, 4096]`,
    comp: 'attn',
    kind: 'data',
    orient: 'col',
    group: 'attn',
    x0: XR,
    y0: y,
    w: Tw,
    h: hHead * 1.45,
    d: qDepth,
    div: [T, 1, spec.numHeads],
    cut: [1, 0, 1],
    alt: 'z',
    headGap: SLAB_GAP,
    deck: { kind: 'head', n: spec.numHeads },
  });
  down(scores, pv);
  arrow(
    'kv_cache',
    'attn_pv',
    [
      [kvBox.x1 + PAD, cy(kvBox) + 2.2],
      [lPV, cy(kvBox) + 2.2],
      [lPV, cy(pv)],
      [pv.x1 + PAD, cy(pv)],
    ],
    { lane: 1 },
  );

  y = pv.y1 + clearY(DEPTH) + 6;
  const aout = add({
    id: 'attn_out',
    label: 'Attn 输出',
    shapeText: `[6, ${H}]`,
    comp: 'attn',
    kind: 'data',
    orient: 'col',
    group: 'attn',
    x0: XR,
    y0: y,
    w: Tw,
    h: hH,
    d: DEPTH,
    div: [T, cells(H), 1],
    cut: [1, 0, 0],
  });
  const Wo = add({
    id: 'W_o',
    label: 'W_o 输出投影',
    shapeText: `[4096, ${H}]`,
    comp: 'attn',
    kind: 'weight',
    orient: 'wl',
    group: 'attn',
    x0: XR - GAP_W - 24,
    y0: y,
    w: 24,
    h: hH,
    d: DEPTH,
    div: [spec.numHeads, cells(H), 1],
    cut: [1, 0, 0],
    alt: 'x',
  });
  down(pv, aout);
  across(Wo, aout);

  const rmid = add({
    id: 'residual_mid',
    label: '残差相加① res₁',
    shapeText: `[6, ${H}]`,
    comp: 'resid',
    kind: 'data',
    orient: 'col',
    group: 'attn',
    x0: XS,
    y0: y,
    w: Tw,
    h: hH,
    d: DEPTH,
    div: [T, cells(H), 1],
    cut: [1, 0, 0],
  });
  arrow('attn_out', 'residual_mid', [[aout.x1 + PAD, cy(aout)], [rmid.x0 - PAD, cy(rmid)]]);
  arrow('residual_in', 'residual_mid', [[cx(rin), rin.y1 + PAD], [cx(rin), rmid.y0 - PAD]], { spine: true });

  // 4. Second Pre-RMSNorm + FFN (Dense SwiGLU or 30B-A3B 128-choose-8 MoE, 0 shared experts)
  const eDepth = headStackDepth(24);
  y = aout.y1 + (isMoe ? clearY(eDepth) + 8 : clearY(DEPTH) + 8);
  const xF = add({
    id: 'x_ffn',
    label: 'Pre-RMSNorm X_ffn',
    shapeText: `[6, ${H}]`,
    comp: 'norm',
    kind: 'data',
    orient: 'col',
    group: 'ffn',
    x0: XR,
    y0: y,
    w: Tw,
    h: hH,
    d: DEPTH,
    div: [T, cells(H), 1],
    cut: [1, 0, 0],
  });
  const gF = add({
    id: 'gamma_ffn',
    label: 'γ₂ 缩放向量',
    shapeText: `[${H}]`,
    comp: 'norm',
    kind: 'weight',
    orient: 'rod',
    group: 'ffn',
    x0: XR - P_GAP - 1.8,
    y0: y,
    w: 1.8,
    h: hH,
    d: 1.8,
    div: [1, cells(H), 1],
    cut: [0, 0, 0],
  });
  across(gF, xF, { w: 1.5 });
  arrow(
    'residual_mid',
    'x_ffn',
    [
      [rmid.x0 + 3.5, rmid.y1 + PAD],
      [rmid.x0 + 3.5, cy(xF)],
      [xF.x1 + PAD, cy(xF)],
    ],
    { comp: 'resid', lane: 2 },
  );

  let fout;
  if (!isMoe) {
    const ffnW = 34;
    const Wg = add({
      id: 'W_gate',
      label: 'W_gate',
      shapeText: `[4096, 12288]`,
      comp: 'dense',
      kind: 'weight',
      orient: 'wt',
      group: 'ffn',
      x0: gF.x0 - GAP_W - ffnW,
      y0: y,
      w: ffnW,
      h: hH,
      d: DEPTH,
      div: [24, cells(H), 1],
      cut: [0, 0, 0],
    });
    const Wu = add({
      id: 'W_up',
      label: 'W_up',
      shapeText: `[4096, 12288]`,
      comp: 'dense',
      kind: 'weight',
      orient: 'wt',
      group: 'ffn',
      x0: Wg.x0 - 8 - ffnW,
      y0: y,
      w: ffnW,
      h: hH,
      d: DEPTH,
      div: [24, cells(H), 1],
      cut: [0, 0, 0],
    });
    const gY = Wg.y1 + GAP_V;
    const g = add({
      id: 'gate_ffn',
      label: 'gate 门控支路',
      shapeText: `[6, 12288]`,
      comp: 'dense',
      kind: 'data',
      orient: 'row',
      group: 'ffn',
      x0: Wg.x0,
      y0: gY,
      w: ffnW,
      h: Tw * 0.72,
      d: DEPTH,
      div: [24, T, 1],
      cut: [0, 1, 0],
    });
    const u = add({
      id: 'up_ffn',
      label: 'up 内容支路',
      shapeText: `[6, 12288]`,
      comp: 'dense',
      kind: 'data',
      orient: 'row',
      group: 'ffn',
      x0: Wu.x0,
      y0: gY,
      w: ffnW,
      h: Tw * 0.72,
      d: DEPTH,
      div: [24, T, 1],
      cut: [0, 1, 0],
    });
    const hh = add({
      id: 'h_ffn',
      label: 'SiLU(gate)⊙up',
      shapeText: `[6, 12288]`,
      comp: 'dense',
      kind: 'data',
      orient: 'row',
      group: 'ffn',
      x0: Wg.x0,
      y0: g.y1 + GAP_V,
      w: ffnW,
      h: Tw * 0.72,
      d: DEPTH,
      div: [24, T, 1],
      cut: [0, 1, 0],
    });
    const Wd = add({
      id: 'W_down',
      label: 'W_down',
      shapeText: `[12288, 4096]`,
      comp: 'dense',
      kind: 'weight',
      orient: 'wl',
      group: 'ffn',
      x0: Wg.x0,
      y0: hh.y1 + GAP_V,
      w: ffnW,
      h: hH,
      d: DEPTH,
      div: [24, cells(H), 1],
      cut: [0, 0, 0],
    });
    fout = add({
      id: 'ffn_out',
      label: 'SwiGLU 输出',
      shapeText: `[6, 4096]`,
      comp: 'dense',
      kind: 'data',
      orient: 'col',
      group: 'ffn',
      x0: XR,
      y0: Wd.y0,
      w: Tw,
      h: hH,
      d: DEPTH,
      div: [T, cells(H), 1],
      cut: [1, 0, 0],
    });
    const yMid1 = Wg.y1 + GAP_V * 0.48;
    const yMid2 = g.y1 + GAP_V * 0.5;
    arrow('x_ffn', 'gate_ffn', [[cx(xF), xF.y1 + PAD], [cx(xF), cy(g)], [g.x1 + PAD, cy(g)]]);
    arrow(
      'x_ffn',
      'up_ffn',
      [
        [cx(xF) - 3, xF.y1 + PAD],
        [cx(xF) - 3, yMid1],
        [cx(u) + 5, yMid1],
        [cx(u) + 5, u.y0 - PAD],
      ],
      { w: 1.6 },
    );
    down(Wg, g);
    down(Wu, u);
    down(g, hh);
    arrow('up_ffn', 'h_ffn', [
      [cx(u), u.y1 + PAD],
      [cx(u), yMid2],
      [hh.x0 + 6, yMid2],
      [hh.x0 + 6, hh.y0 - PAD],
    ]);
    arrow('h_ffn', 'ffn_out', [[hh.x1 + PAD, cy(hh)], [cx(fout), cy(hh)], [cx(fout), fout.y0 - PAD]]);
    across(Wd, fout);
  } else {
    const rW = 18;
    const eW = 28;
    const pickDepth = headStackDepth(8);
    const eColGap = clearX(eDepth) + 6;
    const Wr = add({
      id: 'W_router',
      label: 'W_router (128)',
      shapeText: `[2048, 128]`,
      comp: 'router',
      kind: 'weight',
      orient: 'wt',
      group: 'ffn',
      x0: gF.x0 - GAP_W - rW,
      y0: y,
      w: rW,
      h: hH,
      d: DEPTH,
      div: [8, cells(H), 1],
      cut: [1, 0, 0],
    });
    const Wgu = add({
      id: 'W_moe_gu',
      label: '128 专家 W_gate|up',
      shapeText: `[128, 2048, 2×768]`,
      elided: '128 专家池 (24/128 片) ⋯',
      comp: 'expert',
      kind: 'weight',
      orient: 'wt',
      group: 'ffn',
      x0: Wr.x0 - eColGap - eW,
      y0: y,
      w: eW,
      h: hH,
      d: eDepth,
      div: [6, cells(H), 24],
      cut: [0, 0, 1],
      alt: 'z',
      headGap: SLAB_GAP,
      deck: { kind: 'head', n: 24 },
    });
    const rY = Wr.y1 + GAP_V;
    const rl = add({
      id: 'router_logits',
      label: '路由打分 / FP32 Softmax',
      shapeText: `[6, 128]`,
      comp: 'router',
      kind: 'data',
      orient: 'row',
      group: 'ffn',
      x0: Wr.x0,
      y0: rY,
      w: rW,
      h: Tw * 0.58,
      d: DEPTH,
      div: [8, T, 1],
      cut: [1, 1, 0],
    });
    const ti = add({
      id: 'topk_idx',
      label: 'Top-8 专家索引',
      shapeText: `[6, 8]`,
      comp: 'router',
      kind: 'data',
      orient: 'row',
      group: 'ffn',
      x0: Wr.x0,
      y0: rl.y1 + 15,
      w: rW,
      h: Tw * 0.58,
      d: DEPTH,
      div: [8, T, 1],
      cut: [1, 1, 0],
    });
    const tp = add({
      id: 'topk_prob',
      label: 'Top-8 重归一 (Σw=1)',
      shapeText: `[6, 8]`,
      dimHint: '0 共享专家',
      comp: 'router',
      kind: 'data',
      orient: 'row',
      group: 'ffn',
      x0: Wr.x0,
      y0: ti.y1 + 15,
      w: rW,
      h: Tw * 0.58,
      d: DEPTH,
      div: [8, T, 1],
      cut: [1, 1, 0],
    });
    const egu = add({
      id: 'moe_gu',
      label: 'Top-8 专家 gate|up',
      shapeText: `[6, 8, 1536]`,
      comp: 'expert',
      kind: 'data',
      orient: 'row',
      group: 'ffn',
      x0: Wgu.x0,
      y0: ti.y0,
      w: eW,
      h: Tw * 0.65,
      d: pickDepth,
      div: [6, T, 8],
      cut: [0, 1, 1],
      alt: 'z',
      headGap: SLAB_GAP,
      deck: { kind: 'head', n: 8 },
    });
    const eh = add({
      id: 'moe_h',
      label: '8×SwiGLU (I_moe=768)',
      shapeText: `[6, 8, 768]`,
      comp: 'expert',
      kind: 'data',
      orient: 'row',
      group: 'ffn',
      x0: Wgu.x0,
      y0: egu.y1 + clearY(pickDepth),
      w: eW,
      h: Tw * 0.65,
      d: pickDepth,
      div: [6, T, 8],
      cut: [0, 1, 1],
      alt: 'z',
      headGap: SLAB_GAP,
      deck: { kind: 'head', n: 8 },
    });
    const Wdn = add({
      id: 'W_moe_down',
      label: '128 专家 W_down',
      shapeText: `[128, 768, 2048]`,
      elided: '128 专家池 (24/128 片) ⋯',
      comp: 'expert',
      kind: 'weight',
      orient: 'wl',
      group: 'ffn',
      x0: Wgu.x0,
      y0: Math.max(eh.y1, tp.y1) + clearY(eDepth) + 6,
      w: eW,
      h: hH,
      d: eDepth,
      div: [6, cells(H), 24],
      cut: [0, 0, 1],
      alt: 'z',
      headGap: SLAB_GAP,
      deck: { kind: 'head', n: 24 },
    });
    const edown = add({
      id: 'moe_down',
      label: '8 专家 down_proj 输出',
      shapeText: `[6, 8, 2048]`,
      dimHint: '各命中专家独立压回 2048 维',
      comp: 'expert',
      kind: 'data',
      orient: 'col',
      group: 'ffn',
      x0: Wdn.x1 + clearX(eDepth) - 2,
      y0: Wdn.y0,
      w: Tw,
      h: hH,
      d: pickDepth,
      div: [T, cells(H), 8],
      cut: [1, 0, 1],
      alt: 'z',
      headGap: SLAB_GAP,
      deck: { kind: 'head', n: 8 },
    });
    fout = add({
      id: 'ffn_out',
      label: 'MoE 加权和 (0 共享)',
      shapeText: `[6, 2048]`,
      comp: 'expert',
      kind: 'data',
      orient: 'col',
      group: 'ffn',
      x0: XR,
      y0: Wdn.y0,
      w: Tw,
      h: hH,
      d: DEPTH,
      div: [T, cells(H), 1],
      cut: [1, 0, 0],
    });
    const xMoeCorridor = Wdn.x1 + clearX(eDepth) - 4;
    arrow('x_ffn', 'router_logits', [[cx(xF), xF.y1 + PAD], [cx(xF), cy(rl)], [rl.x1 + PAD, cy(rl)]]);
    arrow(
      'x_ffn',
      'moe_gu',
      [
        [cx(xF) - 3, xF.y1 + PAD],
        [cx(xF) - 3, Wr.y1 + 7],
        [xMoeCorridor - 4, Wr.y1 + 7],
        [xMoeCorridor - 4, cy(egu) - 1.5],
        [egu.x1 + PAD, cy(egu) - 1.5],
      ],
      { w: 1.6 },
    );
    down(Wr, rl);
    down(rl, ti);
    arrow(
      'router_logits',
      'topk_prob',
      [
        [rl.x1 + PAD, cy(rl) + 1.4],
        [rl.x1 + 4.5, cy(rl) + 1.4],
        [rl.x1 + 4.5, cy(tp) - 1.2],
        [tp.x1 + PAD, cy(tp) - 1.2],
      ],
      { w: 1.4 },
    );
    down(Wgu, egu);
    down(egu, eh);
    arrow(
      'topk_idx',
      'moe_gu',
      [
        [ti.x0 - PAD, cy(ti)],
        [xMoeCorridor - 8, cy(ti)],
        [xMoeCorridor - 8, cy(egu) + 1.5],
        [egu.x1 + PAD, cy(egu) + 1.5],
      ],
      { w: 1.5 },
    );
    arrow('moe_h', 'moe_down', [
      [eh.x1 + PAD, cy(eh)],
      [xMoeCorridor, cy(eh)],
      [xMoeCorridor, edown.y0 - 8],
      [cx(edown), edown.y0 - 8],
      [cx(edown), edown.y0 - PAD],
    ]);
    across(Wdn, edown);
    across(edown, fout);
    arrow(
      'topk_prob',
      'ffn_out',
      [
        [tp.x1 + PAD, cy(tp)],
        [cx(fout) + 2.4, cy(tp)],
        [cx(fout) + 2.4, fout.y0 - PAD],
      ],
      { w: 1.6 },
    );
  }

  const rout = add({
    id: 'residual_out',
    label: '残差相加② X₁',
    shapeText: `[6, ${H}]`,
    comp: 'resid',
    kind: 'data',
    orient: 'col',
    group: 'ffn',
    x0: XS,
    y0: fout.y0,
    w: Tw,
    h: hH,
    d: DEPTH,
    div: [T, cells(H), 1],
    cut: [1, 0, 0],
  });
  arrow('ffn_out', 'residual_out', [[fout.x1 + PAD, cy(fout)], [rout.x0 - PAD, cy(rout)]]);
  arrow('residual_mid', 'residual_out', [[cx(rmid), rmid.y1 + PAD], [cx(rmid), rout.y0 - PAD]], { spine: true });

  const bounds = {
    x0: Math.min(...blocks.map((b) => b.x0)),
    x1: Math.max(...blocks.map((b) => b.x1)),
    y0: Math.min(...blocks.map((b) => b.y0)),
    y1: Math.max(...blocks.map((b) => b.y1)),
    z0: Math.min(...blocks.map((b) => b.z0)),
    z1: 0,
  };
  return { blocks, arrows, B, bounds, variant, spec };
}

function boxOf(list) {
  return {
    x0: Math.min(...list.map((b) => b.x0)),
    x1: Math.max(...list.map((b) => b.x1)),
    y0: Math.min(...list.map((b) => b.y0)),
    y1: Math.max(...list.map((b) => b.y1)),
    z0: Math.min(...list.map((b) => b.z0)),
    z1: Math.max(...list.map((b) => b.z1)),
  };
}

export function layoutQwenModel(rawVariant = '8b') {
  const variant = getQwenVariant(rawVariant);
  const spec = QWEN_MODELS[variant];
  const H = spec.hidden;
  const hH = dimLen(H);
  const layer = layoutQwenLayer(variant, { offsetX: 0, offsetY: 0 });
  const blocks = [...layer.blocks];
  const arrows = [...layer.arrows];
  const B = { ...layer.B };

  const add = (cfg) => {
    const b = mkBlock(cfg);
    blocks.push(b);
    B[b.id] = b;
    return b;
  };
  const cx = (b) => (b.x0 + b.x1) / 2;
  const cy = (b) => (b.y0 + b.y1) / 2;
  const arrow = (from, to, pts, extra = {}) =>
    arrows.push({ from, to, pts, head: true, w: extra.spine ? 2.8 : 2.1, comp: B[from]?.comp || 'embed', ...extra });

  // Column 0 (left of L00): Input tokens + Embedding table + X0
  const inX = layer.bounds.x0 - 66;
  const tok = add({
    id: 'token_ids',
    label: '输入 6 个词 ID',
    shapeText: `[6]`,
    dimHint: '6 个词编号，1 词 1 列',
    comp: 'embed',
    kind: 'data',
    orient: 'col',
    group: 'input',
    x0: inX,
    y0: 0,
    w: Tw,
    h: 7.2,
    d: DEPTH,
    div: [T, 1, 1],
    cut: [1, 0, 0],
  });
  const Wemb = add({
    id: 'W_embed',
    label: '词嵌入表 E (独立)',
    shapeText: `[151936, ${H}]`,
    elided: '词表维省略 151,936 行 ⋯',
    comp: 'embed',
    kind: 'weight',
    orient: 'wl',
    group: 'input',
    x0: inX - 34,
    y0: tok.y1 + 18,
    w: 22,
    h: hH * 1.25,
    d: DEPTH,
    div: [8, cells(H), 1],
    cut: [0, 0, 0],
  });
  const emb = add({
    id: 'embed_out',
    label: '词向量 X₀',
    shapeText: `[6, ${H}]`,
    dimHint: `6 词 × ${H} 维`,
    comp: 'embed',
    kind: 'data',
    orient: 'col',
    group: 'input',
    x0: inX,
    y0: Wemb.y0,
    w: Tw,
    h: hH,
    d: DEPTH,
    div: [T, cells(H), 1],
    cut: [1, 0, 0],
  });
  arrow('token_ids', 'embed_out', [[cx(tok), tok.y1 + PAD], [cx(tok), emb.y0 - PAD]]);
  arrow('W_embed', 'embed_out', [[Wemb.x1 + PAD, cy(emb)], [emb.x0 - PAD, cy(emb)]]);
  arrow(
    'embed_out',
    'residual_in',
    [
      [emb.x1 + PAD, cy(emb)],
      [emb.x1 + 18, cy(emb)],
      [emb.x1 + 18, -18],
      [cx(B.residual_in), -18],
      [cx(B.residual_in), B.residual_in.y0 - PAD],
    ],
    { comp: 'resid', spine: true },
  );

  // Column 2 (right of L00): Folded homogeneous Transformer layer containers L01..L(N-1)
  // Uses dedicated neutral `comp: 'layer'` + `kind: 'layer'` (NEVER SwiGLU green `dense` or 6×2 `data` matrix grid).
  const stackX = layer.bounds.x1 + 48;
  const stackCount = spec.numLayers - 1;
  const stackPlan = buildStackLayerPlan(spec.numLayers, STACK_SHOWN_SLABS);
  const shownSlabs = stackPlan.length;
  const stackGap = 9;
  const slabH = Math.max(9, (layer.bounds.y1 - 40) / shownSlabs - stackGap);
  const layerArchDesc = spec.ffnKind === 'moe' ? 'GQA 8:1 + 128选8 MoE' : 'GQA 4:1 + SwiGLU';
  const stackBlocks = [];
  for (let i = 0; i < shownSlabs; i++) {
    const slot = stackPlan[i];
    const sy = 12 + i * (slabH + stackGap);
    const isFirst = i === 0;
    const isLast = i === shownSlabs - 1;
    const isMidElide = i === Math.floor(shownSlabs / 2);
    const sb = add({
      id: slot.id,
      label: isFirst
        ? `L01–${formatLayerTag(spec.numLayers - 1)} 同构折叠层 (${stackCount} 层)`
        : isLast
          ? `末层 ${slot.rangeText} 容器`
          : `${slot.rangeText} 折叠层 (${slot.layerCount}层)`,
      shapeText: isLast
        ? `完整单层 (${layerArchDesc}) → 输出 X_${spec.numLayers}`
        : `每层完整含 ${layerArchDesc}`,
      dimHint: isFirst
        ? `每层独立权重 + 本层 KV Cache · 与 L00 完全同构`
        : isLast
          ? `与 L00 完全同构，出口交接末层 RMSNorm`
          : `折叠 ${slot.layerCount} 个完整 Transformer 层`,
      elided: isMidElide
        ? `⋯ 折叠 L02–${formatLayerTag(spec.numLayers - 2)} (${spec.numLayers - 3} 个同构完整层)`
        : null,
      comp: 'layer',
      kind: 'layer',
      orient: 'layer',
      group: 'stack',
      layerStart: slot.layerStart,
      layerEnd: slot.layerEnd,
      layerCount: slot.layerCount,
      x0: stackX,
      y0: sy,
      w: 30,
      h: slabH,
      d: DEPTH * 1.35,
      div: [1, 1, 1],
      cut: [0, 0, 0],
    });
    stackBlocks.push(sb);
    if (i > 0) {
      const prev = stackBlocks[i - 1];
      arrow(prev.id, sb.id, [[cx(prev), prev.y1 + PAD], [cx(sb), sb.y0 - PAD]], { comp: 'resid', spine: true });
    }
  }
  arrow(
    'residual_out',
    'layer_stack',
    [
      [B.residual_out.x1 + PAD, cy(B.residual_out)],
      [B.residual_out.x1 + 20, cy(B.residual_out)],
      [B.residual_out.x1 + 20, cy(stackBlocks[0])],
      [stackBlocks[0].x0 - PAD, cy(stackBlocks[0])],
    ],
    { comp: 'resid', spine: true },
  );

  // Column 3 (right of stack): Final RMSNorm (X_norm) + Independent LM Head -> Logits (last token) -> Next token
  const outX = stackX + 132;
  const fNorm = add({
    id: 'final_norm',
    label: '末层 RMSNorm X_norm',
    shapeText: `[6, ${H}]`,
    dimHint: '取第 6 词末列打分',
    comp: 'norm',
    kind: 'data',
    orient: 'col',
    group: 'output',
    x0: outX,
    y0: 14,
    w: Tw,
    h: hH,
    d: DEPTH,
    div: [T, cells(H), 1],
    cut: [1, 0, 0],
  });
  const gFinal = add({
    id: 'gamma_final',
    label: 'γ_f 末层缩放',
    shapeText: `[${H}]`,
    comp: 'norm',
    kind: 'weight',
    orient: 'rod',
    group: 'output',
    x0: outX - P_GAP - 1.8,
    y0: fNorm.y0,
    w: 1.8,
    h: hH,
    d: 1.8,
    div: [1, cells(H), 1],
    cut: [0, 0, 0],
  });
  const Whead = add({
    id: 'W_lm_head',
    label: '独立 LM Head (非绑定)',
    shapeText: `[${H}, 151936]`,
    elided: '词表维省略 151,936 列 ⋯',
    comp: 'embed',
    kind: 'weight',
    orient: 'wl',
    group: 'output',
    x0: outX - 36,
    y0: fNorm.y1 + 22,
    w: 22,
    h: hH * 1.25,
    d: DEPTH,
    div: [8, cells(H), 1],
    cut: [0, 0, 0],
  });
  const logits = add({
    id: 'logits',
    label: '全词表 Logits (末词)',
    shapeText: `[1, 151936]`,
    elided: '全词表 151,936 词 ⋯',
    comp: 'embed',
    kind: 'data',
    orient: 'col',
    group: 'output',
    x0: outX,
    y0: Whead.y0,
    w: 12,
    h: hH * 1.25,
    d: DEPTH,
    div: [1, cells(H), 1],
    cut: [0, 0, 0],
  });
  const probs = add({
    id: 'probs_next',
    label: 'Softmax → 下一词',
    shapeText: `Argmax(p[151936])`,
    comp: 'embed',
    kind: 'data',
    orient: 'col',
    group: 'output',
    x0: outX,
    y0: logits.y1 + 18,
    w: 12,
    h: 11,
    d: DEPTH,
    div: [1, 2, 1],
    cut: [0, 1, 0],
  });
  const lastStack = stackBlocks[stackBlocks.length - 1];
  const lastTokX = fNorm.x1 - ROW * 0.5; // 6th token ('存', pos=5)
  arrow(
    lastStack.id,
    'final_norm',
    [
      [lastStack.x1 + PAD, cy(lastStack)],
      [lastStack.x1 + 16, cy(lastStack)],
      [lastStack.x1 + 16, fNorm.y0 - 10],
      [cx(fNorm), fNorm.y0 - 10],
      [cx(fNorm), fNorm.y0 - PAD],
    ],
    { comp: 'resid', spine: true },
  );
  arrow('gamma_final', 'final_norm', [[gFinal.x1 + PAD, cy(fNorm)], [fNorm.x0 - PAD, cy(fNorm)]], {
    comp: 'norm',
    w: 1.5,
  });
  arrow(
    'final_norm',
    'logits',
    [
      [lastTokX, fNorm.y1 + PAD],
      [lastTokX, fNorm.y1 + 10],
      [cx(logits), fNorm.y1 + 10],
      [cx(logits), logits.y0 - PAD],
    ],
    { comp: 'embed' },
  );
  arrow('W_lm_head', 'logits', [[Whead.x1 + PAD, cy(logits)], [logits.x0 - PAD, cy(logits)]], { comp: 'embed' });
  arrow('logits', 'probs_next', [[cx(logits), logits.y1 + PAD], [cx(probs), probs.y0 - PAD]], { comp: 'embed' });

  const worldBlocks = blocks.map(toWorld);
  const worldArrows = arrows.map((a) => ({ ...a, pts: a.pts.map(ptWorld) }));
  const worldB = Object.fromEntries(worldBlocks.map((b) => [b.id, b]));
  const worldBounds = boxOf(worldBlocks);
  const groupBoxes = {
    whole: worldBounds,
    input: boxOf(worldBlocks.filter((b) => b.group === 'input')),
    attn: boxOf(worldBlocks.filter((b) => b.group === 'attn')),
    ffn: boxOf(worldBlocks.filter((b) => b.group === 'ffn')),
    stack: boxOf(worldBlocks.filter((b) => b.group === 'stack')),
    output: boxOf(worldBlocks.filter((b) => b.group === 'output')),
  };
  return { blocks: worldBlocks, arrows: worldArrows, B: worldB, bounds: worldBounds, groupBoxes, stackIds: stackBlocks.map((b) => b.id), stackPlan, variant, spec };
}
