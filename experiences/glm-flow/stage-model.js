// Native ShadowRoot 3D Whole-Model stage for GLM-5.3-Flash (standalone `model` view and embedded `play` stage).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  GLM_LAYER_DIR,
  GLM_SUBVIEW_IN_DIR,
  GLM_SUBVIEW_OUT_DIR,
  GLM_WHOLE_DIR,
  NATIVE_CAMERA_FOV,
  syncPerspectiveClipPlanes,
} from './camera-profiles.js';
import { ACCENTS, DEFAULT_PALETTE, NAMES, arrowColor, mix } from './flow-colors.js';
import { HEAD_GAP, ptWorld, toWorld } from './flow-layout.js';
import { makeFlowLook } from './flow-look.js';
import { layoutModel } from './model-layout.js';
import { lid, modelSpec } from './model-spec.js';
import { makeView } from './truth-view.js';

const PORCELAIN_CLEAR_HEX = '#F7F6F2';
const BASALT_CLEAR_HEX = '#0F1117';
const BASALT_UPAGE_HEX = '#161A23';
const WORDS = [
  ['春天', 105087],
  ['来了', 100325],
  ['，', 3837],
  ['花儿', 121267],
  ['都', 98401],
  ['开了', 103349],
];
const IN_ENDS = new Set(['ids', 'W_embed', 'W_embed/0', 'x0']);

const pixelRatioFor = (w, h) =>
  Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(8500000 / Math.max(1, w * h)));

const escHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');

export function mountGlmModelStage({
  stageEl,
  cfg,
  embed = false,
  subView = 'whole',
  vocab = 'elide',
  layerIdx = 3,
  theme = 'porcelain',
  demoBaseUrl = '',
  initialSegment = null,
  preloadedChain = null,
  onSubViewChange,
  onNavigate,
  onPlayerEvent,
  onFirstFrame,
}) {
  const VIEW = embed ? 'whole' : ['whole', 'in', 'out', 'layer'].includes(subView) ? subView : 'whole';
  const VOCAB = vocab === 'full' ? 'full' : 'elide';
  const rawLI = Number.isInteger(layerIdx) ? layerIdx : 3;
  const LEGEND = !embed;

  let currentTheme = theme === 'basalt' ? 'basalt' : 'porcelain';
  const clearHexOf = (th) => (th === 'basalt' ? BASALT_CLEAR_HEX : PORCELAIN_CLEAR_HEX);
  const uPageHexOf = (th) => (th === 'basalt' ? BASALT_UPAGE_HEX : PORCELAIN_CLEAR_HEX);

  const ac = new AbortController();
  const { signal } = ac;

  stageEl.innerHTML = '';
  stageEl.className = '';
  const rect0 = stageEl.getBoundingClientRect();
  let W = Math.max(120, Math.round(rect0.width || stageEl.clientWidth || window.innerWidth || 800));
  let H = Math.max(120, Math.round(rect0.height || stageEl.clientHeight || window.innerHeight || 600));

  const T = WORDS.length;
  const M = modelSpec(cfg, T);
  const L = layoutModel(M, { heads: 'z', elide: VOCAB !== 'full', gap: HEAD_GAP });
  const N = M.dims.N;
  const LI = rawLI >= 0 && rawLI <= N ? rawLI : 3;
  const WB = L.blocks.map(toWorld);
  const B = Object.fromEntries(WB.map((b) => [b.id, b]));
  const box = (bs) => ({
    x0: Math.min(...bs.map((b) => b.x0)),
    x1: Math.max(...bs.map((b) => b.x1)),
    y0: Math.min(...bs.map((b) => b.y0)),
    y1: Math.max(...bs.map((b) => b.y1)),
    z0: Math.min(...bs.map((b) => b.z0)),
    z1: 0,
  });
  const all = box(WB);

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true,
    preserveDrawingBuffer: false,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(pixelRatioFor(W, H));
  renderer.setSize(W, H, false);
  renderer.setClearColor(clearHexOf(currentTheme), 1);
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  stageEl.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(clearHexOf(currentTheme));
  const camera = new THREE.PerspectiveCamera(NATIVE_CAMERA_FOV, W / H, 1, 480000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = false;

  const viewApi = makeView({ host: stageEl, W, H, camera, controls, sceneBounds: all });
  const { V, label, labels, place, hideUnderUI, fit, settle, title } = viewApi;
  const look = makeFlowLook({
    px: renderer.getPixelRatio(),
    pal: DEFAULT_PALETTE,
    minPx: 3,
    viewH: H,
    slabs: 'gap',
    alt: false,
    fine: 16,
    hlines: true,
    fineWords: true,
    flat: false,
    lines: 'band',
    prism: true,
  });
  look.setPage(uPageHexOf(currentTheme));
  const batchMeshes = look.addBlockBatch(scene, WB);
  const at = (id) => B[id] || B[M.alias[id]];
  const midZ = (a) => -Math.min(...[at(a.from), at(a.to)].filter(Boolean).map((b) => b.z1 - b.z0)) / 2;
  const arrowBatch = look.addArrowBatch(
    scene,
    L.arrows.map((a) => {
      const src = at(a.from);
      return {
        pts: a.pts.map(ptWorld),
        color: arrowColor(look.palette[src.comp][0], src.comp),
        w: a.w,
        head: a.head,
        z: midZ(a),
        meta: { comp: src.comp, from: src.id, to: at(a.to)?.id, layer: a.layer },
      };
    }),
  );
  const ARROWS = arrowBatch.items;

  const keepB = (b) =>
    VIEW === 'layer'
      ? b.layer === LI
      : VIEW === 'in'
        ? IN_ENDS.has(b.id) || b.layer === 0
        : (b.end && !IN_ENDS.has(b.id)) || b.layer === N || b.id === `${lid(N - 1)}:residual_out`;
  const keepA = (a) =>
    VIEW === 'layer'
      ? a.layer === LI
      : VIEW === 'in'
        ? a.layer === 0 || (!a.layer && IN_ENDS.has(a.from))
        : a.layer === N || (!a.layer && !IN_ENDS.has(a.from));

  const pageCol = new THREE.Color(clearHexOf(currentTheme));
  if (!embed && VIEW !== 'whole') {
    for (const b of WB) if (!keepB(b)) look.dimOne(b.id, 0.82);
    arrowBatch.syncDim(keepA, pageCol, 0.82);
  }

  const layerBlocks = (i) => WB.filter((b) => b.layer === i);
  const IN = box([
    B.ids,
    B.W_embed,
    B['W_embed/0'] || B.W_embed,
    B.x0,
    ...layerBlocks(0).filter((b) => b.y1 > B[`${lid(0)}:residual_in`].y0 - 60),
  ]);
  const OUT = box(WB.filter((b) => b.end && !IN_ENDS.has(b.id)).concat(layerBlocks(N)));
  const kindName = (i) =>
    `${{ kda: 'KDA 线性注意力', mla: '稀疏注意力（MLA）' }[M.layers[i].attnKind]} + ${{ dense: '稠密前馈', moe: 'MoE' }[M.layers[i].ffnKind]}`;
  const P = L.P;
  const COLS = L.COLS;
  const VIEWS = {
    whole: [
      all,
      '整个模型 · 一步生成',
      `一句话的 ${T} 个词从左上角的词表进来，复制成 4 路，往下走过 ${N} 层：每 ${P} 层一列（KDA、KDA、KDA、MLA 一个周期），共 ${COLS} 列，同一种层在同一行；一列走完，主干从列底绕到下一列的顶上。最后一列下面：4 路取平均、RMSNorm、输出头，选出下一个词；再下面是 MTP 层，用同一个输出头猜再下一个词。块都是真实大小`,
      GLM_WHOLE_DIR.clone(),
    ],
    in: [
      IN,
      '开头：词 → 词表 → 4 路',
      `输入是上面 ${T} 个词的编号（卡片下那一细条）；词表从左边进（权重）：每个编号在词表里取自己那一行 ${M.dims.C} 个数，放进自己那一列 → 输出是词向量（${T} 列，一个词一列）。词向量复制成 4 份，就是第 0 层的输入（右边紫色那块，4 片往后叠）；第 0 层从它往左读：先算 24 个混合系数，把 4 路合成 1 路，再 RMSNorm`,
      GLM_SUBVIEW_IN_DIR.clone(),
    ],
    out: [
      OUT,
      '结尾：输出头和 MTP',
      `${N} 层的 4 路取平均 → RMSNorm → 输出头给词表里每个词打分（只算最后一个词）→ softmax → 选出下一个词。MTP：句子往后挪一个词再查词表、和主模型的隐藏状态各自归一化、拼起来 → eh_proj → 一层 MLA + MoE（只有 1 路）→ RMSNorm → 同一个输出头 → 草稿`,
      GLM_SUBVIEW_OUT_DIR.clone(),
    ],
    layer: [
      box(layerBlocks(LI)),
      `${lid(LI)} 在整张图里 · ${LI < N ? kindName(LI) : 'MTP 层'}`,
      '和单层页一样的排法；主干从上一层来，往下交给下一层',
      GLM_LAYER_DIR.clone(),
    ],
  };
  const [fbox, tt, sub, dir] = VIEWS[VIEW] || VIEWS.whole;
  if (!embed) title(tt, sub);

  const rt = (b, html, dx = 1.6) => label(html, V(b.x1 + dx, (b.y0 + b.y1) / 2, b.z0), 'r', true);
  const lt = (b, html, dx = 1.6) => label(html, V(b.x0 - dx, (b.y0 + b.y1) / 2, 0), 'rr', true);
  const sh = (b) => `<i>[${b.t.shape.join(', ')}]</i>`;
  const showWhole = embed || VIEW === 'whole';
  const showIn = showWhole || VIEW === 'in';
  const showOut = showWhole || VIEW === 'out';
  const stripEl = showIn
    ? label(
        WORDS.map(([w, id]) => `<span>${w}<i>${id}</i></span>`).join(''),
        VIEW === 'in' ? V(B.ids.x0 - 8, B.ids.y1 + 3.5, B.ids.z0) : V((B.ids.x0 + B.ids.x1) / 2, B.ids.y1 + 2, 0),
        VIEW === 'in' ? 'tl strip' : 't strip',
      )
    : null;
  const n0 = labels.length;
  if (showOut) {
    const b1 = B.next_id;
    label('？<i>下一个词</i>', V((b1.x0 + b1.x1) / 2, b1.y0 - 3, 0), 'b card q');
    const b2 = B.draft_id;
    label('？<i>草稿</i>', V((b2.x0 + b2.x1) / 2, b2.y0 - 3, 0), 'b card q');
  }
  const ELIDED_GAPS = new Map();
  const lft = (b) => B[`${b.id}/0`] || b;
  const gap = (b) => {
    const a = B[`${b.id}/0`];
    if (a) {
      const el = label('⋯', V((a.x1 + b.x0) / 2, (b.y0 + b.y1) / 2, 0), 'c big elided-gap');
      el.dataset.elidedFor = b.id;
      ELIDED_GAPS.set(b.id, el);
    }
  };
  const cut = (b) => (L.elide ? `中间省略：真实长 ${b.trueW.toFixed(0)}，约一层宽的 6 倍` : '真实长度');
  if (showIn) gap(B.W_embed);
  if (showOut) for (const id of ['W_head', 'logits', 'probs', 'logits_mtp']) gap(B[id]);

  let vocabEl = null;
  let vocabEntry = null;
  let outHeadEntry = null;
  let mtpHeadEntry = null;
  if (showIn) {
    const b = B.W_embed;
    const a = lft(b);
    vocabEl = label(`<b>词表</b> ${sh(b)}<br><i>${cut(b)} · 和输出头不共用</i>`, V(a.x0 - 4, (a.y0 + a.y1) / 2, a.z0), 'rr vocab-head', true);
    vocabEntry = labels.at(-1);
  }
  const rin0 = B[`${lid(0)}:residual_in`];
  const outN = B[`${lid(N - 1)}:residual_out`];
  const bMtp = B[`${lid(N)}:residual_in`];
  if (!embed && VIEW === 'in') label('<b>词向量</b> <i>[6, 4096] → 复制成 4 路</i>', V(rin0.x1 + 3, (B.x0.y0 + B.x0.y1) / 2, rin0.z0), 'r', true);
  if (showOut) {
    const b = B.W_head;
    const a = lft(b);
    label(`<b>输出头</b> ${sh(b)}<br><i>${cut(b)} · 和词表不共用</i>`, V(a.x0 - 13, (a.y0 + a.y1) / 2, a.z0), 'rr out-head', true);
    outHeadEntry = labels.at(-1);
    lt(lft(B.logits), '<b>分数</b> <i>只算最后一个词</i>', 13);
    lt(lft(B.probs), '<b>概率</b> <i>softmax</i>', 13);
    lt(lft(B.logits_mtp), '<b>MTP 的分数</b> <i>同一个输出头</i>', 13);
    const ox = outN.x1 + 3.5;
    const oz = outN.z0;
    const omx = outN.x1 + 48;
    label('4 路取平均', V(ox, (B.h_mean.y0 + B.h_mean.y1) / 2, oz), 'r', true);
    label('RMSNorm', V(ox, (B.h_final.y0 + B.h_final.y1) / 2, oz), 'r', true);
    label('<i>主模型的隐藏状态 · RMSNorm</i>', V(ox, (B.h_n.y0 + B.h_n.y1) / 2, oz), 'r', true);
    label('<i>前 5 列放第 2–6 词<br>末列接刚选出的词（共查词表）</i>', V(omx, (B.e_mtp.y0 + B.e_mtp.y1) / 2, oz), 'r', true);
    label('<i>RMSNorm</i>', V(omx, (B.e_n.y0 + B.e_n.y1) / 2, oz), 'r', true);
    label('<b>eh_proj</b> <i>[4096, 8192]</i>', V(lft(B.W_head).x0 - 13, (B.W_eh.y0 + B.W_eh.y1) / 2, B.W_eh.z0), 'rr', true);
    label('RMSNorm', V(ox, (B.h_mtp.y0 + B.h_mtp.y1) / 2, oz), 'r', true);
  }
  if (showOut || (VIEW === 'layer' && LI === N)) {
    label(`<b>MTP 层</b><br><i>第 ${N} 层 · MLA + MoE（1 路，无 mHC）</i>`, V(outN.x1 + 48, (bMtp.y0 + bMtp.y1) / 2, outN.z0), 'r big mtp-head', true);
    mtpHeadEntry = labels.at(-1);
  }
  if (!embed && (VIEW === 'in' || (VIEW === 'layer' && LI === 0))) {
    const L0 = (id) => B[`${lid(0)}:${id}`];
    if (VIEW === 'in') label('<i>编号（输入）</i>', V(rin0.x1 + 3, (B.ids.y0 + B.ids.y1) / 2, rin0.z0), 'r', true);
    rt(L0('residual_in'), '<b>第 0 层的输入</b> <i>4 路 [6, 4, 4096]：词向量复制 4 份</i>', 3);
    label('<i>fn：4 路 → 24 个混合系数</i>', V(L0('base_attn').x0 - 3, (L0('base_attn').y0 + L0('base_attn').y1) / 2, 0), 'rr in-micro', true);
    label('合成 1 路', V(rin0.x1 + 3, (L0('collapsed_attn').y0 + L0('collapsed_attn').y1) / 2, rin0.z0), 'r in-micro', true);
    label('RMSNorm', V(rin0.x1 + 3, (L0('x_attn').y0 + L0('x_attn').y1) / 2, rin0.z0), 'r in-micro', true);
  }
  for (const l of labels.slice(n0)) {
    if (!/^(词表|输出头|MTP 层)$/.test(l.el.querySelector('b')?.textContent || '') && !l.el.classList.contains('elided-gap')) {
      l.el.classList.add('minor');
    }
  }
  if (showWhole) {
    for (let i = 0; i < N; i++) {
      const bx = box(layerBlocks(i));
      const cls = i % P !== 0 ? 'tl layer-mid' : [0, 20, 44].includes(i) ? 'tl' : 'tl layer-col-mid';
      label(`<b>${lid(i)}</b>`, V(bx.x0, bx.y1 + 3.5, bx.z0), cls, true);
    }
    const minX = Math.min(...WB.filter((b) => b.layer !== undefined && b.layer < N).map((b) => b.x0));
    for (let r = 0; r < P; r++) {
      const bx = box(layerBlocks(r));
      label(`<b>${{ kda: 'KDA', mla: 'MLA' }[M.layers[r + P].attnKind]}</b><br><i>${r === P - 1 ? '稀疏注意力' : '线性注意力'}</i>`, V(minX - 30, (bx.y0 + bx.y1) / 2, 0), 'rr big');
    }
  } else if (VIEW === 'layer' && LI < N) {
    const bx = box(layerBlocks(LI));
    label(`<b>${lid(LI)}</b>`, V(bx.x0 + 4, bx.y1 - 8, 0), 'bl big', true);
  }

  fit(fbox, dir, 0.9, [0, 0]);
  const present = [...new Set(WB.map((b) => b.comp))];
  if (LEGEND) {
    const lg = document.createElement('div');
    lg.id = 'legend';
    lg.innerHTML = `一个词一列（6 词示例）· 张量按真实比例绘制 · 同组深色为激活结果、浅色为常驻权重 · 悬停或点击张量看规格<br>${present
      .map(
        (k) =>
          `<span class="k" style="background:linear-gradient(135deg,${look.palette[k][0]} 52%,${look.palette[k][1]} 52%);border-color:${mix(look.palette[k][0], ACCENTS[k] || '#4a5852', 0.42)}"></span>${NAMES[k] || k}`,
      )
      .join('')}`;
    stageEl.append(lg);
  }
  if (!embed) {
    const v = document.createElement('div');
    v.id = 'views';
    v.innerHTML =
      `<div>${[
        ['whole', '整个'],
        ['in', '开头'],
        ['out', '结尾 · MTP'],
        ['layer', '一层'],
      ]
        .map(([k, n]) => `<a class="${VIEW === k ? 'on' : ''}" href="#view=${k}" data-subview="${k}">${n}</a>`)
        .join('')}</div>` +
      `<div>词表、输出头：${[
        ['elide', '省略画法'],
        ['full', '真实长度'],
      ]
        .map(([k, n]) => `<a class="${VOCAB === k ? 'on' : ''}" href="#vocab=${k}" data-vocab="${k}">${n}</a>`)
        .join('')}</div>` +
      (VIEW === 'layer'
        ? `<div>${[0, 3, 4, 44, 45]
            .map((k) => `<a class="${LI === k ? 'on' : ''}" href="#layer=${k}" data-layer="${k}">${lid(k)}</a>`)
            .join('')}</div>`
        : '') +
      `<div class="cross-views"><a href="#nav=layer" data-nav-view="layer">单层页</a><a href="#nav=arch" data-nav-view="arch">2D 架构图</a></div>`;
    v.addEventListener(
      'click',
      (ev) => {
        const a = ev.target.closest('a');
        if (!a) return;
        ev.preventDefault();
        if (a.dataset.navView) {
          onNavigate?.(`/model?model=glm-5-3-flash&view=${a.dataset.navView}`);
          return;
        }
        if (a.dataset.subview) {
          onSubViewChange?.({ subView: a.dataset.subview, vocab: VOCAB, layerIdx: LI });
          return;
        }
        if (a.dataset.vocab) {
          onSubViewChange?.({ subView: VIEW, vocab: a.dataset.vocab, layerIdx: LI });
          return;
        }
        if (a.dataset.layer !== undefined) {
          onSubViewChange?.({ subView: 'layer', vocab: VOCAB, layerIdx: Number(a.dataset.layer) });
        }
      },
      { signal },
    );
    stageEl.append(v);
  }

  let onAfterRender = null;
  let onResize = null;
  function syncOverview() {
    const far = stageEl.classList.contains('far');
    if (outHeadEntry) {
      const a = lft(B.W_head);
      outHeadEntry.p.set(a.x0 - (far ? 45 : 13), far ? a.y0 - 4 : (a.y0 + a.y1) / 2, a.z0);
    }
    if (vocabEntry) {
      const a = lft(B.W_embed);
      vocabEntry.p.set(a.x0 - (far ? 36 : 4), (a.y0 + a.y1) / 2, a.z0);
      vocabEntry.nudge = !far;
    }
    if (mtpHeadEntry) {
      mtpHeadEntry.p.set(far ? bMtp.x1 + 22 : outN.x1 + 48, (bMtp.y0 + bMtp.y1) / 2, far ? 0 : outN.z0);
    }
  }
  const stripEntry = stripEl ? labels.find((l) => l.el === stripEl) : null;
  function clampVocabPure() {
    if (!vocabEntry || !stripEntry || !stageEl.classList.contains('far') || !stripEntry.vis || !vocabEntry.vis) return;
    const sr = stripEntry.rect;
    const vr = vocabEntry.rect;
    if (sr && vr && vr.right > sr.left - 6) {
      const roomLeft = sr.left - 6;
      const tx = roomLeft >= 4 + vocabEntry.w ? roomLeft : Math.max(4 + vocabEntry.w, sr.left + vocabEntry.w);
      const ty = roomLeft >= 4 + vocabEntry.w ? (sr.top + sr.bottom) / 2 : sr.bottom + vocabEntry.h / 2 + 4;
      vocabEntry.tx = tx;
      vocabEntry.ty = ty;
      vocabEntry.rect = { left: tx - vocabEntry.w, right: tx, top: ty - vocabEntry.h / 2, bottom: ty + vocabEntry.h / 2 };
    }
  }
  function clampVocab() {
    clampVocabPure();
    if (vocabEntry?.vis && vocabEl) {
      const tr = `${vocabEntry.tx}px ${vocabEntry.ty}px`;
      if (vocabEntry._tr !== tr) {
        vocabEl.style.translate = tr;
        vocabEntry._tr = tr;
      }
    }
  }
  const _lodA = new THREE.Vector3();
  const _lodC = new THREE.Vector3();
  let lastFar = null;
  let lastUltrafar = null;
  let lastCompactIn = null;
  function lod() {
    camera.updateMatrixWorld();
    const t = controls.target;
    _lodA.copy(t).project(camera);
    _lodC.copy(t);
    _lodC.x += 100;
    _lodC.project(camera);
    const ppu = ((_lodC.x - _lodA.x) / 2) * W / 100;
    const nextFar = ppu < 0.3;
    const nextUltrafar = ppu < (W < 520 ? 0.26 : 0.11);
    const nextCompactIn = VIEW === 'in' && ppu < 0.55;
    if (nextFar !== lastFar) { stageEl.classList.toggle('far', nextFar); lastFar = nextFar; }
    if (nextUltrafar !== lastUltrafar) { stageEl.classList.toggle('ultrafar', nextUltrafar); lastUltrafar = nextUltrafar; }
    if (nextCompactIn !== lastCompactIn) { stageEl.classList.toggle('compact-in', nextCompactIn); lastCompactIn = nextCompactIn; }
    syncOverview();
  }
  lod();
  settle(
    (l) => !l.el.classList.contains('card') && (VIEW === 'whole' || VIEW === 'in' || !l.el.classList.contains('strip')) && l.vis,
    lod,
  );
  lod();
  clampVocab();
  if (embed) {
    const h = document.createElement('div');
    h.id = 'hint';
    h.textContent = '拖动旋转 · 滚轮缩放 · 右键平移';
    stageEl.append(h);
  }

  const LAYER_GROUPS = new Map();
  const END_CULL = [];
  const FRU = new THREE.Frustum();
  const PM = new THREE.Matrix4();
  const SPH = new THREE.Sphere();
  const MINPX = 3;
  for (const m of look.meshes) {
    const b = m.userData.block;
    const item = [m, V((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, (b.z0 + b.z1) / 2), Math.hypot(b.x1 - b.x0, b.y1 - b.y0, b.z1 - b.z0) / 2];
    m.frustumCulled = false;
    if (b.layer !== undefined) {
      if (!LAYER_GROUPS.has(b.layer)) LAYER_GROUPS.set(b.layer, { items: [], wasVis: true });
      LAYER_GROUPS.get(b.layer).items.push(item);
    } else END_CULL.push(item);
  }
  for (const [li, g] of LAYER_GROUPS) {
    const bx = box(layerBlocks(li));
    g.center = V((bx.x0 + bx.x1) / 2, (bx.y0 + bx.y1) / 2, (bx.z0 + bx.z1) / 2);
    g.radius = Math.hypot(bx.x1 - bx.x0, bx.y1 - bx.y0, bx.z1 - bx.z0) / 2;
  }
  function cull() {
    camera.updateMatrixWorld();
    FRU.setFromProjectionMatrix(PM.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const k = (4 * MINPX) / (camera.projectionMatrix.elements[5] * H);
    for (const g of LAYER_GROUPS.values()) {
      SPH.center.copy(g.center);
      SPH.radius = g.radius + camera.position.distanceTo(g.center) * k;
      if (!FRU.intersectsSphere(SPH)) {
        if (g.wasVis) {
          for (let i = 0; i < g.items.length; i++) g.items[i][0].visible = false;
          g.wasVis = false;
        }
        continue;
      }
      g.wasVis = true;
      for (let i = 0; i < g.items.length; i++) {
        const c = g.items[i];
        SPH.center.copy(c[1]);
        SPH.radius = c[2] + camera.position.distanceTo(c[1]) * k;
        c[0].visible = FRU.intersectsSphere(SPH);
      }
    }
    for (let i = 0; i < END_CULL.length; i++) {
      const c = END_CULL[i];
      SPH.center.copy(c[1]);
      SPH.radius = c[2] + camera.position.distanceTo(c[1]) * k;
      c[0].visible = FRU.intersectsSphere(SPH);
    }
  }

  const MODEL_UI_HIDE_IDS = ['title', 'legend', 'views', 'hint', 'dotcard', 'dotpill', 'dotsentence', 'tensor-tip', 'bar'];
  let frameRequest = 0;
  let disposed = false;
  let firstFrameFired = false;
  function renderFrame() {
    // Unified Read -> Project -> Solve -> Write -> WebGL Render frame phase (zero forced reflow)
    syncPerspectiveClipPlanes(camera, controls.target, all);
    cull();
    lod();
    viewApi.frameLabels({
      hideIds: MODEL_UI_HIDE_IDS,
      postLayout: clampVocabPure,
    });
    if (onAfterRender) onAfterRender();
    renderer.render(scene, camera);
    if (!firstFrameFired) {
      firstFrameFired = true;
      onFirstFrame?.();
    }
  }
  function frame() {
    if (!disposed && !frameRequest && !document.hidden) {
      frameRequest = requestAnimationFrame(() => {
        frameRequest = 0;
        if (!disposed) renderFrame();
      });
    }
  }

  if (!embed) {
    const tipEl = document.createElement('div');
    tipEl.id = 'tensor-tip';
    tipEl.hidden = true;
    stageEl.append(tipEl);
    const endSteps = new Map();
    for (const s of M.ends.steps) for (const id of [...s.writes, ...s.params]) if (!endSteps.has(id)) endSteps.set(id, s);
    const layerSteps = M.layers.map((ls) => {
      const m = new Map();
      for (const s of ls.steps) for (const id of [...s.writes, ...s.params]) if (!m.has(id)) m.set(id, s);
      return m;
    });
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const hitBox = new THREE.Box3();
    const hitSph = new THREE.Sphere();
    const hitPt = new THREE.Vector3();
    let activeHover = null;
    let lockedId = null;
    let downXY = null;
    const focusPair = (b, on) => {
      if (!b) return;
      const base = b.tensor || b.id;
      for (const k of [base, `${base}/0`]) if (B[k]) look.focus(k, on ? [[0, 0, 0], B[k].div] : null, 0);
    };
    const pickBlock = (ev) => {
      const r = renderer.domElement.getBoundingClientRect();
      if (!(r.width > 0 && r.height > 0)) return null;
      ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
      camera.updateMatrixWorld();
      raycaster.setFromCamera(ndc, camera);
      let best = null;
      let bestDist = Infinity;
      const testItem = (c) => {
        if (!c[0].visible) return;
        const b = c[0].userData.block;
        hitBox.min.set(b.x0, b.y0, b.z0);
        hitBox.max.set(b.x1, b.y1, b.z1);
        if (raycaster.ray.intersectBox(hitBox, hitPt)) {
          const d = raycaster.ray.origin.distanceToSquared(hitPt);
          if (d < bestDist) {
            bestDist = d;
            best = b;
          }
        }
      };
      for (const g of LAYER_GROUPS.values()) {
        hitSph.center.copy(g.center);
        hitSph.radius = g.radius + 4;
        if (raycaster.ray.intersectsSphere(hitSph)) for (let i = 0; i < g.items.length; i++) testItem(g.items[i]);
      }
      for (let i = 0; i < END_CULL.length; i++) testItem(END_CULL[i]);
      return best;
    };
    const showBlockTip = (b) => {
      const prev = activeHover;
      activeHover = b;
      if (prev && prev !== b) focusPair(prev, false);
      if (!b) {
        tipEl.hidden = true;
        if (prev) frame();
        return;
      }
      focusPair(b, true);
      const t = b.t;
      const locId = b.local || b.tensor || b.id;
      const st = b.layer !== undefined ? layerSteps[b.layer]?.get(locId) : endSteps.get(locId);
      const isCache = b.kind === 'state' || locId === 'c_kv' || locId === 'pool_k';
      const role = t.routed ? ['路由专家权重池 (288 选 8)', 'wt'] : isCache ? ['推理跨步缓存', 'cache'] : b.kind === 'weight' ? ['常驻权重', 'wt'] : ['流动激活', ''];
      const layerTag = b.layer !== undefined ? `${b.layer >= N ? `L${b.layer} MTP` : lid(b.layer)} · ` : '';
      const axisDesc = t.deck ? { head: `${t.deck.n} 头`, expert: `${t.deck.n} 路由专家`, stream: `${t.deck.n} 路残差`, pick: `每词挑 ${t.deck.n} 专家` }[t.deck.kind] || '' : '';
      const note = [t.note, st?.title, st?.merged].filter(Boolean).join(' · ');
      tipEl.style.borderLeftColor = ACCENTS[b.comp] || '#E04F26';
      tipEl.innerHTML =
        `<div class="tt-hd"><span class="tt-role ${role[1]}">${role[0]}</span><span class="tt-name">${escHtml(layerTag + t.name)}</span>${t.code ? `<span class="tt-code">${escHtml(t.code)}</span>` : ''}</div>` +
        `<div class="tt-dim">形状 [${t.shape.join(', ')}]${axisDesc ? ` · ${axisDesc}` : ''}</div>` +
        (note ? `<div class="tt-note">${escHtml(note)}</div>` : '');
      tipEl.hidden = false;
      frame();
    };
    renderer.domElement.addEventListener('pointermove', (ev) => { if (lockedId || ev.buttons) return; const b = pickBlock(ev); if ((b?.id || null) !== (activeHover?.id || null)) showBlockTip(b); }, { signal });
    renderer.domElement.addEventListener('pointerdown', (ev) => { downXY = [ev.clientX, ev.clientY]; }, { signal });
    renderer.domElement.addEventListener('pointerup', (ev) => { if (!downXY || Math.hypot(ev.clientX - downXY[0], ev.clientY - downXY[1]) > 5) return; const b = pickBlock(ev); if (b && lockedId !== b.id) { lockedId = b.id; showBlockTip(b); } else { lockedId = null; showBlockTip(null); } }, { signal });
    renderer.domElement.addEventListener('pointerleave', () => { if (!lockedId && activeHover) showBlockTip(null); }, { signal });
  }

  const onVisibility = () => {
    if (document.hidden && frameRequest) {
      cancelAnimationFrame(frameRequest);
      frameRequest = 0;
    } else if (!document.hidden) {
      frame();
    }
  };
  controls.addEventListener('change', frame);
  document.addEventListener('visibilitychange', onVisibility, { signal });

  function resizeStage(nw, nh) {
    if (disposed) return;
    nw = Math.max(120, Math.round(nw));
    nh = Math.max(120, Math.round(nh));
    if (nw === W && nh === H) return;
    W = nw;
    H = nh;
    const pr = pixelRatioFor(W, H);
    renderer.setPixelRatio(pr);
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    look.setResolution(pr, H);
    viewApi.resize(W, H);
    if (onResize) onResize(W, H);
    else if (!embed) {
      settle(
        (l) => !l.el.classList.contains('card') && (VIEW === 'whole' || VIEW === 'in' || !l.el.classList.contains('strip')) && l.vis,
        lod,
      );
      lod();
      clampVocab();
    }
    frame();
  }

  let resizeTimer = 0;
  const ro = new ResizeObserver((entries) => {
    if (disposed) return;
    const r = entries[0]?.contentRect || stageEl.getBoundingClientRect();
    if (!r || !(r.width > 0 && r.height > 0)) return;
    if (embed) {
      clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => resizeStage(r.width, r.height), 80);
    } else {
      resizeStage(r.width, r.height);
    }
  });
  ro.observe(stageEl);

  let player = null;
  let queuedCmds = [];
  if (embed) {
    Promise.all([import('./play.js'), import('./demo-data.js'), import('./segments.js')])
      .then(([{ attachPlayer }, { createDemoStore }, { SEGMENTS }]) => {
        if (disposed) return;
        const demoStore = createDemoStore(demoBaseUrl, {
          signal,
          wordIds: WORDS.map((w) => w[1]),
          preloadedChain,
        });
        // Non-blocking background warm-up of tiny chain.json; only prefetch ends.bin when the active
        // embedded segment actually references `ends` (otherwise let the active slab settle first).
        demoStore.ensureChain().catch(() => {});
        const queuedSegNum = [...queuedCmds].reverse().find((cmd) => typeof cmd?.n === 'number')?.n ?? initialSegment;
        if (typeof queuedSegNum === 'number') {
          const activeSeg = SEGMENTS.find((s) => s.n === queuedSegNum);
          if (activeSeg && demoStore.requiredSlabsForSegment(activeSeg).includes('ends')) {
            demoStore.ensureSlab('ends').catch(() => {});
          }
        }
        player = attachPlayer({
          look,
          B,
          WB,
          M,
          ARROWS,
          arrowBatch,
          ELIDED_GAPS,
          camera,
          controls,
          fit,
          place,
          hideUnderUI,
          labels,
          frame,
          label,
          V,
          host: stageEl,
          demo: demoStore.demo,
          demoStore,
          words: WORDS.map((w) => w[0]),
          wordIds: WORDS.map((w) => w[1]),
          resizeStage,
          setAfterRender: (fn) => { onAfterRender = fn; },
          setOnResize: (fn) => { onResize = fn; },
          onEvent: (ev) => onPlayerEvent?.(ev),
          pageColor: clearHexOf(currentTheme),
          sceneBounds: all,
          resetOverviewFit: () => fit(fbox, dir, 0.9, [0, 0]),
          site: true,
        });
        const pending = queuedCmds;
        queuedCmds = [];
        for (const cmd of pending) player.handleCommand(cmd);
      })
      .catch((err) => {
        if (!disposed && err?.name !== 'AbortError') {
          console.error('[glm-flow] Failed to initialize player:', err);
          onPlayerEvent?.({
            ev: 'slab-error',
            n: null,
            slab: 'init',
            message: err instanceof Error ? err.message : String(err),
          });
        }
      });
  }

  document.fonts?.ready.then(() => {
    if (!disposed) {
      viewApi.invalidate();
      frame();
    }
  });
  frame();

  return {
    sendCommand(cmd) {
      if (disposed) return;
      if (player) player.handleCommand(cmd);
      else queuedCmds.push(cmd);
    },
    setTheme(nextTheme) {
      if (disposed) return;
      const normalized = nextTheme === 'basalt' ? 'basalt' : 'porcelain';
      if (normalized === currentTheme) return;
      currentTheme = normalized;
      const clearHex = clearHexOf(currentTheme);
      const uPageHex = uPageHexOf(currentTheme);
      renderer.setClearColor(clearHex, 1);
      scene.background?.set(clearHex);
      pageCol.set(clearHex);
      look.setPage(uPageHex);
      if (player) {
        player.setPageColor(clearHex);
      } else if (!embed && VIEW !== 'whole') {
        arrowBatch.syncDim(keepA, pageCol, 0.82);
      }
      frame();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      clearTimeout(resizeTimer);
      if (frameRequest) {
        cancelAnimationFrame(frameRequest);
        frameRequest = 0;
      }
      ac.abort();
      ro.disconnect();
      player?.dispose?.();
      player = null;
      queuedCmds = [];
      controls.removeEventListener('change', frame);
      controls.dispose();
      for (const bm of batchMeshes) {
        if (!bm.geometry?.userData?.sharedStackTemplate) bm.geometry.dispose();
        const mats = Array.isArray(bm.material) ? bm.material : [bm.material];
        for (const mat of mats) {
          mat.uniforms?.uTex?.value?.dispose?.();
          mat.dispose();
        }
        bm.dispose?.();
      }
      look.dispose();
      if (arrowBatch?.mesh) {
        arrowBatch.mesh.geometry.dispose();
        arrowBatch.mesh.material.dispose();
      }
      renderer.forceContextLoss();
      renderer.dispose();
      stageEl.innerHTML = '';
    },
  };
}
