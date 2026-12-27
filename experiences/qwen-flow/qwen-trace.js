// Deterministic GLM-class visual computation trace for all 16 steps of Qwen3-8B (Dense) & Qwen3-30B-A3B (MoE).
// 100% backed by qwen-demo-data.js (zero wordShift hacks, zero fake 0-tails, strict pick->pull->mul->sum->place->sweep->done).
import {
  ROPE_PAIR0_K,
  ROPE_PAIR0_OMEGA,
  computeQwenMoeHandCalc,
  getQwenDemoData,
} from './qwen-demo-data.js';
import {
  STACK_SHOWN_SLABS,
  buildStackLayerPlan,
  formatLayerTag,
  stackSlabIndexForLayer,
} from './qwen-layout.js';
import { QWEN_MODELS, QWEN_TOKENS } from './qwen-spec.js';

export { computeQwenMoeHandCalc };
export const MOE_HAND_CALC = computeQwenMoeHandCalc();

const _d8 = getQwenDemoData('8b');
export const RAW_6X6 = _d8.scoresMasked[0].map((row, i) =>
  row.map((v, j) => (j <= i ? Math.round(v * 100) / 100 : null)),
);
export const PROBS_6X6 = _d8.probsAttn[0].map((sm) => Array.from(sm.probs));

export const SUM_REVEAL_U = 0.72;
export const MOE_SWEEP_PICKS = [1, 3, 5, 7];

export const sgn = (v, d = 3) => (v >= 0 ? `+${v.toFixed(d)}` : `−${Math.abs(v).toFixed(d)}`);
const wLbl = (j) => `第 ${j + 1} 词「${QWEN_TOKENS[j].text}」`;
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const sweepIdx = (u, n = 6) => Math.min(n - 1, Math.floor(clamp01(u) * n));
const calcStarted = (ph) => ph !== 'pick' && ph !== 'pull';

/** Readable word sweep: skips word 5 when word 5 already landed in `place` so it never vanishes or repeats. */
export function sampledSweepWord(u, skipLastWord = true) {
  const count = skipLastWord ? 5 : 6;
  return Math.min(count - 1, Math.floor(clamp01(u) * count));
}

/**
 * Readable multi-head sweep: steps through at most 5–6 representative (word, head) snapshots
 * across the sweep beat (>= 0.48s dwell per snapshot, <= 2.1 Hz) instead of 39–67 Hz per-frame head thrashing.
 */
export function sampledSweepWordAndHead(u, totalHeads, skipLastWord = true) {
  const steps = skipLastWord ? 5 : 6;
  const idx = Math.min(steps - 1, Math.floor(clamp01(u) * steps));
  const head =
    totalHeads <= 1
      ? 0
      : Math.min(totalHeads - 1, Math.round((idx / Math.max(1, steps - 1)) * (totalHeads - 1)));
  return [idx, head];
}

const ansReady = (ph, pu) =>
  ph === 'place' || ph === 'sweep' || ph === 'done' || (ph === 'sum' && pu >= SUM_REVEAL_U);

function split2(f, aPh, bPh, cut = 0.5) {
  return f < cut ? [aPh, clamp01(f / cut)] : [bPh, clamp01((f - cut) / (1 - cut))];
}

function split3(f, aPh, bPh, cPh, c1 = 0.34, c2 = 0.68) {
  if (f < c1) return [aPh, clamp01(f / c1)];
  if (f < c2) return [bPh, clamp01((f - c1) / (c2 - c1))];
  return [cPh, clamp01((f - c2) / (1 - c2))];
}

function dotRows(wVec, xVec, prods) {
  return [0, 1, 2, 3].map((i) => [sgn(wVec[i], 3), sgn(xVec[i], 3), sgn(prods[i], 4)]);
}

function buildRmsNormVisual(segN, beatIdx, f, spec, demo) {
  const isFfn = segN === 11;
  const H = spec.hidden;
  const srcId = isFfn ? 'residual_mid' : 'residual_in';
  const gId = isFfn ? 'gamma_ffn' : 'gamma_attn';
  const dstId = isFfn ? 'x_ffn' : 'x_attn';
  const srcName = isFfn ? 'res₁' : 'X₀';
  const dstName = isFfn ? 'X_ffn' : 'X_n';
  const gName = isFfn ? 'γ₂' : 'γ₁';
  const srcArr = isFfn ? demo.res1 : demo.X0;
  const lnArr = isFfn ? demo.ln2 : demo.ln1;
  const gVec = isFfn ? demo.gamma2 : demo.gamma1;

  let ph = 'pick';
  let pu = f;
  let j = 5;
  let sqMode = false;
  let frontEntry = { id: dstId, mode: 'empty', axis: 0 };

  if (beatIdx === 0) {
    ph = 'pick';
    sqMode = true;
  } else if (beatIdx === 1) {
    [ph, pu] = split2(f, 'pull', 'mul', 0.45);
    sqMode = true;
  } else if (beatIdx === 2) {
    ph = 'sum';
    sqMode = true;
  } else if (beatIdx === 3) {
    [ph, pu] = split3(f, 'pull', 'mul', 'sum', 0.28, 0.64);
  } else if (beatIdx === 4) {
    ph = 'place';
    frontEntry = { id: dstId, mode: 'single', col: 5, frac: f, axis: 0 };
  } else {
    [ph, pu] = split2(f, 'sweep', 'done', 0.82);
    j = ph === 'sweep' ? sampledSweepWord(pu, true) : 5;
    frontEntry =
      ph === 'sweep'
        ? { id: dstId, mode: 'sweep', col: j, keepCol: 5, frac: pu, axis: 0 }
        : { id: dstId, mode: 'full', axis: 0 };
  }

  const xVec = srcArr[j];
  const ln = lnArr[j];
  const ready = ansReady(ph, pu);
  const rmsTxt = ln.rms.toFixed(3);
  const y0Txt = sgn(ln.out[0], 3);

  return {
    focusWord: j,
    phase: ph,
    phaseU: pu,
    title: `${isFfn ? '11 · 前馈前' : '03 · 注意力前'} RMSNorm · ${wLbl(j)}`,
    wholeHtml: `<i>整块</i>${srcName} <b>[6, ${H}]</b> ÷ rms ⊙ ${gName} <b>[${H}]</b> → ${dstName} <b>[6, ${H}]</b>`,
    oneHtml: sqMode
      ? `<i>先求 rms</i>${wLbl(j)} <b>[${H}]</b> 逐维平方求均值 + 10⁻⁶ 再开方（主干原值保留）`
      : `<i>${ph === 'sweep' ? '6词独立归一' : '除以 rms 乘 γ'}</i>本词 rms = <b>${rmsTxt}</b>，每通道 ÷ ${rmsTxt} × ${gName}`,
    pill: sqMode
      ? { pre: 'rms(', swX: 'resid', mid: ') = √(mean(x²)+ε) = ', val: ready ? rmsTxt : '?' }
      : { pre: '', swX: 'resid', mid: ` ÷ ${rmsTxt} × `, swW: 'norm', post: ' = ', xFirst: true, val: ready ? y0Txt : '?' },
    stems: {
      w: sqMode ? null : { id: gId, rowFrac: 0.25, valText: gVec[0].toFixed(3), comp: 'norm' },
      x: { id: srcId, col: j, valText: sgn(xVec[0], 3), comp: 'resid' },
      o: sqMode && ph !== 'pick' ? null : { id: dstId, col: j, dropText: y0Txt, comp: 'norm' },
    },
    dims: [[dstId, 'words', '6 个词'], [dstId, 'cols', `每词 ${H} 维`]],
    front: [frontEntry],
    weightFocus: sqMode ? [] : [{ id: gId, rowFrac: [0.15, 0.35] }],
    tray: {
      kind: 'pairs',
      compW: sqMode ? 'resid' : 'norm',
      compX: 'resid',
      op: sqMode ? '²' : '×',
      singleSq: sqMode,
      rows: sqMode
        ? [0, 1, 2, 3].map((c) => [`${sgn(xVec[c], 3)}²`, '', ln.squares[c].toFixed(4)])
        : [0, 1, 2, 3].map((c) => [`${sgn(xVec[c], 3)}÷${rmsTxt}`, `${gName}=${gVec[c].toFixed(3)}`, sgn(ln.out[c], 3)]),
      ellipsis: sqMode
        ? calcStarted(ph)
          ? `⋮ 其余 ${H - 4} 维平方均值 = ${ln.restSqMean.toFixed(4)} → 总 mean(x²) = ${ln.meanSq.toFixed(4)}`
          : `⋮ 其余 ${H - 4} 维同步送入，等待全部落稳后求平方均值…`
        : calcStarted(ph)
          ? `⋮ 其余 ${H - 4} 维共用本词 rms = ${rmsTxt} 乘各自 ${gName}`
          : `⋮ 正在拉取本词已算出的 rms = ${rmsTxt} 与缩放向量 ${gName}…`,
      sumLabel: sqMode ? '均方根 rms' : `${dstName}[${j}, 0]`,
      sumVal: ready ? (sqMode ? rmsTxt : y0Txt) : '?',
      sumHtml: sqMode
        ? `√(${ln.meanSq.toFixed(4)} + 10⁻⁶) = <b>${ready ? rmsTxt : '?'}</b> · 右侧主干 ${srcName} 无损旁路`
        : `本词 <b>rms = ${rmsTxt}</b> → ${dstName}[${j}, 0] = <b>${ready ? y0Txt : '?'}</b>（主干保留原值）`,
    },
  };
}

export function getStepVisual(segN, beatIdx, beatFrac, spec) {
  const H = spec.hidden;
  const I = spec.intermediate;
  const isMoe = spec.ffnKind === 'moe';
  const compFfn = isMoe ? 'expert' : 'dense';
  const r = spec.gqaRatio;
  const nKV = spec.numKvHeads;
  const f = clamp01(beatFrac);
  const demo = getQwenDemoData(spec.variant);

  switch (segN) {
    case 1: {
      let j = 0;
      let ph = 'pick';
      let pu = f;
      let upto = -1;
      let frontEntry = { id: 'token_ids', mode: 'empty', axis: 0 };
      if (beatIdx === 0) {
        ph = 'pick';
        j = 0;
        upto = -1;
      } else if (beatIdx === 1) {
        [ph, pu] = split2(f, 'pull', 'place', 0.42);
        j = 0;
        upto = ph === 'place' ? 0 : -1;
        frontEntry = ph === 'place' ? { id: 'token_ids', mode: 'single', col: 0, frac: pu, axis: 0 } : { id: 'token_ids', mode: 'empty', axis: 0 };
      } else if (beatIdx === 2) {
        ph = 'place';
        const sub2 = clamp01(f) * 2;
        j = sub2 < 1 ? 1 : 2;
        pu = clamp01(sub2 - (j - 1));
        upto = pu >= 0.65 ? j : j - 1;
        frontEntry = { id: 'token_ids', mode: 'prefix', col: j, frac: pu, axis: 0 };
      } else if (beatIdx === 3) {
        ph = 'sweep';
        const sub3 = clamp01(f) * 3;
        const step3 = Math.min(2, Math.floor(sub3));
        j = 3 + step3;
        pu = clamp01(sub3 - step3);
        upto = pu >= 0.65 ? j : j - 1;
        frontEntry = { id: 'token_ids', mode: 'sweep', col: j, frac: (3 + sub3) / 6, axis: 0 };
      } else {
        ph = 'done';
        j = 5;
        upto = 5;
        frontEntry = { id: 'token_ids', mode: 'full', axis: 0 };
      }
      const tk = QWEN_TOKENS[j];
      const ready = ansReady(ph, pu);
      return {
        focusWord: j,
        phase: ph,
        phaseU: pu,
        title: `01 · 输入分词 · ${wLbl(j)} → ${ready ? `#${tk.id}` : '?'}`,
        wholeHtml: `<i>整块</i>原句 6 词 → <b>token_ids [6]</b>（1 词 1 列；分词器 151,669 项，词表矩阵对齐至 151,936）`,
        oneHtml: `<i>当前</i>「${tk.text}」按 Qwen3 词表查出整数编号 <b>${ready ? `#${tk.id}` : '待查…'}</b> → 第 ${j + 1} 列`,
        pill: { pre: 'BPE(', swX: 'embed', mid: `「${tk.text}」) → `, val: ready ? `#${tk.id}` : '?' },
        stems: {
          w: null,
          x: { tokChip: j, valText: tk.text, comp: 'embed' },
          o: { id: 'token_ids', col: j, dropText: `#${tk.id}`, comp: 'embed' },
        },
        dims: [['token_ids', 'words', '6 个词编号']],
        front: [frontEntry],
        weightFocus: [],
        tray: {
          kind: 'tok_chips',
          upto,
          active: j,
          sumHtml: `已落位 <b>${Math.max(0, upto + 1)}/6</b> 列编号 → 准备按行号索引词嵌入表 <b>E [151936, ${H}]</b>`,
        },
      };
    }

    case 2: {
      let ph = 'pick';
      let pu = f;
      let j = 5;
      let isHandoff = false;
      let frontEmb = { id: 'embed_out', mode: 'empty', axis: 0 };
      let frontRes = { id: 'residual_in', mode: 'empty', axis: 0 };
      if (beatIdx === 0) {
        ph = 'pick';
      } else if (beatIdx === 1) {
        [ph, pu] = split2(f, 'pull', 'mul', 0.5);
      } else if (beatIdx === 2) {
        [ph, pu] = split2(f, 'sum', 'place', 0.35);
        if (ph === 'place') frontEmb = { id: 'embed_out', mode: 'single', col: 5, frac: pu, axis: 0 };
      } else if (beatIdx === 3) {
        ph = 'sweep';
        j = sampledSweepWord(f, true);
        frontEmb = { id: 'embed_out', mode: 'sweep', col: j, keepCol: 5, frac: f, axis: 0 };
      } else if (beatIdx === 4) {
        isHandoff = true;
        [ph, pu] = split2(f, 'pull', 'place', 0.35);
        j = ph === 'place' ? sampledSweepWord(pu, false) : 0;
        frontEmb = { id: 'embed_out', mode: 'full', axis: 0 };
        frontRes =
          ph === 'place'
            ? { id: 'residual_in', mode: 'sweep', col: j, frac: pu, axis: 0 }
            : { id: 'residual_in', mode: 'empty', axis: 0 };
      } else {
        isHandoff = true;
        ph = 'done';
        frontEmb = { id: 'embed_out', mode: 'full', axis: 0 };
        frontRes = { id: 'residual_in', mode: 'full', axis: 0 };
      }
      const tk = QWEN_TOKENS[j];
      const vec = demo.X0[j];
      const rowFrac = clamp01(tk.id / 151936);
      const ready = ansReady(ph, pu);
      return {
        focusWord: j,
        phase: ph,
        phaseU: pu,
        title: isHandoff ? `02 · 交接单路残差入口 · X₀ → residual_in` : `02 · 词表查表 · ${wLbl(j)} #${tk.id}`,
        wholeHtml: `<i>整块</i>ids <b>[6]</b> 查表 E <b>[151936, ${H}]</b> → X₀ <b>[6, ${H}]</b> → L00 主干`,
        oneHtml: isHandoff
          ? `<i>主干交接</i>6 列词向量沿顶部主干送入第 0 层单路残差起点 residual_in`
          : `<i>${ph === 'sweep' ? '6词直取' : '按行号查表'}</i>直取 E 第 <b>${tk.id}</b> 行 → X₀ 第 ${j + 1} 列（0 次乘法）`,
        pill: isHandoff
          ? { pre: 'copy(', swX: 'embed', mid: ' X₀) → ', val: ready ? `residual_in ${sgn(vec[0], 3)}` : '?' }
          : { pre: 'E[', swW: 'embed', mid: ', ', swX: 'embed', post: ` #${tk.id}] = `, val: ready ? sgn(vec[0], 3) : '?' },
        stems: isHandoff
          ? {
              w: null,
              x: { id: 'embed_out', col: j, valText: sgn(vec[0], 3), comp: 'embed' },
              o: { id: 'residual_in', col: j, dropText: sgn(vec[0], 3), comp: 'resid' },
            }
          : {
              w: { id: 'W_embed', rowFrac, valText: sgn(vec[0], 3), comp: 'embed' },
              x: { id: 'token_ids', col: j, valText: `#${tk.id}`, comp: 'embed' },
              o: { id: 'embed_out', col: j, dropText: sgn(vec[0], 3), comp: 'embed' },
            },
        dims: [['embed_out', 'words', '6 个词'], ['embed_out', 'cols', `每词 ${H} 维`]],
        front: [frontEmb, frontRes],
        weightFocus: isHandoff ? [] : [{ id: 'W_embed', rowFrac: [Math.max(0, rowFrac - 0.04), Math.min(1, rowFrac + 0.04)] }],
        tray: {
          kind: 'pairs',
          compW: 'embed',
          compX: 'embed',
          op: '→',
          rows: [0, 1, 2, 3].map((c) => [`E[#${tk.id}, ${c}]`, `X₀[${j}, ${c}]`, sgn(vec[c], 3)]),
          ellipsis: `⋮ 其余 ${H - 4} 维同为整行直取（独立词表，tie_word_embeddings=false）`,
          sumLabel: `X₀[${j}, 0]`,
          sumVal: ready ? sgn(vec[0], 3) : '?',
          sumHtml: isHandoff
            ? ph === 'done'
              ? `6 列 <b>[6, ${H}]</b> 落稳于右侧单路残差主干 residual_in`
              : `正在将第 1–${j + 1}/6 列词向量交接至单路残差起点 residual_in`
            : `按行号 <b>#${tk.id}</b> 抽出完整 [${H}] 词向量 → 第 ${j + 1} 列`,
        },
      };
    }

    case 3:
    case 11:
      return buildRmsNormVisual(segN, beatIdx, f, spec, demo);

    case 4: {
      // 8 beats: B0-B2 Q (32 heads), B3-B4 K (nKV heads), B5-B6 V (nKV heads), B7 done
      let branch = 'Q';
      let ph = 'pick';
      let pu = f;
      let j = 5;
      let headIdx = 0;
      let fQ = { id: 'Q', mode: 'empty', axis: 0 };
      let fK = { id: 'K', mode: 'empty', axis: 0 };
      let fV = { id: 'V', mode: 'empty', axis: 0 };

      if (beatIdx === 0) {
        [ph, pu] = split2(f, 'pick', 'pull', 0.45);
      } else if (beatIdx === 1) {
        [ph, pu] = split2(f, 'mul', 'sum', 0.55);
      } else if (beatIdx === 2) {
        [ph, pu] = split2(f, 'place', 'sweep', 0.35);
        if (ph === 'sweep') {
          [j, headIdx] = sampledSweepWordAndHead(pu, 32, true);
        }
        fQ =
          ph === 'place'
            ? { id: 'Q', mode: 'single', col: 5, head: 0, frac: pu, axis: 0 }
            : { id: 'Q', mode: 'sweep', col: j, head: headIdx, keepCol: 5, keepHead: 0, frac: pu, axis: 0 };
      } else if (beatIdx === 3) {
        branch = 'K';
        [ph, pu] = split3(f, 'pull', 'mul', 'sum', 0.3, 0.65);
        fQ = { id: 'Q', mode: 'full', axis: 0 };
      } else if (beatIdx === 4) {
        branch = 'K';
        [ph, pu] = split2(f, 'place', 'sweep', 0.35);
        if (ph === 'sweep') {
          [j, headIdx] = sampledSweepWordAndHead(pu, nKV, true);
        }
        fQ = { id: 'Q', mode: 'full', axis: 0 };
        fK =
          ph === 'place'
            ? { id: 'K', mode: 'single', col: 5, head: 0, frac: pu, axis: 0 }
            : { id: 'K', mode: 'sweep', col: j, head: headIdx, keepCol: 5, keepHead: 0, frac: pu, axis: 0 };
      } else if (beatIdx === 5) {
        branch = 'V';
        [ph, pu] = split3(f, 'pull', 'mul', 'sum', 0.3, 0.65);
        fQ = { id: 'Q', mode: 'full', axis: 0 };
        fK = { id: 'K', mode: 'full', axis: 0 };
      } else if (beatIdx === 6) {
        branch = 'V';
        [ph, pu] = split2(f, 'place', 'sweep', 0.35);
        if (ph === 'sweep') {
          [j, headIdx] = sampledSweepWordAndHead(pu, nKV, true);
        }
        fQ = { id: 'Q', mode: 'full', axis: 0 };
        fK = { id: 'K', mode: 'full', axis: 0 };
        fV =
          ph === 'place'
            ? { id: 'V', mode: 'single', col: 5, head: 0, frac: pu, axis: 0 }
            : { id: 'V', mode: 'sweep', col: j, head: headIdx, keepCol: 5, keepHead: 0, frac: pu, axis: 0 };
      } else {
        branch = 'V';
        ph = 'done';
        fQ = { id: 'Q', mode: 'full', axis: 0 };
        fK = { id: 'K', mode: 'full', axis: 0 };
        fV = { id: 'V', mode: 'full', axis: 0 };
      }

      const wId = branch === 'Q' ? 'W_q' : branch === 'K' ? 'W_k' : 'W_v';
      const wMat = branch === 'Q' ? demo.Wq : branch === 'K' ? demo.Wk : demo.Wv;
      const outArr = branch === 'Q' ? demo.Q : branch === 'K' ? demo.K : demo.V;
      const totH = branch === 'Q' ? 32 : nKV;
      const xVec = demo.Xn[j];
      const wRow = wMat[headIdx][0];
      const bd = outArr[j][headIdx].d0;
      const ready = ansReady(ph, pu);
      const ansTxt = sgn(bd.total, 3);

      return {
        focusWord: j,
        focusHead: headIdx,
        phase: ph,
        phaseU: pu,
        camKey: beatIdx === 7 ? 'all' : branch,
        camFocusIds:
          beatIdx === 7
            ? ['x_attn', 'W_q', 'Q', 'W_k', 'K', 'W_v', 'V']
            : ['x_attn', wId, branch],
        title: `04 · GQA 投影 (${branch}) · ${wLbl(j)} · ${branch}头 ${headIdx}/${totH}`,
        wholeHtml: `<i>整块</i>X_n <b>[6, ${H}]</b> → Q <b>[6, 32, 128]</b> · K,V <b>[6, ${nKV}, 128]</b>（${r}Q:1KV）`,
        oneHtml: `<i>${branch} 投影</i>X_n[${j}] · ${wId}[头 ${headIdx}] 逐维乘加（前 4 项 + 其余 ${H - 4} 维和）`,
        pill: { pre: 'dot(', swW: 'attn', mid: ` ${wId}, `, swX: 'norm', post: ' X_n) = ', val: ready ? ansTxt : '?' },
        stems: {
          w: { id: wId, head: headIdx, valText: sgn(wRow[0], 3), comp: 'attn' },
          x: { id: 'x_attn', col: j, valText: sgn(xVec[0], 3), comp: 'norm' },
          o: { id: branch, col: j, head: headIdx, dropText: ansTxt, comp: 'attn' },
        },
        dims: [['Q', 'words', '6 个词'], ['Q', 'depth', '32 头 × 128'], [branch === 'V' ? 'V' : 'K', 'depth', `${nKV} KV头 (${r}:1)`]],
        front: [fQ, fK, fV],
        weightFocus: [{ id: wId, head: headIdx }],
        tray: {
          kind: 'pairs',
          compW: 'attn',
          compX: 'norm',
          op: '×',
          rows: dotRows(wRow, xVec, bd.prods),
          ellipsis: calcStarted(ph)
            ? `⋮ 其余 ${H - 4} 对乘加和 = ${sgn(bd.rest, 4)}`
            : `⋮ 其余 ${H - 4} 维权重与激活同步滑入待算…`,
          sumLabel: `${branch}[${j}, h=${headIdx}, d=0]`,
          sumVal: ready ? ansTxt : '?',
          sumHtml: `前4项(${sgn(bd.head4, 3)}) + 余项(${sgn(bd.rest, 3)}) = <b>${ready ? ansTxt : '?'}</b> · ${branch === 'Q' ? '32 查询头' : `仅 ${nKV} KV头省 ${r}× 显存`}`,
        },
      };
    }

    case 5: {
      // 6 beats: B0 Q rms pick->pull (sqMode, no spoiler), B1 Q rms sum -> scale mul/sum, B2 Q_norm place->sweep,
      // B3 K rms sum -> scale mul/sum (V bypass), B4 K_norm place->sweep, B5 done
      let isK = false;
      let sqMode = false;
      let ph = 'pick';
      let pu = f;
      let j = 5;
      let headIdx = 0;
      let fQn = { id: 'Q_norm', mode: 'empty', axis: 0 };
      let fKn = { id: 'K_norm', mode: 'empty', axis: 0 };
      if (beatIdx === 0) {
        sqMode = true;
        [ph, pu] = split2(f, 'pick', 'pull', 0.45);
      } else if (beatIdx === 1) {
        if (f < 0.44) {
          sqMode = true;
          ph = 'sum';
          pu = clamp01(f / 0.44);
        } else {
          [ph, pu] = split3((f - 0.44) / 0.56, 'pull', 'mul', 'sum', 0.28, 0.64);
        }
      } else if (beatIdx === 2) {
        [ph, pu] = split2(f, 'place', 'sweep', 0.35);
        if (ph === 'sweep') {
          [j, headIdx] = sampledSweepWordAndHead(pu, 32, true);
        }
        fQn =
          ph === 'place'
            ? { id: 'Q_norm', mode: 'single', col: 5, head: 0, frac: pu, axis: 0 }
            : { id: 'Q_norm', mode: 'sweep', col: j, head: headIdx, keepCol: 5, keepHead: 0, frac: pu, axis: 0 };
      } else if (beatIdx === 3) {
        isK = true;
        fQn = { id: 'Q_norm', mode: 'full', axis: 0 };
        if (f < 0.36) {
          sqMode = true;
          [ph, pu] = split2(f / 0.36, 'pull', 'sum', 0.42);
        } else {
          [ph, pu] = split3((f - 0.36) / 0.64, 'pull', 'mul', 'sum', 0.28, 0.64);
        }
      } else if (beatIdx === 4) {
        isK = true;
        [ph, pu] = split2(f, 'place', 'sweep', 0.35);
        if (ph === 'sweep') {
          [j, headIdx] = sampledSweepWordAndHead(pu, nKV, true);
        }
        fQn = { id: 'Q_norm', mode: 'full', axis: 0 };
        fKn =
          ph === 'place'
            ? { id: 'K_norm', mode: 'single', col: 5, head: 0, frac: pu, axis: 0 }
            : { id: 'K_norm', mode: 'sweep', col: j, head: headIdx, keepCol: 5, keepHead: 0, frac: pu, axis: 0 };
      } else {
        isK = true;
        ph = 'done';
        fQn = { id: 'Q_norm', mode: 'full', axis: 0 };
        fKn = { id: 'K_norm', mode: 'full', axis: 0 };
      }
      const rawVec = isK ? demo.K[j][headIdx].vec : demo.Q[j][headIdx].vec;
      const nObj = isK ? demo.Knorm[j][headIdx] : demo.Qnorm[j][headIdx];
      const gVec = isK ? demo.kNormGamma : demo.qNormGamma;
      const rmsTxt = nObj.rms.toFixed(3);
      const outTxt = sgn(nObj.out[0], 3);
      const ready = ansReady(ph, pu);
      const gId = isK ? 'k_norm' : 'q_norm';
      return {
        focusWord: j,
        focusHead: headIdx,
        phase: ph,
        phaseU: pu,
        camKey: beatIdx === 5 ? 'all' : isK ? 'K' : 'Q',
        camFocusIds:
          beatIdx === 5
            ? ['Q', 'K', 'V', 'q_norm', 'k_norm', 'Q_norm', 'K_norm']
            : isK
              ? ['K', 'k_norm', 'K_norm', 'V']
              : ['Q', 'q_norm', 'Q_norm'],
        title: `05 · 逐头 QK-Norm · ${wLbl(j)} · ${isK ? `K 头 ${headIdx}/${nKV}` : `Q 头 ${headIdx}/32`}`,
        wholeHtml: `<i>整块</i>Q/K 每头 <b>[128]</b> 独立 ÷ rms ⊙ γ_q/γ_k <b>[128]</b>（V 原值直通）`,
        oneHtml: sqMode
          ? `<i>先求本头 rms</i>对 ${isK ? 'K' : 'Q'} 头 ${headIdx} 的 128 维逐维平方求均值 + 10⁻⁶ 再开方（V 原值直通）`
          : `<i>${isK ? 'K 头归一' : 'Q 头归一'}</i>本头 128 维 rms = <b>${rmsTxt}</b>，共享增益 ${gId}，抑止深层注意力漂移`,
        pill: sqMode
          ? { pre: `rms(${isK ? 'K' : 'Q'}_h`, swX: 'attn', mid: ') = √(mean(x²)+ε) = ', val: ready ? rmsTxt : '?' }
          : { pre: '', swX: 'attn', mid: ` ÷ ${rmsTxt} × `, swW: 'norm', post: isK ? ' γ_k = ' : ' γ_q = ', xFirst: true, val: ready ? outTxt : '?' },
        stems: {
          w: sqMode ? null : { id: gId, rowFrac: 0.5, colFrac: 0.25, valText: gVec[0].toFixed(3), comp: 'norm' },
          x: { id: isK ? 'K' : 'Q', col: j, head: headIdx, valText: sgn(rawVec[0], 3), comp: 'attn' },
          o: sqMode && ph !== 'pick' ? null : { id: isK ? 'K_norm' : 'Q_norm', col: j, head: headIdx, dropText: outTxt, comp: 'norm' },
        },
        dims: [['Q_norm', 'words', '6 个词'], ['Q_norm', 'depth', '32 头各 128 维']],
        bypassV: true,
        front: [fQn, fKn],
        weightFocus: sqMode ? [] : [{ id: gId, colFrac: [0.15, 0.35] }],
        tray: {
          kind: 'pairs',
          compW: sqMode ? 'attn' : 'norm',
          compX: 'attn',
          op: sqMode ? '²' : '×',
          singleSq: sqMode,
          rows: sqMode
            ? [0, 1, 2, 3].map((d) => [`${sgn(rawVec[d], 3)}²`, '', nObj.squares[d].toFixed(4)])
            : [0, 1, 2, 3].map((d) => [`${sgn(rawVec[d], 3)}÷${rmsTxt}`, `${isK ? 'γ_k' : 'γ_q'}=${gVec[d].toFixed(3)}`, sgn(nObj.out[d], 3)]),
          ellipsis: sqMode
            ? calcStarted(ph)
              ? `⋮ 其余 124 维平方均值 = ${nObj.restSqMean.toFixed(4)} → 总 mean(x²) = ${nObj.meanSq.toFixed(4)}`
              : `⋮ 其余 124 维同步送入，等待落稳后求本头平方均值…`
            : calcStarted(ph)
              ? `⋮ 其余 124 维共用本头 rms = ${rmsTxt}（同层跨头共享 1 套 [128] 增益）`
              : `⋮ 正在拉取本头 rms = ${rmsTxt} 与共享增益 ${gId}…`,
          sumLabel: sqMode ? `本头 rms` : `${isK ? 'K̂' : 'Q̂'}[${j}, h=${headIdx}, d=0]`,
          sumVal: ready ? (sqMode ? rmsTxt : outTxt) : '?',
          sumHtml: sqMode
            ? `√(${nObj.meanSq.toFixed(4)} + 10⁻⁶) = <b>${ready ? rmsTxt : '?'}</b> · 下方 <b>V 跳过 QK-Norm 原值直通</b>`
            : `本头归一输出 = <b>${ready ? outTxt : '?'}</b> · 下方 <b>V 跳过 QK-Norm 原值直通</b>`,
        },
      };
    }

    case 6: {
      // 6 beats: B0 pos=0 zero-rotation pick, B1 Q_norm pos=5 rotate, B2 Q_rope place+sweep, B3 K_norm pos=5 rotate, B4 K_rope place+sweep, B5 done
      let isK = false;
      let j = 5;
      let headIdx = 0;
      let ph = 'pick';
      let pu = f;
      let fQr = { id: 'Q_rope', mode: 'empty', axis: 0 };
      let fKr = { id: 'K_rope', mode: 'empty', axis: 0 };
      if (beatIdx === 0) {
        j = 0; // Explicitly demonstrate pos=0 zero rotation!
        ph = 'pick';
      } else if (beatIdx === 1) {
        j = 5;
        [ph, pu] = split3(f, 'pull', 'mul', 'sum', 0.3, 0.65);
      } else if (beatIdx === 2) {
        [ph, pu] = split2(f, 'place', 'sweep', 0.32);
        if (ph === 'sweep') {
          [j, headIdx] = sampledSweepWordAndHead(pu, 32, true);
        }
        fQr =
          ph === 'place'
            ? { id: 'Q_rope', mode: 'single', col: 5, head: 0, frac: pu, axis: 0 }
            : { id: 'Q_rope', mode: 'sweep', col: j, head: headIdx, keepCol: 5, keepHead: 0, frac: pu, axis: 0 };
      } else if (beatIdx === 3) {
        isK = true;
        j = 5;
        [ph, pu] = split3(f, 'pull', 'mul', 'sum', 0.3, 0.65);
        fQr = { id: 'Q_rope', mode: 'full', axis: 0 };
      } else if (beatIdx === 4) {
        isK = true;
        [ph, pu] = split2(f, 'place', 'sweep', 0.32);
        if (ph === 'sweep') {
          [j, headIdx] = sampledSweepWordAndHead(pu, nKV, true);
        }
        fQr = { id: 'Q_rope', mode: 'full', axis: 0 };
        fKr =
          ph === 'place'
            ? { id: 'K_rope', mode: 'single', col: 5, head: 0, frac: pu, axis: 0 }
            : { id: 'K_rope', mode: 'sweep', col: j, head: headIdx, keepCol: 5, keepHead: 0, frac: pu, axis: 0 };
      } else {
        isK = true;
        j = 5;
        ph = 'done';
        fQr = { id: 'Q_rope', mode: 'full', axis: 0 };
        fKr = { id: 'K_rope', mode: 'full', axis: 0 };
      }
      const inVec = isK ? demo.Knorm[j][headIdx].out : demo.Qnorm[j][headIdx].out;
      const outVec = isK ? demo.Krope[j][headIdx] : demo.Qrope[j][headIdx];
      // Literal 128-dim NeoX half-split pair (d_k, d_{k+64}) at (ROPE_PAIR0_K, ROPE_PAIR0_K + 64)
      const aIn = inVec[ROPE_PAIR0_K];
      const bIn = inVec[ROPE_PAIR0_K + 64];
      const aOut = outVec[ROPE_PAIR0_K];
      const bOut = outVec[ROPE_PAIR0_K + 64];
      const phi = j * ROPE_PAIR0_OMEGA;
      const cs = Math.cos(phi);
      const sn = Math.sin(phi);
      const normVal = Math.hypot(aIn, bIn);
      const ready = ansReady(ph, pu);
      const vSym = isK ? 'K̂' : 'Q̂';
      return {
        focusWord: j,
        focusHead: headIdx,
        phase: ph,
        phaseU: pu,
        camKey: beatIdx === 5 ? 'all' : isK ? 'K' : 'Q',
        camFocusIds:
          beatIdx === 5
            ? ['Q_norm', 'K_norm', 'Q_rope', 'K_rope']
            : isK
              ? ['K_norm', 'K_rope']
              : ['Q_norm', 'Q_rope'],
        title: `06 · NeoX 2D RoPE (${isK ? 'K' : 'Q'}) · pos=${j}「${QWEN_TOKENS[j].text}」`,
        wholeHtml: `<i>整块</i>每头 128 维按 NeoX 半区配成 <b>64 对 (d_k, d_{k+64})</b> 旋转（θ=10⁶，V 不转）`,
        oneHtml: `<i>pos=${j}</i>${vSym} 对 (d_${ROPE_PAIR0_K}, d_${ROPE_PAIR0_K + 64}) 转角 φ=<b>${phi.toFixed(3)} rad</b>（cos=${cs.toFixed(3)}, sin=${sn.toFixed(3)}）`,
        pill: { pre: `rot2D(${vSym}`, swX: 'norm', mid: `, pos=${j}) = `, val: ready ? `[${sgn(aOut, 2)}, ${sgn(bOut, 2)}]` : '?' },
        stems: {
          w: null,
          x: { id: isK ? 'K_norm' : 'Q_norm', col: j, head: headIdx, valText: `[${sgn(aIn, 2)},${sgn(bIn, 2)}]`, comp: 'norm' },
          o: { id: isK ? 'K_rope' : 'Q_rope', col: j, head: headIdx, dropText: sgn(aOut, 3), comp: 'attn' },
        },
        dims: [['Q_rope', 'words', 'pos 0..5'], ['Q_rope', 'depth', '64 NeoX对 × 32头']],
        front: [fQr, fKr],
        weightFocus: [],
        tray: {
          kind: 'rope',
          phi,
          pos: j,
          vecLabel: vSym,
          pairLabel: `NeoX 半维对 (d_${ROPE_PAIR0_K}, d_${ROPE_PAIR0_K + 64})`,
          qIn: [aIn, bIn],
          qOut: [aOut, bOut],
          rows: [
            [`${sgn(aIn, 2)}·cos − (${sgn(bIn, 2)})·sin`, `d_${ROPE_PAIR0_K}`, ready ? sgn(aOut, 3) : '?'],
            [`${sgn(aIn, 2)}·sin + (${sgn(bIn, 2)})·cos`, `d_${ROPE_PAIR0_K + 64}`, ready ? sgn(bOut, 3) : '?'],
          ],
          sumHtml: `旋转前后模长恒为 <b>${normVal.toFixed(3)}</b> · ${j === 0 ? 'pos=0 转角 0° 原样保持' : `${isK ? '已旋转 K′ 准备写入缓存' : '与 K′ 点积只剩相对位置差'}`}`,
        },
      };
    }

    case 7: {
      // 5 beats: B0 pick, B1 pull->mul pair real K'/V vectors, B2 sum->place, B3 sweep 6 words, B4 done
      let ph = 'pick';
      let pu = f;
      let j = 5;
      let headIdx = 0;
      let fKv = { id: 'kv_cache', mode: 'empty', axis: 0 };
      if (beatIdx === 0) {
        ph = 'pick';
      } else if (beatIdx === 1) {
        [ph, pu] = split2(f, 'pull', 'mul', 0.5);
      } else if (beatIdx === 2) {
        [ph, pu] = split2(f, 'sum', 'place', 0.4);
        if (ph === 'place') fKv = { id: 'kv_cache', mode: 'single', col: 5, head: 0, frac: pu, axis: 0 };
      } else if (beatIdx === 3) {
        ph = 'sweep';
        [j, headIdx] = sampledSweepWordAndHead(f, nKV, true);
        fKv = { id: 'kv_cache', mode: 'sweep', col: j, head: headIdx, keepCol: 5, keepHead: 0, frac: f, axis: 0 };
      } else {
        ph = 'done';
        fKv = { id: 'kv_cache', mode: 'full', axis: 0 };
      }
      const kVec = demo.Krope[j][headIdx];
      const vVec = demo.V[j][headIdx].vec;
      const kibLayer = spec.kvBytesPerTokenLayer / 1024;
      const ready = ansReady(ph, pu);
      const packedTxt = `[${sgn(kVec[0], 2)}, ${sgn(vVec[0], 2)}]`;
      const landedKvWords =
        beatIdx >= 4 ? 6 : beatIdx === 3 ? j + 2 : beatIdx === 2 && ph === 'place' ? 1 : 0;
      return {
        focusWord: j,
        focusHead: headIdx,
        phase: ph,
        phaseU: pu,
        title: `07 · 写入 KV Cache · ${wLbl(j)} (${kibLayer} KiB/层)`,
        wholeHtml: `<i>整块</i>K′ <b>[6, ${nKV}, 128]</b> + V <b>[6, ${nKV}, 128]</b> → <b>KV [6, 2, ${nKV}, 128]</b>`,
        oneHtml: `<i>真实向量落槽</i>K′[${j},${headIdx}]=<b>${sgn(kVec[0], 3)}</b> 与直通 V[${j},${headIdx}]=<b>${sgn(vVec[0], 3)}</b> 成对写入，${spec.numLayers}层共 <b>${spec.kvKiBPerTokenTotal} KiB/词</b>`,
        pill: { pre: 'pack(', swW: 'attn', mid: ' K′, ', swX: 'attn', post: ' V) → ', val: ready ? packedTxt : '?' },
        stems: {
          w: { id: 'K_rope', col: j, head: headIdx, valText: `K'${headIdx}[${sgn(kVec[0], 2)}]`, comp: 'attn' },
          x: { id: 'V', col: j, head: headIdx, valText: `V${headIdx}[${sgn(vVec[0], 2)}]`, comp: 'attn' },
          o: { id: 'kv_cache', col: j, head: headIdx, dropText: packedTxt, comp: 'attn' },
        },
        dims: [['kv_cache', 'words', '6 个历史槽'], ['kv_cache', 'depth', `${nKV} KV头 (${r}Q共读)`]],
        front: [fKv],
        weightFocus: [],
        tray: {
          kind: 'bars',
          bars: [
            [`K′${headIdx} / V${headIdx} 通道 0`, 0.78, ready ? `${sgn(kVec[0], 2)} | ${sgn(vVec[0], 2)}` : '打包中…'],
            [`本模型 (${r}:1 GQA)`, spec.kvKiBPerTokenTotal / 768, `${spec.kvKiBPerTokenTotal} KiB/词`],
            [`标准 MHA (1:1)`, (spec.kvKiBPerTokenTotal * r) / 768, `${spec.kvKiBPerTokenTotal * r} KiB/词`],
            [
              `L00 已写 ${landedKvWords}/6 词`,
              Math.min(1, landedKvWords / 6),
              landedKvWords > 0
                ? `L00 ${kibLayer * landedKvWords} KiB（${spec.numLayers}层折算 ${spec.kvKiBPerTokenTotal * landedKvWords} KiB）`
                : '0 KiB（待落槽）',
            ],
          ],
          sumHtml: `单层 <b>${spec.kvBytesPerTokenLayer} B/词</b> · GQA ${r}:1 省 <b>${r}×</b> KV 显存 · Decode 免重算历史`,
        },
      };
    }

    case 8: {
      // 6 beats: B0 pick->pull Q'0 & K'0, B1 mul->sum (5,5) dot/sqrt(128), B2 place (5,5) & prefix row 5 cols 0..5,
      // B3 switch Q'1 sharing SAME K'0 (GQA!), B4 sweep rows 0..5 + mask j>i, B5 done
      let qHead = 0;
      let qRow = 5;
      let kCol = 5;
      let ph = 'pick';
      let pu = f;
      let revealMode = 'none';
      let fSc = { id: 'attn_scores', mode: 'empty', axis: 0 };
      if (beatIdx === 0) {
        [ph, pu] = split2(f, 'pick', 'pull', 0.45);
      } else if (beatIdx === 1) {
        [ph, pu] = split2(f, 'mul', 'sum', 0.55);
      } else if (beatIdx === 2) {
        [ph, pu] = split2(f, 'place', 'sweep', 0.35);
        kCol = ph === 'place' ? 5 : sampledSweepWord(pu, true);
        revealMode = ph === 'place' ? 'single' : 'row5';
        fSc =
          ph === 'place'
            ? { id: 'attn_scores', mode: 'single', row: 5, col: 5, head: 0, frac: pu, axis: 0 }
            : { id: 'attn_scores', mode: 'prefix', row: 5, col: kCol, head: 0, keepRow: 5, keepCol: 5, frac: pu, axis: 0 };
      } else if (beatIdx === 3) {
        qHead = 1; // Same KV head 0 (floor(1/r) === 0)!
        [ph, pu] = split3(f, 'pull', 'mul', 'sum', 0.28, 0.62);
        const head1Ready = ph === 'sum' && pu >= SUM_REVEAL_U;
        revealMode = 'row5';
        fSc = {
          id: 'attn_scores',
          mode: 'single',
          row: 5,
          col: 5,
          head: 1,
          frac: head1Ready ? clamp01((pu - SUM_REVEAL_U) / (1 - SUM_REVEAL_U)) : 0,
          preserve: [{ row: 5, colStart: 0, colEnd: 5, head: 0 }],
          axis: 0,
        };
      } else if (beatIdx === 4) {
        ph = 'sweep';
        qRow = sampledSweepWord(f, false);
        kCol = qRow;
        qHead = 0; // Keep head 0 fixed during 6-row causal staircase so revealed grid6 rows never flash!
        revealMode = 'upToRow';
        fSc = { id: 'attn_scores', mode: 'causal', maxRow: qRow, head: 0, allHeads: false, frac: f };
      } else {
        ph = 'done';
        qHead = 0;
        revealMode = 'all';
        fSc = { id: 'attn_scores', mode: 'causal', maxRow: 5, head: 0, allHeads: true, frac: 1 };
      }
      const kvHead = Math.floor(qHead / r);
      const qv = demo.Qrope[qRow][qHead];
      const kv = demo.Krope[kCol][kvHead];
      const cell = demo.scoresRaw[qHead][qRow][kCol];
      const ready = ansReady(ph, pu);
      const scTxt = sgn(cell.score, 2);
      const mat6 = demo.scoresMasked[qHead].map((row, ri) =>
        row.map((val, ci) => {
          if (ci > ri) return null;
          if (revealMode === 'none') return undefined;
          if (revealMode === 'single') return ri === 5 && ci === 5 ? val : undefined;
          if (revealMode === 'row5') return ri === 5 && (ci <= kCol || ci === 5) ? val : undefined;
          if (revealMode === 'upToRow') return ri <= qRow ? val : undefined;
          return val;
        }),
      );
      const usePairs = beatIdx === 1 || beatIdx === 3;
      return {
        focusWord: qRow,
        focusHead: qHead,
        phase: ph,
        phaseU: pu,
        title: `08 · GQA 打分 (${r}Q:1KV) · Q′${qHead}×K′${kvHead} · (${wLbl(qRow)}→键${kCol})`,
        wholeHtml: `<i>整块</i>Q′ <b>[32, 6, 128]</b> 共读 K′ <b>[${nKV}, 6, 128]</b> ÷ √128 → S <b>[32, 6, 6]</b>`,
        oneHtml: qHead === 1
          ? `<i>同组共读</i>Q′₁ 与 Q′₀ 零复制共读同一个 <b>K′₀</b>，因 Q′₁ 不同而算出独立打分`
          : `<i>因果点积</i>S_${qHead}[${qRow},${kCol}] = (Q′·K′)/√128；上三角未来位置 j&gt;i 置 <b>−∞</b>`,
        pill: { pre: '(', swX: 'attn', mid: ` Q′${qHead}·`, swW: 'attn', post: ` K′${kvHead})÷√128 = `, xFirst: true, val: ready ? scTxt : '?' },
        stems: {
          w: { id: 'kv_cache', col: kCol, head: kvHead, valText: sgn(kv[0], 2), comp: 'attn' },
          x: { id: 'Q_rope', col: qRow, head: qHead, valText: sgn(qv[0], 2), comp: 'attn' },
          o: { id: 'attn_scores', row: qRow, col: kCol, head: qHead, dropText: scTxt, comp: 'attn' },
        },
        dims: [['attn_scores', 'words', '6 查询 × 6 键'], ['attn_scores', 'depth', '32 头因果矩阵']],
        front: [fSc],
        weightFocus: [{ id: 'Q_rope', head: qHead }, { id: 'kv_cache', head: kvHead }],
        tray: usePairs
          ? {
              kind: 'pairs',
              compW: 'attn',
              compX: 'attn',
              op: '×',
              rows: dotRows(kv, qv, cell.prods4),
              ellipsis: calcStarted(ph)
                ? `⋮ 其余 124 维点积和 = ${sgn(cell.rest124, 3)} → 总点积 ${sgn(cell.dot128, 3)} ÷ 11.314`
                : `⋮ 其余 124 维查询与共享键分量同步送入待算…`,
              sumLabel: `S_${qHead}[${qRow}, ${kCol}]`,
              sumVal: ready ? scTxt : '?',
              sumHtml: `缩放点积 = <b>${ready ? scTxt : '?'}</b> · Q′₀..Q′_${r - 1} 全组共读 <b>K′₀</b>`,
            }
          : {
              kind: 'grid6',
              mode: 'scores',
              matrix: mat6,
              activeRow: revealMode === 'none' ? 0 : qRow,
              activeCol: revealMode === 'none' ? -1 : kCol,
              sumHtml: `下三角实算缩放点积 · 上三角 <b>−∞</b> 严格屏蔽未来词 · Q′${qHead} 共读 K′${kvHead}`,
            },
      };
    }

    case 9: {
      // 6 beats: B0 pick->pull row 5 scores, B1 mul->sum Softmax P[5], B2 mul->sum 6-row P*V, B3 place col 5, B4 sweep pos=0..5 (pos=0 == 1.00*V0!), B5 done
      let ph = 'pick';
      let pu = f;
      let qRow = 5;
      let headIdx = 0;
      let isPvMode = false;
      let fPv = { id: 'attn_pv', mode: 'empty', axis: 0 };
      if (beatIdx === 0) {
        [ph, pu] = split2(f, 'pick', 'pull', 0.45);
      } else if (beatIdx === 1) {
        [ph, pu] = split2(f, 'mul', 'sum', 0.5);
      } else if (beatIdx === 2) {
        isPvMode = true;
        [ph, pu] = split3(f, 'pull', 'mul', 'sum', 0.28, 0.64);
      } else if (beatIdx === 3) {
        isPvMode = true;
        ph = 'place';
        fPv = { id: 'attn_pv', mode: 'single', col: 5, head: 0, frac: f, axis: 0 };
      } else if (beatIdx === 4) {
        isPvMode = true;
        ph = 'sweep';
        [qRow, headIdx] = sampledSweepWordAndHead(f, 32, true);
        fPv = { id: 'attn_pv', mode: 'sweep', col: qRow, head: headIdx, keepCol: 5, keepHead: 0, frac: f, axis: 0 };
      } else {
        isPvMode = true;
        ph = 'done';
        fPv = { id: 'attn_pv', mode: 'full', axis: 0 };
      }
      const kvHead = Math.floor(headIdx / r);
      const sm = demo.probsAttn[headIdx][qRow];
      const pRow = sm.probs;
      const ctxObj = demo.attnCtx[qRow][headIdx];
      const ctxVal = ctxObj.vec[0];
      const ready = ansReady(ph, pu);
      const ctxTxt = sgn(ctxVal, 3);
      const pvRows = ctxObj.termsD0.slice(0, 4).map((t) => [
        `p(${QWEN_TOKENS[t.j].text})=${t.prob.toFixed(3)}`,
        `V${kvHead}[${t.j}]=${sgn(t.vVal, 3)}`,
        sgn(t.prod, 4),
      ]);
      const restPv = ctxObj.termsD0.slice(4).reduce((s, t) => s + t.prod, 0);
      const rawRow = demo.scoresRaw[headIdx][qRow];
      const visScores = rawRow.slice(0, qRow + 1).map((c) => c.score);
      const minSc = Math.min(...visScores) - 0.35;
      const scSpan = Math.max(0.4, sm.max - minSc);
      const bars = QWEN_TOKENS.map((t, k) => {
        if (k > qRow) return [`${t.text}(p${k})`, 0, '−∞(掩码)'];
        if (beatIdx === 0) {
          return [`${t.text}(p${k})`, clamp01((rawRow[k].score - minSc) / scSpan), `S=${sgn(rawRow[k].score, 2)}`];
        }
        if (!ready) {
          return [`${t.text}(p${k})`, clamp01(sm.exps[k]), `exp=${sm.exps[k].toFixed(3)}`];
        }
        return [`${t.text}(p${k})`, pRow[k], `${(pRow[k] * 100).toFixed(1)}%`];
      });
      const selfScoreTxt = sgn(rawRow[qRow].score, 2);
      return {
        focusWord: qRow,
        focusHead: headIdx,
        phase: ph,
        phaseU: pu,
        title: `09 · ${isPvMode ? 'P·V 加权求和与 32 头拼接' : '逐行 Softmax 概率'} · ${wLbl(qRow)}`,
        wholeHtml: `<i>整块</i>各头按组映射 <b>P_h [6,6] · V_{⌊h/${r}⌋} [6,128]</b>（32Q 共读 ${nKV}KV）→ 拼接 <b>[6, 4096]</b>`,
        oneHtml: isPvMode
          ? `<i>${qRow === 0 ? 'pos=0 仅看自己' : `汇聚 0..${qRow} 历史 V`}</i>Σ_{j=0..${qRow}} P[${qRow},j]·V${kvHead}[j] → 32 头拼齐 4096 维`
          : `<i>逐行 Softmax</i>减去行最大值取 exp 再除以行和 <b>${sm.sum.toFixed(3)}</b>，可见前缀 Σp = 1.00`,
        pill: isPvMode
          ? { pre: 'Σ P[', swX: 'attn', mid: `] · `, swW: 'attn', post: ` V${kvHead} = `, xFirst: true, val: ready ? ctxTxt : '?' }
          : { pre: 'Softmax(', swX: 'attn', mid: ` S[${qRow}]) → p_self = `, val: ready ? pRow[qRow].toFixed(3) : '?' },
        stems: {
          w: isPvMode ? { id: 'kv_cache', col: qRow, head: kvHead, valText: `V${kvHead}[${sgn(demo.V[qRow][kvHead].vec[0], 2)}]`, comp: 'attn' } : null,
          x: {
            id: 'attn_scores',
            row: qRow,
            col: qRow,
            head: headIdx,
            valText: isPvMode ? `p=${pRow[qRow].toFixed(2)}` : `S=${selfScoreTxt}`,
            comp: 'attn',
          },
          o: { id: 'attn_pv', col: qRow, head: headIdx, dropText: ctxTxt, comp: 'attn' },
        },
        dims: [['attn_pv', 'words', '6 个词'], ['attn_pv', 'depth', '32 头拼为 4096']],
        front: [fPv],
        weightFocus: [{ id: 'kv_cache', head: kvHead }],
        tray: isPvMode
          ? {
              kind: 'pairs',
              compW: 'attn',
              compX: 'attn',
              op: '×',
              rows: pvRows,
              ellipsis:
                ctxObj.termsD0.length > 4
                  ? calcStarted(ph)
                    ? `⋮ 其余 ${ctxObj.termsD0.length - 4} 项加权和 = ${sgn(restPv, 4)}`
                    : `⋮ 其余 ${ctxObj.termsD0.length - 4} 个历史位置权重与 V 同步送入待算…`
                  : `共 ${qRow + 1} 个可见历史位置（j>${qRow} 权重严格为 0）`,
              sumLabel: `Ctx[${qRow}, h=${headIdx}, d=0]`,
              sumVal: ready ? ctxTxt : '?',
              sumHtml: `精确加权和 = <b>${ready ? ctxTxt : '?'}</b> · 32 头×128 拼齐为 <b>[6, 4096]</b>`,
            }
          : {
              kind: 'bars',
              bars,
              sumHtml:
                beatIdx === 0
                  ? `读取第 ${qRow + 1} 行可见原始分数（行最大值 <b>${sm.max.toFixed(2)}</b>），准备减最大值取 exp…`
                  : ready
                    ? `行最大值 ${sm.max.toFixed(2)} · Σexp = ${sm.sum.toFixed(3)} · 可见前缀概率和严格 = <b>1.000</b>`
                    : `减去行最大值 ${sm.max.toFixed(2)} 取 exp(S−max)，汇总分母 Σexp = ${sm.sum.toFixed(3)}…`,
            },
      };
    }

    case 10: {
      // 6 beats: B0-B2 W_o -> attn_out, B3-B4 residual_in + attn_out -> residual_mid, B5 done
      let isAdd = false;
      let ph = 'pick';
      let pu = f;
      let j = 5;
      let fAo = { id: 'attn_out', mode: 'empty', axis: 0 };
      let fRm = { id: 'residual_mid', mode: 'empty', axis: 0 };
      if (beatIdx === 0) {
        [ph, pu] = split2(f, 'pick', 'pull', 0.45);
      } else if (beatIdx === 1) {
        [ph, pu] = split2(f, 'mul', 'sum', 0.55);
      } else if (beatIdx === 2) {
        [ph, pu] = split2(f, 'place', 'sweep', 0.35);
        j = ph === 'sweep' ? sampledSweepWord(pu, true) : 5;
        fAo =
          ph === 'place'
            ? { id: 'attn_out', mode: 'single', col: 5, frac: pu, axis: 0 }
            : { id: 'attn_out', mode: 'sweep', col: j, keepCol: 5, frac: pu, axis: 0 };
      } else if (beatIdx === 3) {
        isAdd = true;
        [ph, pu] = split3(f, 'pull', 'mul', 'sum', 0.3, 0.65);
        fAo = { id: 'attn_out', mode: 'full', axis: 0 };
      } else if (beatIdx === 4) {
        isAdd = true;
        [ph, pu] = split2(f, 'place', 'sweep', 0.35);
        j = ph === 'sweep' ? sampledSweepWord(pu, true) : 5;
        fAo = { id: 'attn_out', mode: 'full', axis: 0 };
        fRm =
          ph === 'place'
            ? { id: 'residual_mid', mode: 'single', col: 5, frac: pu, axis: 0 }
            : { id: 'residual_mid', mode: 'sweep', col: j, keepCol: 5, frac: pu, axis: 0 };
      } else {
        isAdd = true;
        ph = 'done';
        fAo = { id: 'attn_out', mode: 'full', axis: 0 };
        fRm = { id: 'residual_mid', mode: 'full', axis: 0 };
      }
      const ctxVec = demo.Ctx[j];
      const bd0 = demo.attnOut[j].bds[0];
      const attnVec = demo.attnOut[j].vec;
      const x0Vec = demo.X0[j];
      const r1Vec = demo.res1[j];
      const ready = ansReady(ph, pu);
      const outTxt = sgn(isAdd ? r1Vec[0] : attnVec[0], 3);
      return {
        focusWord: j,
        phase: ph,
        phaseU: pu,
        camKey: isAdd ? 'resid1' : 'wo',
        camFocusIds: isAdd ? ['attn_out', 'residual_in', 'residual_mid'] : ['attn_pv', 'W_o', 'attn_out'],
        title: `10 · ${isAdd ? '单路残差相加①' : '输出投影 W_o'} · ${wLbl(j)}`,
        wholeHtml: isAdd
          ? `<i>整块</i>主干 X₀ <b>[6, ${H}]</b> + Attn <b>[6, ${H}]</b> → res₁ <b>[6, ${H}]</b>`
          : `<i>整块</i>Ctx <b>[6, 4096]</b> × W_o <b>[4096, ${H}]</b> → Attn <b>[6, ${H}]</b>`,
        oneHtml: isAdd
          ? `<i>逐维相加</i>右侧无损旁路 X₀[${j}] 与注意力增量直接相加写回单路主干`
          : `<i>跨头融合</i>32 头拼接向量 Ctx[${j}] 与 W_o 逐维乘加回隐藏维 <b>${H}</b>`,
        pill: isAdd
          ? { pre: '', swW: 'resid', mid: ' X₀ + ', swX: 'attn', post: ' Attn = ', val: ready ? outTxt : '?' }
          : { pre: 'dot(', swW: 'attn', mid: ' W_o, ', swX: 'attn', post: ' Ctx) = ', val: ready ? outTxt : '?' },
        stems: isAdd
          ? {
              w: { id: 'residual_in', col: j, valText: sgn(x0Vec[0], 3), comp: 'resid' },
              x: { id: 'attn_out', col: j, valText: sgn(attnVec[0], 3), comp: 'attn' },
              o: { id: 'residual_mid', col: j, dropText: outTxt, comp: 'resid' },
            }
          : {
              w: { id: 'W_o', rowFrac: 0.25, colFrac: 0.25, valText: sgn(demo.Wo[0][0], 3), comp: 'attn' },
              x: { id: 'attn_pv', col: j, head: 0, valText: sgn(ctxVec[0], 3), comp: 'attn' },
              o: { id: 'attn_out', col: j, dropText: outTxt, comp: 'attn' },
            },
        dims: [['residual_mid', 'words', '6 个词'], ['residual_mid', 'cols', `单路 ${H} 维`]],
        front: [fAo, fRm],
        weightFocus: isAdd ? [] : [{ id: 'W_o', rowFrac: [0.15, 0.35], colFrac: [0.15, 0.35] }],
        tray: {
          kind: 'pairs',
          compW: isAdd ? 'resid' : 'attn',
          compX: 'attn',
          op: isAdd ? '+' : '×',
          rows: isAdd
            ? [0, 1, 2, 3].map((c) => [sgn(x0Vec[c], 3), sgn(attnVec[c], 3), sgn(r1Vec[c], 3)])
            : dotRows(demo.Wo[0], ctxVec, bd0.prods),
          ellipsis: isAdd
            ? `⋮ 其余 ${H - 4} 维逐元素对应相加`
            : calcStarted(ph)
              ? `⋮ 其余 4092 对乘加和 = ${sgn(bd0.rest, 4)}`
              : `⋮ 其余 4092 维拼接上下文与 W_o 同步滑入待算…`,
          sumLabel: isAdd ? `res₁[${j}, 0]` : `Attn[${j}, 0]`,
          sumVal: ready ? outTxt : '?',
          sumHtml: isAdd
            ? `res₁[${j},0] = <b>${ready ? outTxt : '?'}</b> · 留在单路主干供前馈半层读取`
            : `前4项(${sgn(bd0.head4, 3)}) + 余项(${sgn(bd0.rest, 3)}) = <b>${ready ? outTxt : '?'}</b>`,
        },
      };
    }

    case 12: {
      if (isMoe) {
        // 10 beats for 30B-A3B 128-choose-8 Sparse MoE (0 shared experts, norm_topk_prob=true):
        // B0: W_router * x_ffn -> router_logits (pick->pull->mul->sum)
        // B1: router_logits place->sweep
        // B2: FP32 Softmax Top-8 indices -> topk_idx (mul->sum->place)
        // B3: Top-8 renorm (sum w = 1) -> topk_prob (mul->sum->place)
        // B4: 8/128 active W_moe_gu * x_ffn -> moe_gu (pull->mul->sum)
        // B5: moe_gu place->sweep across 8 active experts
        // B6: Per-expert SwiGLU moe_gu -> moe_h (mul->sum->place)
        // B7: W_moe_down * moe_h -> moe_down (pull->mul->sum)
        // B8: moe_down place->sweep across 8 active experts
        // B9: Weighted sum moe_down * topk_prob -> ffn_out (mul->sum->place->sweep)
        let ph = 'pick';
        let pu = f;
        let j = 5;
        let kPick = 0;
        const full = (id) => ({ id, mode: 'full' });
        const empty = (id) => ({ id, mode: 'empty' });
        let fRl = empty('router_logits');
        let fTi = empty('topk_idx');
        let fTp = empty('topk_prob');
        let fGu = empty('moe_gu');
        let fMh = empty('moe_h');
        let fMd = empty('moe_down');
        let fOut = empty('ffn_out');

        if (beatIdx === 0) {
          [ph, pu] = f < 0.22 ? ['pick', f / 0.22] : f < 0.48 ? ['pull', (f - 0.22) / 0.26] : f < 0.78 ? ['mul', (f - 0.48) / 0.3] : ['sum', (f - 0.78) / 0.22];
        } else if (beatIdx === 1) {
          [ph, pu] = split2(f, 'place', 'sweep', 0.22);
          j = ph === 'sweep' ? sampledSweepWord(pu, true) : 5;
          fRl =
            ph === 'place'
              ? { id: 'router_logits', mode: 'single', row: 5, frac: pu, axis: 'row' }
              : { id: 'router_logits', mode: 'sweep', row: j, keepRow: 5, frac: pu, axis: 'row' };
        } else if (beatIdx === 2) {
          [ph, pu] = split3(f, 'mul', 'sum', 'place', 0.34, 0.68);
          j = 5;
          fRl = full('router_logits');
          fTi = ph === 'place' ? { id: 'topk_idx', mode: 'sweep', row: 5, frac: pu, axis: 'row' } : empty('topk_idx');
        } else if (beatIdx === 3) {
          [ph, pu] = split3(f, 'mul', 'sum', 'place', 0.34, 0.68);
          j = 5;
          fRl = full('router_logits');
          fTi = full('topk_idx');
          fTp = ph === 'place' ? { id: 'topk_prob', mode: 'sweep', row: 5, frac: pu, axis: 'row' } : empty('topk_prob');
        } else if (beatIdx === 4) {
          [ph, pu] = split3(f, 'pull', 'mul', 'sum', 0.28, 0.64);
          kPick = 0;
          fRl = full('router_logits');
          fTi = full('topk_idx');
          fTp = full('topk_prob');
        } else if (beatIdx === 5) {
          [ph, pu] = split2(f, 'place', 'sweep', 0.28);
          kPick = ph === 'sweep' ? MOE_SWEEP_PICKS[sweepIdx(pu, MOE_SWEEP_PICKS.length)] : 0;
          fRl = full('router_logits');
          fTi = full('topk_idx');
          fTp = full('topk_prob');
          fGu =
            ph === 'place'
              ? { id: 'moe_gu', mode: 'single', row: 5, head: 0, frac: pu, axis: 'row' }
              : { id: 'moe_gu', mode: 'sweep', row: 5, head: kPick, keepHead: 0, keepRow: 5, frac: pu, axis: 'head' };
        } else if (beatIdx === 6) {
          [ph, pu] = split3(f, 'mul', 'sum', 'place', 0.24, 0.48);
          const swigluPicks = [0, 3, 7];
          kPick = ph === 'place' ? swigluPicks[sweepIdx(pu, swigluPicks.length)] : 0;
          fRl = full('router_logits');
          fTi = full('topk_idx');
          fTp = full('topk_prob');
          fGu = full('moe_gu');
          fMh = ph === 'place' ? { id: 'moe_h', mode: 'sweep', row: 5, head: kPick, frac: pu, axis: 'head' } : empty('moe_h');
        } else if (beatIdx === 7) {
          [ph, pu] = split3(f, 'pull', 'mul', 'sum', 0.28, 0.64);
          kPick = 0;
          fRl = full('router_logits');
          fTi = full('topk_idx');
          fTp = full('topk_prob');
          fGu = full('moe_gu');
          fMh = full('moe_h');
        } else if (beatIdx === 8) {
          [ph, pu] = split2(f, 'place', 'sweep', 0.28);
          kPick = ph === 'sweep' ? MOE_SWEEP_PICKS[sweepIdx(pu, MOE_SWEEP_PICKS.length)] : 0;
          fRl = full('router_logits');
          fTi = full('topk_idx');
          fTp = full('topk_prob');
          fGu = full('moe_gu');
          fMh = full('moe_h');
          fMd =
            ph === 'place'
              ? { id: 'moe_down', mode: 'single', col: 5, head: 0, frac: pu }
              : { id: 'moe_down', mode: 'sweep', col: 5, head: kPick, keepHead: 0, keepCol: 5, frac: pu, axis: 'head' };
        } else {
          [ph, pu] =
            f < 0.18
              ? ['pull', f / 0.18]
              : f < 0.38
                ? ['mul', (f - 0.18) / 0.2]
                : f < 0.58
                  ? ['sum', (f - 0.38) / 0.2]
                  : f < 0.74
                    ? ['place', (f - 0.58) / 0.16]
                    : f < 0.9
                      ? ['sweep', (f - 0.74) / 0.16]
                      : ['done', (f - 0.9) / 0.1];
          j = 5;
          fRl = full('router_logits');
          fTi = full('topk_idx');
          fTp = full('topk_prob');
          fGu = full('moe_gu');
          fMh = full('moe_h');
          fMd = full('moe_down');
          fOut = ph === 'place'
            ? { id: 'ffn_out', mode: 'single', col: 5, frac: pu }
            : ph === 'sweep'
              ? { id: 'ffn_out', mode: 'sweep', col: 5, keepCol: 5, frac: pu }
              : ph === 'done'
                ? full('ffn_out')
                : empty('ffn_out');
        }

        const moeTok = demo.moePerToken[j];
        const pk = moeTok.picks[kPick];
        const xVec = demo.Xffn[j];
        const ready = ansReady(ph, pu);
        const fronts = [fRl, fTi, fTp, fGu, fMh, fMd, fOut];
        const moeCamKey = beatIdx <= 3 ? 'router' : beatIdx <= 6 ? 'expertsGu' : 'expertsDown';
        const moeCamFocusIds =
          beatIdx <= 3
            ? ['x_ffn', 'W_router', 'router_logits', 'topk_idx', 'topk_prob']
            : beatIdx <= 6
              ? ['x_ffn', 'topk_idx', 'W_moe_gu', 'moe_gu', 'moe_h']
              : ['moe_h', 'W_moe_down', 'moe_down', 'topk_prob', 'ffn_out'];

        if (beatIdx <= 1) {
          const rBd = pk.routerBd;
          const outTxt = sgn(rBd.total, 2);
          return {
            focusWord: j,
            phase: ph,
            phaseU: pu,
            camKey: moeCamKey,
            camFocusIds: moeCamFocusIds,
            title: `12 · 路由器打分 (128 专家) · ${wLbl(j)} → 专家 #${pk.id}`,
            wholeHtml: `<i>整块</i>X_ffn <b>[6, 2048]</b> × W_router <b>[2048, 128]</b> → logits <b>[6, 128]</b>`,
            oneHtml: `<i>打分</i>${wLbl(j)} 特征与 128 个专家路由向量逐维点积，专家 #${pk.id} 得分领先`,
            pill: { pre: 'dot(', swW: 'router', mid: ` W_r[#${pk.id}], `, swX: 'norm', post: ' X_ffn) = ', val: ready ? outTxt : '?' },
            stems: {
              w: { id: 'W_router', rowFrac: 0.22, colFrac: 0.17, valText: sgn(rBd.w[0], 3), comp: 'router' },
              x: { id: 'x_ffn', col: j, valText: sgn(xVec[0], 3), comp: 'norm' },
              o: { id: 'router_logits', row: j, dropText: outTxt, comp: 'router' },
            },
            dims: [['W_router', 'cols', '128 个专家路由列'], ['router_logits', 'words', '6 词独立打分']],
            front: fronts,
            weightFocus: [{ id: 'W_router', colFrac: [0.1, 0.24] }],
            tray: {
              kind: 'pairs',
              compW: 'router',
              compX: 'norm',
              op: '×',
              rows: dotRows(rBd.w, xVec, rBd.prods),
              ellipsis: calcStarted(ph)
                ? `⋮ 其余 2044 对乘加和 = ${sgn(rBd.rest, 3)}`
                : `⋮ 其余 2044 维特征与 128 专家路由列同步滑入待算…`,
              sumLabel: `router_logit[${j}, #${pk.id}]`,
              sumVal: ready ? outTxt : '?',
              sumHtml: `路由原始分 = <b>${ready ? outTxt : '?'}</b> · 其余 127 个专家同步打分`,
            },
          };
        }

        if (beatIdx === 2 || beatIdx === 3) {
          const isProb = beatIdx === 3;
          const outVal = isProb ? `${(pk.weight * 100).toFixed(1)}%` : `#${pk.id}`;
          return {
            focusWord: j,
            phase: ph,
            phaseU: pu,
            camKey: moeCamKey,
            camFocusIds: moeCamFocusIds,
            title: `12 · ${isProb ? 'Top-8 权重重归一 (Σw=1)' : 'FP32 Softmax 选出 Top-8 编号'} · ${wLbl(j)}`,
            wholeHtml: isProb
              ? `<i>整块</i>Top-8 原始概率和 <b>${moeTok.top8RawSum.toFixed(4)}</b> → 逐项相除使 <b>Σw = 1.0000</b>`
              : `<i>整块</i>128 维 logits 经 FP32 Softmax 取前 8 编号写入 <b>topk_idx [6, 8]</b>`,
            oneHtml: isProb
              ? `<i>重归一</i>w₁ = ${pk.prob.toFixed(4)} ÷ ${moeTok.top8RawSum.toFixed(4)} = <b>${pk.weight.toFixed(4)}</b>（norm_topk_prob=true）`
              : `<i>纯路由</i>选出 <b>8/128</b> 个专家，其余 120 专家零计算（0 共享专家）`,
            pill: isProb
              ? { pre: 'w₁ = p₁ ÷ Σp_top8 = ', swW: 'router', mid: ' ', val: ready ? pk.weight.toFixed(4) : '?' }
              : { pre: 'Top8(Softmax(', swX: 'router', mid: ' logits)) → ', val: ready ? `#${pk.id} 等 8 位` : '?' },
            stems: {
              w: null,
              x: { id: 'router_logits', row: j, valText: sgn(pk.logit, 2), comp: 'router' },
              o: { id: isProb ? 'topk_prob' : 'topk_idx', row: j, dropText: outVal, comp: 'router' },
            },
            dims: [['topk_idx', 'words', '6 词 × 8 槽'], ['topk_prob', 'cols', 'Σw=1.0 权重']],
            front: fronts,
            weightFocus: [],
            tray: isProb
              ? {
                  kind: 'bars',
                  bars: moeTok.picks.map((p) => [
                    `专家 #${p.id}`,
                    p.weight / Math.max(0.01, moeTok.picks[0].weight),
                    ready ? `w=${p.weight.toFixed(4)} (${(p.weight * 100).toFixed(1)}%)` : '归一中…',
                  ]),
                  sumHtml: `Top-8 原始概率和 ${moeTok.top8RawSum.toFixed(4)} → 归一化后 8 项权重和严格 = <b>1.0000</b>`,
                }
              : {
                  kind: 'moe_chips',
                  picks: moeTok.picks,
                  activeIdx: 0,
                  sumHtml: ready
                    ? `单词命中 8 专家: <b>${moeTok.picks.map((p) => `#${p.id}`).join(', ')}</b> · 单词激活率 6.25%`
                    : `正在对 128 维路由分数做 FP32 Softmax 并排序挑选 Top-8…`,
                },
          };
        }

        if (beatIdx === 4 || beatIdx === 5) {
          const outTxt = sgn(pk.eGate[0], 3);
          const batchUniqueExperts = new Set(demo.moePerToken.flatMap((m) => m.picks.map((p) => p.id))).size;
          return {
            focusWord: j,
            focusHead: pk.slab,
            phase: ph,
            phaseU: pu,
            camKey: moeCamKey,
            camFocusIds: moeCamFocusIds,
            title: `12 · 激活 8/128 专家 gate|up · 专家 #${pk.id} (槽 ${kPick + 1}/8)`,
            wholeHtml: `<i>整块</i>单词仅唤醒 <b>8/128</b> 专家（6 词整批并集命中 <b>${batchUniqueExperts}</b> 个）→ moe_gu <b>[6, 8, 1536]</b>`,
            oneHtml: `<i>稀疏执行</i>${wLbl(j)} 路由至专家 #${pk.id}（I_moe=768），本词其余 120 专家零计算`,
            pill: { pre: `E_#${pk.id} dot(`, swW: 'expert', mid: ' W_gu, ', swX: 'norm', post: ' X_ffn) = ', val: ready ? outTxt : '?' },
            stems: {
              w: { id: 'W_moe_gu', head: pk.slab, rowFrac: 0.25, valText: sgn(pk.wGuGate[0], 3), comp: 'expert' },
              x: { id: 'x_ffn', col: j, valText: sgn(xVec[0], 3), comp: 'norm' },
              x2: { id: 'topk_idx', row: j, valText: `#${pk.id}`, comp: 'router' },
              o: { id: 'moe_gu', row: j, col: 0, head: kPick, dropText: outTxt, comp: 'expert' },
            },
            dims: [['W_moe_gu', 'depth', '128 池仅唤醒 8 切片'], ['moe_gu', 'depth', '8 槽 × 1536']],
            front: fronts,
            weightFocus: [{ id: 'W_moe_gu', head: pk.slab, expertSlabs: moeTok.slabs }],
            tray: {
              kind: 'pairs',
              compW: 'expert',
              compX: 'norm',
              op: '×',
              rows: dotRows(pk.wGuGate, xVec, pk.gateBd.prods),
              ellipsis: calcStarted(ph)
                ? `⋮ 其余 2044 对乘加和 = ${sgn(pk.gateBd.rest, 4)}（同专家 up₀ = ${sgn(pk.eUp[0], 3)}）`
                : `⋮ 其余 2044 维激活与命中专家切片同步滑入待算…`,
              sumLabel: `E_#${pk.id} gate₀`,
              sumVal: ready ? outTxt : '?',
              sumHtml: `专家 #${pk.id} gate₀ = <b>${ready ? outTxt : '?'}</b> · 8 个专家并行算出 [6, 8, 1536]`,
            },
          };
        }

        if (beatIdx === 6) {
          const outTxt = sgn(pk.eH[0], 3);
          return {
            focusWord: j,
            focusHead: kPick,
            phase: ph,
            phaseU: pu,
            camKey: moeCamKey,
            camFocusIds: moeCamFocusIds,
            title: `12 · 专家内部 SwiGLU · 专家 #${pk.id} (槽 ${kPick + 1}/8)`,
            wholeHtml: `<i>整块</i>moe_gu <b>[6, 8, 1536]</b> 拆为 gate/up 各 768 维 → moe_h <b>[6, 8, 768]</b>`,
            oneHtml: `<i>逐维门控</i>专家 #${pk.id} 计算 SiLU(${sgn(pk.eGate[0], 2)}) × ${sgn(pk.eUp[0], 2)}（无 ±10 截断）`,
            pill: { pre: 'SiLU(', swW: 'expert', mid: ' g) ⊙ ', swX: 'expert', post: ' u = ', val: ready ? outTxt : '?' },
            stems: {
              w: null,
              x: { id: 'moe_gu', row: j, col: 0, head: kPick, valText: sgn(pk.eGate[0], 2), comp: 'expert' },
              o: { id: 'moe_h', row: j, col: 0, head: kPick, dropText: outTxt, comp: 'expert' },
            },
            dims: [['moe_h', 'depth', '8 槽 × 768 隐藏维']],
            front: fronts,
            weightFocus: [],
            tray: {
              kind: 'pairs',
              compW: 'expert',
              compX: 'expert',
              op: '×',
              rows: [0, 1, 2, 3].map((m) => [`SiLU(${sgn(pk.eGate[m], 2)})=${sgn(pk.eSilu[m], 2)}`, sgn(pk.eUp[m], 2), sgn(pk.eH[m], 3)]),
              ellipsis: `⋮ 其余 764 维逐通道门控（每专家 I_moe = 768）`,
              sumLabel: `moe_h[${j}, ${kPick}, 0]（专家 #${pk.id}）`,
              sumVal: ready ? outTxt : '?',
              sumHtml: `专家 #${pk.id} 门控激活 = <b>${ready ? outTxt : '?'}</b> · 准备经 W_moe_down 压回 2048 维`,
            },
          };
        }

        if (beatIdx === 7 || beatIdx === 8) {
          const outTxt = sgn(pk.eDown[0], 3);
          return {
            focusWord: j,
            focusHead: pk.slab,
            phase: ph,
            phaseU: pu,
            camKey: moeCamKey,
            camFocusIds: moeCamFocusIds,
            title: `12 · 专家降维 W_moe_down → moe_down · 专家 #${pk.id} (槽 ${kPick + 1}/8)`,
            wholeHtml: `<i>整块</i>moe_h <b>[6, 8, 768]</b> × W_moe_down <b>[768, 2048]</b> → moe_down <b>[6, 8, 2048]</b>`,
            oneHtml: `<i>独立降维</i>仅使用命中的 8 个专家降维切片，产出 8 份独立的 2048 维候选输出`,
            pill: { pre: `E_#${pk.id} dot(`, swW: 'expert', mid: ' W_dn, ', swX: 'expert', post: ' h) = ', val: ready ? outTxt : '?' },
            stems: {
              w: { id: 'W_moe_down', head: pk.slab, rowFrac: 0.25, valText: sgn(pk.wDn0[0], 3), comp: 'expert' },
              x: { id: 'moe_h', row: j, col: 0, head: kPick, valText: sgn(pk.eH[0], 3), comp: 'expert' },
              o: { id: 'moe_down', col: j, head: kPick, dropText: outTxt, comp: 'expert' },
            },
            dims: [['W_moe_down', 'depth', '同 8 个命中专家切片'], ['moe_down', 'depth', '8 份 × 2048 输出']],
            front: fronts,
            weightFocus: [{ id: 'W_moe_down', head: pk.slab, expertSlabs: moeTok.slabs }],
            tray: {
              kind: 'pairs',
              compW: 'expert',
              compX: 'expert',
              op: '×',
              rows: dotRows(pk.wDn0, pk.eH, pk.downBd.prods),
              ellipsis: calcStarted(ph)
                ? `⋮ 其余 764 对乘加和 = ${sgn(pk.downBd.rest, 4)}`
                : `⋮ 其余 764 维专家门控特征与 W_moe_down 同步滑入待算…`,
              sumLabel: `E_#${pk.id}(x)[0]`,
              sumVal: ready ? outTxt : '?',
              sumHtml: `专家 #${pk.id} 输出 = <b>${ready ? outTxt : '?'}</b> · 8 份输出全部落入 moe_down 待加权合并`,
            },
          };
        }

        // Beat 9: Weighted combine moe_down + topk_prob -> ffn_out
        const comb0 = moeTok.combined[0];
        const outTxt = sgn(comb0, 4);
        const first4Sum = moeTok.picks.slice(0, 4).reduce((s, p) => s + p.weighted[0], 0);
        const rest4Sum = comb0 - first4Sum;
        return {
          focusWord: j,
          phase: ph,
          phaseU: pu,
          camKey: moeCamKey,
          camFocusIds: moeCamFocusIds,
          title: `12 · Top-8 加权归约 Σ w_k·E_k(x) · ${wLbl(j)}`,
          wholeHtml: `<i>整块</i><b>(moe_down [6,8,2048] * topk_prob [6,8,1]).sum(axis=1)</b> → ffn_out <b>[6, 2048]</b>`,
          oneHtml: `<i>加权合并</i>按重归一权重（Σw=1.0）加权合并 8 份专家输出（0 共享专家，无需额外加法）`,
          pill: { pre: 'Σ ', swW: 'router', mid: ' w_k · ', swX: 'expert', post: ' E_k(x) = ', val: ready ? outTxt : '?' },
          stems: {
            w: { id: 'topk_prob', row: j, valText: `w₁=${moeTok.picks[0].weight.toFixed(3)}`, comp: 'router' },
            x: { id: 'moe_down', col: j, head: 0, valText: sgn(moeTok.picks[0].eDown[0], 3), comp: 'expert' },
            o: { id: 'ffn_out', col: j, dropText: outTxt, comp: 'expert' },
          },
          dims: [['ffn_out', 'words', '6 词 × 2048 维 MoE 输出']],
          front: fronts,
          weightFocus: [],
          tray: {
            kind: 'pairs',
            compW: 'router',
            compX: 'expert',
            op: '×',
            rows: moeTok.picks.slice(0, 4).map((p) => [`w(#${p.id})=${p.weight.toFixed(4)}`, sgn(p.eDown[0], 3), sgn(p.weighted[0], 4)]),
            ellipsis: calcStarted(ph)
              ? `⋮ 其余 4 位专家 (${moeTok.picks.slice(4).map((p) => `#${p.id}`).join(',')}) 加权和 = ${sgn(rest4Sum, 4)}`
              : `⋮ 全部 8 份专家输出与重归一权重同步滑入待算…`,
            sumLabel: `MoE_out[${j}, 0]`,
            sumVal: ready ? outTxt : '?',
            sumHtml: `前4专家(${sgn(first4Sum, 4)}) + 后4专家(${sgn(rest4Sum, 4)}) = <b>${ready ? outTxt : '?'}</b> · 0 共享专家`,
          },
        };
      }

      // 8B Dense SwiGLU (8 beats: B0-B1 W_gate->gate_ffn, B2-B3 W_up->up_ffn, B4-B5 SiLU(gate)*up->h_ffn, B6-B7 W_down->ffn_out)
      let ph = 'pick';
      let pu = f;
      let j = 5;
      const full = (id, axis) => ({ id, mode: 'full', axis });
      const empty = (id, axis) => ({ id, mode: 'empty', axis });
      let fG = empty('gate_ffn', 'row');
      let fU = empty('up_ffn', 'row');
      let fH = empty('h_ffn', 'row');
      let fO = empty('ffn_out', 'col');
      if (beatIdx === 0) {
        [ph, pu] = f < 0.22 ? ['pick', f / 0.22] : f < 0.48 ? ['pull', (f - 0.22) / 0.26] : f < 0.78 ? ['mul', (f - 0.48) / 0.3] : ['sum', (f - 0.78) / 0.22];
      } else if (beatIdx === 1) {
        [ph, pu] = split2(f, 'place', 'sweep', 0.34);
        j = ph === 'sweep' ? sampledSweepWord(pu, true) : 5;
        fG =
          ph === 'place'
            ? { id: 'gate_ffn', mode: 'single', row: 5, frac: pu, axis: 'row' }
            : { id: 'gate_ffn', mode: 'sweep', row: j, keepRow: 5, frac: pu, axis: 'row' };
      } else if (beatIdx === 2) {
        [ph, pu] = split3(f, 'pull', 'mul', 'sum', 0.3, 0.68);
        fG = full('gate_ffn', 'row');
      } else if (beatIdx === 3) {
        [ph, pu] = split2(f, 'place', 'sweep', 0.34);
        j = ph === 'sweep' ? sampledSweepWord(pu, true) : 5;
        fG = full('gate_ffn', 'row');
        fU =
          ph === 'place'
            ? { id: 'up_ffn', mode: 'single', row: 5, frac: pu, axis: 'row' }
            : { id: 'up_ffn', mode: 'sweep', row: j, keepRow: 5, frac: pu, axis: 'row' };
      } else if (beatIdx === 4) {
        [ph, pu] = split3(f, 'pull', 'mul', 'sum', 0.28, 0.66);
        fG = full('gate_ffn', 'row');
        fU = full('up_ffn', 'row');
      } else if (beatIdx === 5) {
        [ph, pu] = split2(f, 'place', 'sweep', 0.34);
        j = ph === 'sweep' ? sampledSweepWord(pu, true) : 5;
        fG = full('gate_ffn', 'row');
        fU = full('up_ffn', 'row');
        fH =
          ph === 'place'
            ? { id: 'h_ffn', mode: 'single', row: 5, frac: pu, axis: 'row' }
            : { id: 'h_ffn', mode: 'sweep', row: j, keepRow: 5, frac: pu, axis: 'row' };
      } else if (beatIdx === 6) {
        [ph, pu] = split3(f, 'pull', 'mul', 'sum', 0.3, 0.68);
        fG = full('gate_ffn', 'row');
        fU = full('up_ffn', 'row');
        fH = full('h_ffn', 'row');
      } else {
        [ph, pu] = f < 0.22 ? ['place', f / 0.22] : f < 0.88 ? ['sweep', (f - 0.22) / 0.66] : ['done', (f - 0.88) / 0.12];
        j = ph === 'sweep' ? sampledSweepWord(pu, true) : 5;
        fG = full('gate_ffn', 'row');
        fU = full('up_ffn', 'row');
        fH = full('h_ffn', 'row');
        fO = ph === 'place'
          ? { id: 'ffn_out', mode: 'single', col: 5, frac: pu, axis: 'col' }
          : ph === 'sweep'
            ? { id: 'ffn_out', mode: 'sweep', col: j, keepCol: 5, frac: pu, axis: 'col' }
            : full('ffn_out', 'col');
      }

      const df = demo.denseFfn[j];
      const xVec = demo.Xffn[j];
      const ready = ansReady(ph, pu);
      const fronts = [fG, fU, fH, fO];
      const denseCamKey = beatIdx <= 3 ? 'gateUp' : beatIdx <= 5 ? 'swiglu' : 'down';
      const denseCamFocusIds =
        beatIdx <= 3
          ? ['x_ffn', 'W_gate', 'W_up', 'gate_ffn', 'up_ffn']
          : beatIdx <= 5
            ? ['gate_ffn', 'up_ffn', 'h_ffn']
            : ['h_ffn', 'W_down', 'ffn_out'];

      if (beatIdx <= 1 || beatIdx === 2 || beatIdx === 3) {
        const isUp = beatIdx >= 2;
        const wRow = isUp ? demo.Wup[0] : demo.Wgate[0];
        const bd = isUp ? df.upBd0 : df.gateBd0;
        const outTxt = sgn(bd.total, 3);
        const wId = isUp ? 'W_up' : 'W_gate';
        const oId = isUp ? 'up_ffn' : 'gate_ffn';
        return {
          focusWord: j,
          phase: ph,
          phaseU: pu,
          camKey: denseCamKey,
          camFocusIds: denseCamFocusIds,
          title: `12 · SwiGLU ${isUp ? '内容升维 W_up' : '门控升维 W_gate'} · ${wLbl(j)}`,
          wholeHtml: `<i>整块</i>X_ffn <b>[6, ${H}]</b> × ${wId} <b>[${H}, ${I}]</b> → ${isUp ? 'up' : 'gate'} <b>[6, ${I}]</b> (3×升维)`,
          oneHtml: `<i>${isUp ? '内容支路' : '门控支路'}</i>X_ffn[${j}] 与 ${wId} 第 0 列点积得第 0 维标量（12,288 列并行产出 12,288 维）`,
          pill: { pre: 'dot(', swW: 'dense', mid: ` ${wId}, `, swX: 'norm', post: ' X_ffn) = ', val: ready ? outTxt : '?' },
          stems: {
            w: { id: wId, rowFrac: 0.35, colFrac: 0.25, valText: sgn(wRow[0], 3), comp: 'dense' },
            x: { id: 'x_ffn', col: j, valText: sgn(xVec[0], 3), comp: 'norm' },
            o: { id: oId, row: j, col: 0, dropText: outTxt, comp: 'dense' },
          },
          dims: [[oId, 'words', '6 行 (6词)'], [oId, 'cols', `${I} 维 (3×升维)`]],
          front: fronts,
          weightFocus: [{ id: wId, colFrac: [0.16, 0.34] }],
          tray: {
            kind: 'pairs',
            compW: 'dense',
            compX: 'norm',
            op: '×',
            rows: dotRows(wRow, xVec, bd.prods),
            ellipsis: calcStarted(ph)
            ? `⋮ 其余 ${H - 4} 对乘加和 = ${sgn(bd.rest, 4)}`
            : `⋮ 其余 ${H - 4} 维权重与激活同步滑入待算…`,
            sumLabel: `${isUp ? 'up' : 'gate'}[${j}, 0]`,
            sumVal: ready ? outTxt : '?',
            sumHtml: `前4项(${sgn(bd.head4, 3)}) + 余项(${sgn(bd.rest, 3)}) = <b>${ready ? outTxt : '?'}</b>`,
          },
        };
      }

      if (beatIdx === 4 || beatIdx === 5) {
        const outTxt = sgn(df.h[0], 3);
        return {
          focusWord: j,
          phase: ph,
          phaseU: pu,
          camKey: denseCamKey,
          camFocusIds: denseCamFocusIds,
          title: `12 · SwiGLU 门控激活 SiLU(gate)⊙up · ${wLbl(j)}`,
          wholeHtml: `<i>整块</i>SiLU(gate) <b>[6, ${I}]</b> ⊙ up <b>[6, ${I}]</b> → h_ffn <b>[6, ${I}]</b>`,
          oneHtml: `<i>逐维门控</i>每维算 gate·σ(gate) 并乘对应 up 通道（标准 SwiGLU 无 ±10 截断）`,
          pill: { pre: 'SiLU(', swW: 'dense', mid: ' g) ⊙ ', swX: 'dense', post: ' u = ', val: ready ? outTxt : '?' },
          stems: {
            w: { id: 'gate_ffn', row: j, col: 0, valText: sgn(df.gate[0], 2), comp: 'dense' },
            x: { id: 'up_ffn', row: j, col: 0, valText: sgn(df.up[0], 2), comp: 'dense' },
            o: { id: 'h_ffn', row: j, col: 0, dropText: outTxt, comp: 'dense' },
          },
          dims: [['h_ffn', 'words', '6 个词'], ['h_ffn', 'cols', `${I} 维门控特征`]],
          front: fronts,
          weightFocus: [],
          tray: {
            kind: 'pairs',
            compW: 'dense',
            compX: 'dense',
            op: '×',
            rows: [0, 1, 2, 3].map((m) => [`SiLU(${sgn(df.gate[m], 2)})=${sgn(df.siluGate[m], 2)}`, sgn(df.up[m], 2), sgn(df.h[m], 3)]),
            ellipsis: `⋮ 其余 ${I - 4} 维逐通道门控激活`,
            sumLabel: `h_ffn[${j}, 0]`,
            sumVal: ready ? outTxt : '?',
            sumHtml: `h_ffn[${j},0] = <b>${ready ? outTxt : '?'}</b> · 准备经 W_down 压回 ${H} 维`,
          },
        };
      }

      const dBd = df.downBd0;
      const outTxt = sgn(dBd.total, 3);
      return {
        focusWord: j,
        phase: ph,
        phaseU: pu,
        camKey: denseCamKey,
        camFocusIds: denseCamFocusIds,
        title: `12 · 降维投影 W_down → ffn_out · ${wLbl(j)}`,
        wholeHtml: `<i>整块</i>h_ffn <b>[6, ${I}]</b> × W_down <b>[${I}, ${H}]</b> → ffn_out <b>[6, ${H}]</b>`,
        oneHtml: `<i>压回隐藏维</i>12,288 维门控特征与 W_down 逐维乘加，映射回残差维度 <b>${H}</b>`,
        pill: { pre: 'dot(', swW: 'dense', mid: ' W_down, ', swX: 'dense', post: ' h_ffn) = ', val: ready ? outTxt : '?' },
        stems: {
          w: { id: 'W_down', rowFrac: 0.35, valText: sgn(demo.Wdown[0][0], 3), comp: 'dense' },
          x: { id: 'h_ffn', row: j, col: 0, valText: sgn(df.h[0], 3), comp: 'dense' },
          o: { id: 'ffn_out', col: j, dropText: outTxt, comp: 'dense' },
        },
        dims: [['ffn_out', 'words', '6 个词'], ['ffn_out', 'cols', `压回 ${H} 维`]],
        front: fronts,
        weightFocus: [{ id: 'W_down', rowFrac: [0.22, 0.42] }],
        tray: {
          kind: 'pairs',
          compW: 'dense',
          compX: 'dense',
          op: '×',
          rows: dotRows(demo.Wdown[0], df.h, dBd.prods),
          ellipsis: calcStarted(ph)
            ? `⋮ 其余 ${I - 4} 对乘加和 = ${sgn(dBd.rest, 4)}`
            : `⋮ 其余 ${I - 4} 维门控特征与 W_down 同步滑入待算…`,
          sumLabel: `ffn_out[${j}, 0]`,
          sumVal: ready ? outTxt : '?',
          sumHtml: `前4项(${sgn(dBd.head4, 3)}) + 余项(${sgn(dBd.rest, 3)}) = <b>${ready ? outTxt : '?'}</b>`,
        },
      };
    }

    case 13: {
      // 5 beats: B0 pick->pull, B1 mul->sum, B2 place col 5, B3 sweep 0..5, B4 done
      let ph = 'pick';
      let pu = f;
      let j = 5;
      let fResOut = { id: 'residual_out', mode: 'empty' };
      if (beatIdx === 0) {
        [ph, pu] = split2(f, 'pick', 'pull', 0.45);
      } else if (beatIdx === 1) {
        [ph, pu] = split2(f, 'mul', 'sum', 0.55);
      } else if (beatIdx === 2) {
        ph = 'place';
        fResOut = { id: 'residual_out', mode: 'single', col: 5, frac: f };
      } else if (beatIdx === 3) {
        ph = 'sweep';
        j = sampledSweepWord(f, true);
        fResOut = { id: 'residual_out', mode: 'sweep', col: j, keepCol: 5, frac: f };
      } else {
        ph = 'done';
        fResOut = { id: 'residual_out', mode: 'full' };
      }
      const r1 = demo.res1[j];
      const fo = demo.ffnOut[j];
      const r2 = demo.res2[j];
      const ready = ansReady(ph, pu);
      const outTxt = sgn(r2[0], 3);
      return {
        focusWord: j,
        phase: ph,
        phaseU: pu,
        title: `13 · 残差相加②与单层输出 · ${wLbl(j)}`,
        wholeHtml: `<i>整块</i>主干 res₁ <b>[6, ${H}]</b> + ${isMoe ? 'MoE' : 'FFN'} <b>[6, ${H}]</b> → X₁ <b>[6, ${H}]</b>`,
        oneHtml: `<i>单路闭环</i>res₁[${j}] 与前馈输出逐维相加，形状与入口 X₀ 严格一致`,
        pill: { pre: '', swW: 'resid', mid: ' res₁ + ', swX: compFfn, post: ` ${isMoe ? 'MoE' : 'FFN'} = `, val: ready ? outTxt : '?' },
        stems: {
          w: { id: 'residual_mid', col: j, valText: sgn(r1[0], 3), comp: 'resid' },
          x: { id: 'ffn_out', col: j, valText: sgn(fo[0], 3), comp: compFfn },
          o: { id: 'residual_out', col: j, dropText: outTxt, comp: 'resid' },
        },
        dims: [['residual_out', 'words', '6 个词'], ['residual_out', 'cols', `单路 ${H} 维出口`]],
        front: [fResOut],
        weightFocus: [],
        tray: {
          kind: 'pairs',
          compW: 'resid',
          compX: compFfn,
          op: '+',
          rows: [0, 1, 2, 3].map((c) => [sgn(r1[c], 3), sgn(fo[c], 3), sgn(r2[c], 3)]),
          ellipsis: `⋮ 其余 ${H - 4} 维逐元素相加写回单路主干`,
          sumLabel: `X₁[${j}, 0]`,
          sumVal: ready ? outTxt : '?',
          sumHtml: `X₁[${j},0] = <b>${ready ? outTxt : '?'}</b> · 第 0 层计算完毕，直接送入第 1 层`,
        },
      };
    }

    case 14: {
      // 5 beats: B0 pick->pull entering L01, B1 sweep early slabs 0..3, B2 sweep mid slabs 4..7,
      // B3 sweep->place final slabs 8..11 (ending at L35/L47), B4 done.
      // Every layer index strictly aligns with the 12 folded layer containers from buildStackLayerPlan!
      const numL = spec.numLayers;
      const stackPlan = buildStackLayerPlan(numL, STACK_SHOWN_SLABS);
      const numSlabs = stackPlan.length;
      let ph = 'pick';
      let pu = f;
      let slabFloat = 0;
      if (beatIdx === 0) {
        [ph, pu] = split2(f, 'pick', 'pull', 0.45);
        slabFloat = 0;
      } else if (beatIdx === 1) {
        ph = 'sweep';
        slabFloat = clamp01(f) * 4; // slabs 0..3
      } else if (beatIdx === 2) {
        ph = 'sweep';
        slabFloat = 4 + clamp01(f) * 4; // slabs 4..7
      } else if (beatIdx === 3) {
        [ph, pu] = split2(f, 'sweep', 'place', 0.72);
        slabFloat = ph === 'sweep' ? 8 + clamp01(pu) * 3 : numSlabs - 1 + clamp01(pu);
      } else {
        ph = 'done';
        slabFloat = numSlabs;
      }
      const activeSlab = beatIdx === 0 ? 0 : Math.min(numSlabs - 1, Math.floor(slabFloat));
      const activeSlot = stackPlan[activeSlab];
      // Quantize displayed layer to each slab's true range end (or L01 at entry) so numbers dwell ~1.1s cleanly
      const curL = beatIdx === 0 ? activeSlot.layerStart : activeSlot.layerEnd;
      const verifiedSlab = stackSlabIndexForLayer(curL, numL, STACK_SHOWN_SLABS);
      const slot = stackPlan[verifiedSlab];
      const activeId = slot.id;
      const prevSlot = verifiedSlab > 0 ? stackPlan[verifiedSlab - 1] : null;
      const front = stackPlan.map((sp, idx) => {
        if (ph === 'done' || idx < verifiedSlab) return { id: sp.id, mode: 'full' };
        if (beatIdx === 0) return { id: sp.id, mode: 'empty' };
        if (idx === verifiedSlab) {
          const localFrac = ph === 'place' ? Math.max(0.18, pu) : clamp01(slabFloat - idx);
          return { id: sp.id, mode: 'sweep', frac: Math.max(0.12, localFrac) };
        }
        return { id: sp.id, mode: 'empty' };
      });
      const kvLayerKiB = spec.kvBytesPerTokenLayer / 1024;
      const cumKv = Math.round((curL + 1) * kvLayerKiB);
      const totalKv = spec.kvKiBPerTokenTotal;
      const lVec = demo.layerTrail[curL][5];
      const prevVec = prevSlot ? demo.layerTrail[prevSlot.layerEnd][5] : demo.res2[5];
      const ready = ph !== 'pick' && ph !== 'pull';
      return {
        focusWord: 5,
        activeStackSlab: verifiedSlab,
        phase: ph,
        phaseU: pu,
        title: `14 · ${numL} 层同构折叠容器 · 当前 ${slot.rangeText} / ${formatLayerTag(numL - 1)}`,
        wholeHtml: `<i>全同构层容器</i>每块代表完整单层（<b>${isMoe ? 'GQA 8:1 + 128选8 MoE' : 'GQA 4:1 + SwiGLU'}</b>），非单个张量矩阵`,
        oneHtml: `<i>逐层精炼</i>${slot.rangeText} 出口末词通道0 = <b>${sgn(lVec[0], 3)}</b>；每层独立权重与 ${kvLayerKiB} KiB/词 KV Cache`,
        pill: { pre: `L00 → … → ${slot.rangeText} `, swX: 'layer', mid: ' X[5,0] = ', val: ready ? sgn(lVec[0], 3) : '?' },
        stems: {
          w: null,
          x: prevSlot
            ? { id: prevSlot.id, valText: sgn(prevVec[0], 3), comp: 'layer' }
            : { id: 'residual_out', col: 5, valText: sgn(demo.res2[5][0], 3), comp: 'resid' },
          o: { id: activeId, dropText: slot.rangeText, comp: 'layer' },
        },
        dims: [['layer_stack', 'cols', `${numL - 1} 个同构折叠层 (L01–${formatLayerTag(numL - 1)})`]],
        front,
        weightFocus: [],
        tray: {
          kind: 'cascade',
          numLayers: numL,
          curL,
          cumKv,
          totalKv,
          sumHtml: `已过 <b>${curL + 1}/${numL}</b> 层（当前容器 <b>${slot.rangeText}</b>）· 累计 KV Cache <b>${cumKv} / ${totalKv} KiB/词</b>`,
        },
      };
    }

    case 15: {
      // 6 beats: B0 pick->pull final layer exit (sqMode, no rms spoiler), B1 rms sum -> scale mul/sum with gamma_final,
      // B2 place->sweep final_norm, B3 pull->mul W_lm_head * final_norm[5], B4 sum->place logits, B5 done
      let isLm = false;
      let sqMode = false;
      let ph = 'pick';
      let pu = f;
      let j = 5;
      let fNorm = { id: 'final_norm', mode: 'empty' };
      let fLogits = { id: 'logits', mode: 'empty' };
      if (beatIdx === 0) {
        sqMode = true;
        [ph, pu] = split2(f, 'pick', 'pull', 0.45);
      } else if (beatIdx === 1) {
        if (f < 0.44) {
          sqMode = true;
          ph = 'sum';
          pu = clamp01(f / 0.44);
        } else {
          [ph, pu] = split3((f - 0.44) / 0.56, 'pull', 'mul', 'sum', 0.28, 0.64);
        }
      } else if (beatIdx === 2) {
        [ph, pu] = split2(f, 'place', 'sweep', 0.35);
        j = ph === 'sweep' ? sampledSweepWord(pu, true) : 5;
        fNorm =
          ph === 'place'
            ? { id: 'final_norm', mode: 'single', col: 5, frac: pu }
            : { id: 'final_norm', mode: 'sweep', col: j, keepCol: 5, frac: pu };
      } else if (beatIdx === 3) {
        isLm = true;
        [ph, pu] = split2(f, 'pull', 'mul', 0.48);
        fNorm = { id: 'final_norm', mode: 'full' };
      } else if (beatIdx === 4) {
        isLm = true;
        [ph, pu] = split2(f, 'sum', 'place', 0.45);
        fNorm = { id: 'final_norm', mode: 'full' };
        fLogits = ph === 'place' ? { id: 'logits', mode: 'sweep', col: 0, frac: pu } : { id: 'logits', mode: 'empty' };
      } else {
        isLm = true;
        ph = 'done';
        fNorm = { id: 'final_norm', mode: 'full' };
        fLogits = { id: 'logits', mode: 'full' };
      }

      const ready = ansReady(ph, pu);
      const lastLayerLbl = formatLayerTag(spec.numLayers - 1);
      if (!isLm) {
        const xN = demo.XN[j];
        const fn = demo.finalNorm[j];
        const rmsTxt = fn.rms.toFixed(3);
        const outTxt = sgn(fn.out[0], 3);
        return {
          focusWord: j,
          phase: ph,
          phaseU: pu,
          camKey: 'finalNorm',
          camFocusIds: ['layer_stack_11', 'gamma_final', 'final_norm'],
          title: `15 · 末层 RMSNorm (γ_final) · ${wLbl(j)}`,
          wholeHtml: `<i>整块</i>末层 ${lastLayerLbl} 输出 X_${spec.numLayers} <b>[6, ${H}]</b> 经独立 γ_f 统一尺度 → final_norm <b>[6, ${H}]</b>`,
          oneHtml: sqMode
            ? `<i>先求末层 rms</i>对末层 ${lastLayerLbl} 出口末词 X_${spec.numLayers}[${j}] 全部 ${H} 维求平方均值 + 10⁻⁶ 再开方`
            : `<i>最后归一</i>从末层 ${lastLayerLbl} 出口读取 X_${spec.numLayers}[${j}]，rms_f = <b>${rmsTxt}</b>，逐通道 ÷ rms_f × γ_f`,
          pill: sqMode
            ? { pre: 'rms(X_N', swX: 'layer', mid: ') = √(mean(x²)+ε) = ', val: ready ? rmsTxt : '?' }
            : { pre: '(X_N ÷ ', swX: 'layer', mid: ` ${rmsTxt}) × `, swW: 'norm', post: ' γ_f = ', xFirst: true, val: ready ? outTxt : '?' },
          stems: {
            w: sqMode ? null : { id: 'gamma_final', rowFrac: 0.25, valText: demo.gammaFinal[0].toFixed(3), comp: 'norm' },
            x: { id: 'layer_stack_11', valText: sgn(xN[0], 3), comp: 'layer' },
            o: sqMode && ph !== 'pick' ? null : { id: 'final_norm', col: j, dropText: outTxt, comp: 'norm' },
          },
          dims: [['final_norm', 'words', '仅末词「存」送 LM Head']],
          front: [fNorm, fLogits],
          weightFocus: sqMode ? [] : [{ id: 'gamma_final', rowFrac: [0.15, 0.35] }],
          tray: {
            kind: 'pairs',
            compW: sqMode ? 'layer' : 'norm',
            compX: 'layer',
            op: sqMode ? '²' : '×',
            singleSq: sqMode,
            rows: sqMode
              ? [0, 1, 2, 3].map((c) => [`${sgn(xN[c], 3)}²`, '', fn.squares[c].toFixed(4)])
              : [0, 1, 2, 3].map((c) => [`${sgn(xN[c], 3)}÷${rmsTxt}`, `γ_f=${demo.gammaFinal[c].toFixed(3)}`, sgn(fn.out[c], 3)]),
            ellipsis: sqMode
              ? calcStarted(ph)
                ? `⋮ 其余 ${H - 4} 维平方均值 = ${fn.restSqMean.toFixed(4)} → 总 mean(x²) = ${fn.meanSq.toFixed(4)}`
                : `⋮ 其余 ${H - 4} 维末层输出同步送入，等待落稳后求平方均值…`
              : calcStarted(ph)
                ? `⋮ 其余 ${H - 4} 维共用末层 rms_f = ${rmsTxt}`
                : `⋮ 正在拉取末层 rms_f = ${rmsTxt} 与独立增益 γ_f…`,
            sumLabel: sqMode ? '末层 rms_f' : `final_norm[${j}, 0]`,
            sumVal: ready ? (sqMode ? rmsTxt : outTxt) : '?',
            sumHtml: sqMode
              ? `√(${fn.meanSq.toFixed(4)} + 10⁻⁶) = <b>${ready ? rmsTxt : '?'}</b> · 随后逐维 ÷ rms_f × γ_f`
              : `末层归一输出 = <b>${ready ? outTxt : '?'}</b> · 接下来仅抽取第 6 列末词「存」打分`,
          },
        };
      }

      const xLast = demo.finalNorm[5].out;
      const top0 = demo.lmHead[0];
      const top1 = demo.lmHead[1];
      const outTxt = sgn(top0.total, 2);
      return {
        focusWord: 5,
        phase: ph,
        phaseU: pu,
        camKey: 'lmHead',
        camFocusIds: ['final_norm', 'W_lm_head', 'logits'],
        title: `15 · 独立 LM Head (不绑定词表) → 「${top0.token}」`,
        wholeHtml: `<i>整块</i>仅取末词 final_norm[5] <b>[1, ${H}]</b> × W_lm_head <b>[${H}, 151,936]</b> → logits`,
        oneHtml: `<i>独立权重</i>tie_word_embeddings=false（与入口 E 不共享）；候选「${top0.token}」点积领先`,
        pill: { pre: 'dot(', swW: 'embed', mid: ` W_head[${top0.token}], `, swX: 'norm', post: ' X_norm[5]) = ', val: ready ? outTxt : '?' },
        stems: {
          w: { id: 'W_lm_head', rowFrac: 0.25, colFrac: 0.2, valText: sgn(top0.wVec[0], 3), comp: 'embed' },
          x: { id: 'final_norm', col: 5, valText: sgn(xLast[0], 3), comp: 'norm' },
          o: { id: 'logits', col: 0, dropText: outTxt, comp: 'embed' },
        },
        dims: [['W_lm_head', 'cols', '151,936 独立输出列'], ['logits', 'cols', '全词表原始打分']],
        front: [fNorm, fLogits],
        weightFocus: [{ id: 'W_lm_head', colFrac: [0.12, 0.28] }],
        tray: {
          kind: 'pairs',
          compW: 'embed',
          compX: 'norm',
          op: '×',
          rows: dotRows(top0.wVec, xLast, top0.prods),
          ellipsis: calcStarted(ph)
            ? `⋮ 其余 ${H - 4} 对乘加和 = ${sgn(top0.rest, 3)}（其余 151,935 词并行打分）`
            : `⋮ 其余 ${H - 4} 维末词特征与独立 LM Head 同步滑入待算…`,
          sumLabel: `logit(「${top0.token}」)`,
          sumVal: ready ? outTxt : '?',
          sumHtml: `前4项(${sgn(top0.head4, 3)}) + 余项(${sgn(top0.rest, 3)}) = <b>${ready ? outTxt : '?'}</b> · 次高「${top1.token}」${sgn(top1.total, 2)}`,
        },
      };
    }

    default: {
      // Seg 16 (5 beats): B0 pick->pull raw logits, B1 mul exp(z-max), B2 sum / sumExp revealing probs, B3 place 「容量」, B4 done Decode loop
      let ph = 'pick';
      let pu = f;
      let fProbs = { id: 'probs_next', mode: 'empty' };
      if (beatIdx === 0) {
        [ph, pu] = split2(f, 'pick', 'pull', 0.45);
      } else if (beatIdx === 1) {
        ph = 'mul';
      } else if (beatIdx === 2) {
        ph = 'sum';
      } else if (beatIdx === 3) {
        ph = 'place';
        fProbs = { id: 'probs_next', mode: 'sweep', col: 0, frac: f };
      } else {
        ph = 'done';
        fProbs = { id: 'probs_next', mode: 'full' };
      }
      const ready = ansReady(ph, pu);
      const top = demo.lmProbs[0];
      const runnerUp = demo.lmProbs[1];
      const minCand = demo.lmProbs[demo.lmProbs.length - 1].logit - 1.2;
      const logitSpan = Math.max(0.5, top.logit - minCand);
      const topPct = `${(top.prob * 100).toFixed(1)}%`;
      const showExp = beatIdx >= 1;
      const bars = demo.lmProbs.map((c) => {
        if (!showExp) return [`「${c.token}」`, clamp01((c.logit - minCand) / logitSpan), `z = ${sgn(c.logit, 2)}`];
        if (!ready) return [`「${c.token}」`, c.expVal, `exp = ${c.expVal.toFixed(3)}`];
        return [`「${c.token}」`, clamp01(c.prob / Math.max(0.38, top.prob * 1.1)), `${(c.prob * 100).toFixed(1)}%`];
      });
      bars.push([
        '其余 151,932 词',
        ready ? clamp01(demo.lmRestProb / Math.max(0.38, top.prob * 1.1)) : 0,
        ready ? `${(demo.lmRestProb * 100).toFixed(1)}%` : showExp ? '汇总 Σexp…' : '待打分…',
      ]);

      return {
        focusWord: 5,
        phase: ph,
        phaseU: pu,
        title: `16 · Softmax 选词与增量 Decode · ${ready ? `→「${top.token}」(${topPct})` : '计算中'}`,
        wholeHtml: `<i>整块</i>logits <b>[1, 151,936]</b> 经减最大值取 exp 并归一 → 选出下一词进入单步 Decode`,
        oneHtml: beatIdx === 0
          ? `<i>读取原始分</i>最高分「${top.token}」${sgn(top.logit, 2)}、次高「${runnerUp.token}」${sgn(runnerUp.logit, 2)}（尚未转为概率）`
          : beatIdx === 1
            ? `<i>稳定指数化</i>减去 max=${sgn(top.logit, 2)} 取 exp：exp(0)=1.000，exp(${(runnerUp.logit - top.logit).toFixed(2)})=${runnerUp.expVal.toFixed(3)}…`
            : `<i>全词表归一</i>除以全池 Σexp = <b>${demo.totalExpDenom.toFixed(3)}</b>，按 Argmax 选出「${top.token}」(${topPct})`,
        pill: { pre: 'Argmax(Softmax(', swX: 'embed', mid: ' logits)) = ', val: ready ? `「${top.token}」${topPct}` : '?' },
        stems: {
          w: null,
          x: { id: 'logits', col: 0, valText: sgn(top.logit, 2), comp: 'embed' },
          o: { id: 'probs_next', col: 0, dropText: `「${top.token}」`, comp: 'embed' },
        },
        dims: [['probs_next', 'cols', '下一词概率分布']],
        front: [fProbs],
        weightFocus: [],
        tray: {
          kind: 'bars',
          bars,
          sumHtml: ready
            ? `新词 <b>「${top.token}」</b> (#${top.id}, ${topPct}) 接回句尾进入单步 Decode，复用全层 KV Cache`
            : beatIdx === 0
              ? `等待对 151,936 个候选词原始分数执行数值稳定 Softmax…`
              : `正在计算 exp(z − ${top.logit.toFixed(2)}) 并汇总全词表 151,936 项分母 Σexp = ${demo.totalExpDenom.toFixed(3)}…`,
        },
      };
    }
  }
}

export function getStepLens(segN, beatIdx = 0, beatFrac = 1, spec = QWEN_MODELS['8b']) {
  return getStepVisual(segN, beatIdx, beatFrac, spec);
}
