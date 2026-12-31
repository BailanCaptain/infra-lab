// Native ShadowRoot 3D Single-Layer stage for GLM-5.3-Flash (`view=layer`, replaces flow.html).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLM_LAYER_DIR, NATIVE_CAMERA_FOV, syncPerspectiveClipPlanes } from './camera-profiles.js';
import { ACCENTS, DEFAULT_PALETTE, NAMES, arrowColor, mix } from './flow-colors.js';
import { HEAD_GAP, layoutFlow, ptWorld, toWorld } from './flow-layout.js';
import { makeFlowLook } from './flow-look.js';
import { layerSpec } from './truth-spec.js';
import { makeView } from './truth-view.js';

const PORCELAIN_CLEAR_HEX = '#F7F6F2';
const BASALT_CLEAR_HEX = '#0F1117';
const BASALT_UPAGE_HEX = '#161A23';

const pixelRatioFor = (w, h) =>
  Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(8500000 / Math.max(1, w * h)));

const escHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');

export function mountGlmLayerStage({
  stageEl,
  cfg,
  layerIdx = 0,
  subView = 'layer',
  theme = 'porcelain',
  onSubViewChange,
  onNavigate,
  onFirstFrame,
}) {
  const VIEW = ['layer', 'attn', 'group', 'ffn'].includes(subView) ? subView : 'layer';
  const LI = Number.isInteger(layerIdx) && layerIdx >= 0 && layerIdx <= cfg.num_hidden_layers ? layerIdx : 0;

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

  const T = 6;
  const spec = layerSpec(cfg, T, LI);
  const L = layoutFlow(spec, { heads: 'z', gap: HEAD_GAP });
  const WB = L.blocks.map(toWorld);
  const B = Object.fromEntries(WB.map((b) => [b.id, b]));
  const box = (ids) => {
    const bs = ids.filter((i) => B[i]).map((i) => B[i]);
    return {
      x0: Math.min(...bs.map((b) => b.x0)),
      x1: Math.max(...bs.map((b) => b.x1)),
      y0: Math.min(...bs.map((b) => b.y0)),
      y1: Math.max(...bs.map((b) => b.y1)),
      z0: Math.min(...bs.map((b) => b.z0)),
      z1: 0,
    };
  };
  const all = box(WB.map((b) => b.id));
  const LN = `L${String(LI).padStart(2, '0')}`;
  const KIND = spec.mtp
    ? 'MTP 投机草拟层（稀疏 MLA + MoE，单路残差）'
    : `${{ kda: 'KDA 线性注意力', mla: '稀疏注意力（MLA + 索引器）' }[spec.attnKind]} + ${{ dense: '稠密前馈', moe: 'MoE 前馈' }[spec.ffnKind]}`;
  const SAME = spec.mtp
    ? [LI]
    : cfg.layer_types
        .map((t, i) => [t, cfg.mlp_layer_types[i], i])
        .filter(([t, m]) => t === cfg.layer_types[LI] && m === cfg.mlp_layer_types[LI])
        .map(([, , i]) => i);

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
  const camera = new THREE.PerspectiveCamera(NATIVE_CAMERA_FOV, W / H, 0.5, 240000);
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
    prism: true,
  });
  look.setPage(uPageHexOf(currentTheme));
  const batchMeshes = look.addBlockBatch(scene, WB);
  const midZ = (a) => -Math.min(...[B[a.from], B[a.to]].filter(Boolean).map((b) => b.z1 - b.z0)) / 2;
  const arrowBatch = look.addArrowBatch(
    scene,
    L.arrows.map((a) => {
      const src = B[a.from];
      return {
        pts: a.pts.map(ptWorld),
        color: arrowColor(look.palette[src.comp][0], src.comp),
        w: a.w,
        head: a.head,
        z: midZ(a),
        meta: { comp: src.comp, from: a.from, to: a.to },
      };
    }),
  );

  const half = (h) => WB.filter((b) => spec.steps.some((s) => s.half === h && [...s.writes, ...s.params].includes(b.id))).map((b) => b.id);
  const ATTN = half('attn').concat(['residual_in', 'residual_mid']);
  const FFN = half('ffn').concat(['residual_out']);
  const GROUP = WB.filter((b) => b.grp)
    .map((b) => b.id)
    .concat(['x_attn'], spec.attnKind === 'kda' ? ['core_out', 'state', 'o_normed'] : []);
  const dir = GLM_LAYER_DIR.clone();
  const SUB = {
    kda: 'x_attn 同时进 6 个投影（一组）：每一行 权重 → 结果 → 自己的小步 → 线上的结果；KDA 从里侧那条道收 Q K V g β 五样；输出门走外侧那条道，到门控归一化',
    mla: 'x_attn 同时进 5 个投影（一组）：K V、Q 各先压小（512 / 1536）再归一化，再展开到 64 个头；索引器给前面的词打分、挑词，做成遮罩；Q·K → 注意力权重 → 乘 V → W_o。右边四条道从里到外：压缩 K → 打分、每头权重 → 总分、K|V 和遮罩 → 注意力权重、K|V → 注意力输出',
    dense: '隐藏层 12288 横着放在权重下面：W_gate / W_up 和 RMSNorm 的输出一样高（4096）、都读它（一根箭头代表这一排），经限幅 SiLU(gate≤10) × up±10 后，W_down 和隐藏层一样宽、和输出一样高',
    moe: '读 RMSNorm 输出的四个权重排一排、和它一样高、都读它（一根箭头代表这一排）：共享专家的 up、gate，288 个专家的 gate|up（往后叠成一摞），路由。路由打分 → 加偏置挑 8 个专家；8 个权重用不加偏置的分数算 → 每个词只进它挑中的 8 个专家（8 份往后叠）→ down → 乘权重、8 份相加 → 加上共享专家',
  };
  const VIEWS = {
    layer: [
      all,
      `${LN} 一整层 · ${KIND}`,
      spec.mtp
        ? '右边一根竖的是单路残差（第 45 层 MTP 无 mHC）：上半层经 RMSNorm、稀疏 MLA + 索引器算完直接加回残差；下半层经 RMSNorm、MoE 算完加回残差。权重在结果左边、一样高，分头的块每个头是一片横着的板往后叠'
        : `右边一根竖的是 4 路残差（主干）：上半层从它出来、往左、往下算，结果回到它上面；下半层一样。结果都在主干左边那一条竖线上；权重在结果左边、一样高，箭头从左往右。分头的块每个头是一片横着的板，往后叠。和这层一样的有 ${SAME.length} 层`,
    ],
    attn: [box(ATTN), '注意力这一半', SUB[spec.attnKind]],
    group: [box(GROUP), '投影这一组 · 头往后叠', '每个头一片横着的板，往后叠；权重的第 h 片正对结果的第 h 片（一样高、一样深）'],
    ffn: [box(FFN), '前馈这一半', SUB[spec.ffnKind]],
  };
  const LIST = { attn: ATTN, group: GROUP, ffn: FFN }[VIEW];
  const SHOWN = LIST ? new Set(LIST) : null;
  const pageCol = new THREE.Color(clearHexOf(currentTheme));
  const keepArrow = (a) => SHOWN.has(a.to) && (SHOWN.has(a.from) || (VIEW === 'ffn' && a.from === 'residual_mid'));
  if (SHOWN) {
    for (const b of WB) if (!SHOWN.has(b.id)) look.dimOne(b.id, 0.85);
    arrowBatch.syncDim(keepArrow, pageCol, 0.85);
  }

  const named = (id) => B[id] && (!SHOWN || SHOWN.has(id));
  const sh = (id) => `<i>[${B[id].t.shape.join(', ')}]</i>`;
  const sp = B.residual_out || B.residual_in;
  const spineX = (sp?.x1 ?? L.XS) + 2.2;
  const spineZ = sp?.z0 ?? 0;
  const right = (id, html, dx = 2.2) => {
    if (!named(id)) return;
    const b = B[id];
    return label(html, V(b.x1 + dx, (b.y0 + b.y1) / 2, b.z0), 'r', true);
  };
  const spineRight = (id, html, dx = 0, cls = 'r') => {
    if (!named(id)) return;
    const b = B[id];
    return label(html, V(Math.max(b.x1 + 2.2, spineX) + dx, (b.y0 + b.y1) / 2, spineZ), cls, true);
  };
  const leftT = (id, html, dx = 3.2, dy = 0) => {
    if (!named(id)) return;
    const b = B[id];
    return label(html, V(b.x0 - dx, (b.y0 + b.y1) / 2 + dy, 0), 'rr', true);
  };

  if (spec.mtp) {
    right('residual_in', '<b>MTP 层输入</b><br><i>[6 词, 4096] 单路</i>');
    right('residual_mid', '<b>注意力输出 → 加回残差</b><br><i>[6, 4096] 单路相加（无 mHC）</i>');
    right('residual_out', '<b>MTP 层输出 · 加回残差</b><br><i>[6 词, 4096] 单路</i>');
  } else {
    right('residual_in', '<b>本层输入</b><br><i>[6 词, 4 路, 4096]</i>');
    right('residual_mid', '<b>注意力输出 → 写回 4 路</b><br><i>[6, 4096] 经 post、comb 合入</i>');
    right('residual_out', '<b>本层输出 · 写回 4 路</b><br><i>[6 词, 4 路, 4096] · 读 post、comb</i>');
  }
  const mlaPad = spec.attnKind === 'mla' ? 14 : 0;
  for (const [id, n, dx, cls] of [
    ['collapsed_attn', '合成 1 路', mlaPad, 'r'],
    ['x_attn', 'RMSNorm', mlaPad, 'r'],
    ['coef_ffn', '<i>fn：4 路 → 24 个混合系数</i>', 0, 'r inner'],
    ['collapsed_ffn', '合成 1 路', 0, 'r inner'],
    ['x_ffn', 'RMSNorm', 0, 'r'],
  ]) {
    spineRight(id, n, dx, cls);
  }
  if (VIEW === 'attn' && named('attn_out')) {
    const b = B.attn_out;
    label('<b>注意力输出</b> <i>[6, 4096]</i>', V((b.x0 + b.x1) / 2, b.y0 - 2.4, 0), 'b', true);
  }
  if (named('ffn_out')) {
    const b = B.ffn_out;
    label('<b>前馈输出</b> <i>[6, 4096]</i>', V((b.x0 + b.x1) / 2, b.y0 - 2.6, 0), 'b', true);
  }
  leftT('base_attn', '<i>fn：4 路 → 24 个混合系数</i>', 2.6);
  for (const [id, n] of [
    ['W_g_a', '<b>输出门</b> <i>W_g_a → 128 → W_g_b →</i>'],
    ['W_q', '<b>Q</b> <i>W_q → Q → 短卷积 →</i>'],
    ['W_k', '<b>K</b> <i>W_k → K → 短卷积 →</i>'],
    ['W_v', '<b>V</b> <i>W_v → V → 短卷积 →</i>'],
    ['W_f_a', '<b>衰减门</b> <i>W_f_a → 128 → W_f_b →</i>'],
    ['W_b', '<b>β</b> <i>W_b →</i>'],
  ]) {
    leftT(id, n);
  }
  for (const [id, n] of [
    ['core_out', '<b>KDA 输出</b>'],
    ['o_normed', '门控归一化'],
  ]) {
    spineRight(id, n);
  }
  leftT('state', '<i>记忆 S：K V g β 逐词写进去，读出时乘 q</i>', 3.8);
  if (named('Q_conv')) spineRight('Q_conv', '<i>64 个头，每头一片，往后叠</i>');
  for (const g of look.elided) {
    if (named(g.b.id) && /^(Q|K|V|Q_conv|K_conv|V_conv|KV|g|gate)$/.test(g.b.id)) {
      label('⋯', V((g.b.x0 + g.b.x1) / 2, g.b.y1 + 0.6, (g.from + g.to) / 2), 'c');
    }
  }
  if (spec.attnKind === 'mla') {
    for (const [id, n] of [
      ['W_kv_a', '<b>K V</b> <i>W_kv_a → c_kv(512) → W_kv_b</i>'],
      ['W_iw', '<b>索引器 · 头权重</b> <i>W_iw → 32</i>'],
      ['W_cg', '<b>压缩门</b> <i>W_cg → 128 ↘</i>'],
      ['W_ik', '<b>索引器 K</b> <i>W_ik → LayerNorm → ape</i>'],
      ['W_q_a', '<b>Q</b> <i>W_q_a → 1536 → γ ↓</i>'],
    ]) {
      leftT(id, n);
    }
    if (named('KV')) label('<b>K | V</b> <i>64 头（主注意力缓存 c_kv；索引器另存组 K 与尾槽）</i>', V(spineX + 22, B.KV.y0 + 4, spineZ), 'r', true);
    for (const [id, n, dx] of [
      ['pool_k', '每 4 个词压成 1 个组 K', 0],
      ['iq', '<b>索引器 Q</b> <i>32 头 × 128</i>', 0],
      ['iscore', '每头对组 K 打分', 0],
      ['isum', '按头权重合成总分', 0],
      ['topk', '<b>挑中的词</b> <i>最多 2048 + 3</i>', 0],
      ['mask', '<b>因果与稀疏遮罩</b> <i>[6, 6]</i>', 22],
      ['Q', '<b>Q</b> <i>64 头 × 256</i>', 22],
      ['attn_w', '<b>注意力权重</b> <i>64 头 × 6 × 6</i>', 22],
      ['attn_o', '乘 V：每头 256', 18],
    ]) {
      spineRight(id, n, dx);
    }
  }
  leftT('W_o', `<b>W_o</b> ${sh('W_o')}`);
  let gateEntry = null;
  if (VIEW === 'layer') {
    leftT('W_up', '<b>W_up | W_gate</b><br><i>各 [12288, 4096]</i>', 3.2, 6.5);
    leftT('up_ffn', '<b>up | gate</b><br><i>各 [6, 12288]</i>', 3.2, 3.0);
  } else {
    leftT('W_up', '<b>W_up</b><br><i>[12288, 4096]</i>');
    if (named('W_gate')) {
      const b = B.W_gate;
      label('<b>W_gate</b> <i>[12288, 4096]</i>', V(b.x0, b.y1 + 2.6, b.z0), 'tl', true);
    }
    leftT('up_ffn', '<b>up</b> <i>[6, 12288]</i>');
    if (named('gate_ffn')) {
      const b = B.gate_ffn;
      label('<b>gate</b> <i>[6, 12288]</i>', V(b.x1 + 2.6, b.y0 + 0.6, 0), 'bl', true);
      gateEntry = labels.at(-1);
    }
  }
  leftT('h_ffn', '<b>限幅 SiLU(gate≤10) × up±10</b>', 3.2, VIEW === 'layer' ? -2.8 : 0);
  leftT('W_down', '<b>W_down</b><br><i>[4096, 12288]</i>', 3.2, VIEW === 'layer' ? -7.5 : 0);
  if (VIEW === 'layer') {
    leftT('W_s_up', '<b>共享专家 · 288 路由专家</b><br><i>共享 up|gate 各 [2048, 4096]<br>路由 gate|up [288, 4096, 4096]</i>');
  } else {
    leftT('W_s_up', '<b>共享专家</b><br><i>up | gate 各 [2048, 4096]</i>');
    if (named('W_gu')) {
      const b = B.W_gu;
      label('<b>288 个专家 gate | up</b><br><i>各 [4096, 4096]</i>', V(b.x0 - 12, b.y1 + 3.5, b.z0), 't', true);
    }
  }
  if (named('s_up')) label('<b>每词挑中的 8 份 gate | up</b><br><i>左二块：共享 up | gate</i>', V(B.s_up.x0 - 3.2, (B.s_up.y0 + B.s_up.y1) / 2, 0), 'rr inner', true);
  if (named('W_dn')) {
    const b = B.W_dn;
    label('<b>288 个专家 down</b><br><i>各 [4096, 2048]</i>', V(B.s_h.x1 + 0.6, (b.y0 + b.y1) / 2, 0), 'rr', true);
  }
  leftT('W_s_down', '<b>共享专家 down</b><br><i>[4096, 2048]</i>');
  if (named('s_h')) {
    label(
      VIEW === 'layer' ? '<b>共享 限幅 SiLU × up</b><br><i>gate≤10, up±10</i>' : '<b>限幅 SiLU(gate≤10) × up±10</b><br><i>左：共享 · 右：每词 8 份</i>',
      V(B.s_h.x0 - 3.6, (B.s_h.y0 + B.s_h.y1) / 2, 0),
      'rr',
      true,
    );
  }
  spineRight('e_out', '<b>× 8 个路由权重</b>');
  spineRight('routed', '<b>8 份相加</b>');
  leftT('s_out', '<b>共享专家输出</b>', 3.0);
  spineRight('logits', '<b>路由</b> <i>288 分数 → 挑 8 个</i>');

  const [fbox, tt, sub] = VIEWS[VIEW] || VIEWS.layer;
  title(tt, sub);
  fit(fbox, dir, VIEW === 'layer' ? 0.80 : 0.86, [0, 0]);
  const present = [...new Set(WB.map((b) => b.comp))];
  const lg = document.createElement('div');
  lg.id = 'legend';
  lg.innerHTML = `一个词一列（6 词示例）· 张量按真实比例绘制 · 同组深色为激活结果、浅色为常驻权重 · 悬停或点击张量看规格<br>${present
    .map(
      (k) =>
        `<span class="k" style="background:linear-gradient(135deg,${look.palette[k][0]} 52%,${look.palette[k][1]} 52%);border-color:${mix(look.palette[k][0], ACCENTS[k] || '#4a5852', 0.42)}"></span>${NAMES[k] || k}`,
    )
    .join('')}`;
  stageEl.append(lg);

  const v = document.createElement('div');
  v.id = 'views';
  v.innerHTML =
    `<div>层：${[
      [0, 'L00 KDA + 稠密'],
      [3, 'L03 MLA + MoE'],
      [4, 'L04 KDA + MoE'],
      [45, 'L45 MTP（单路）'],
    ]
      .map(([k, n]) => `<a class="${LI === k ? 'on' : ''}" href="#layer=${k}" data-layer="${k}">${n}</a>`)
      .join('')}</div>` +
    `<div>${[
      ['layer', '整层'],
      ['attn', '注意力'],
      ['group', '投影一组'],
      ['ffn', '前馈'],
    ]
      .map(([k, n]) => `<a class="${VIEW === k ? 'on' : ''}" href="#view=${k}" data-subview="${k}">${n}</a>`)
      .join('')}</div>` +
    `<div class="cross-views"><a href="#nav=arch" data-nav-view="arch">2D 架构图</a><a href="#nav=model" data-nav-view="model">整个模型</a></div>`;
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
      if (a.dataset.layer !== undefined) {
        onSubViewChange?.({ layerIdx: Number(a.dataset.layer), subView: 'layer' });
        return;
      }
      if (a.dataset.subview) {
        onSubViewChange?.({ layerIdx: LI, subView: a.dataset.subview });
      }
    },
    { signal },
  );
  stageEl.append(v);

  const _lodA = new THREE.Vector3();
  const _lodC = new THREE.Vector3();
  let lastFar = null;
  let lastGateNear = null;
  function lod() {
    camera.updateMatrixWorld();
    const t = controls.target;
    _lodA.copy(t).project(camera);
    _lodC.copy(t);
    _lodC.x += 100;
    _lodC.project(camera);
    const ppu = ((_lodC.x - _lodA.x) / 2) * W / 100;
    const nextFar = ppu < 1.05;
    if (nextFar !== lastFar) {
      stageEl.classList.toggle('far', nextFar);
      lastFar = nextFar;
    }
  }
  function syncDynamic() {
    camera.updateMatrixWorld();
    if (gateEntry && sp) {
      const b = B.gate_ffn;
      const pNear = V(b.x1 + 2.6, b.y0 + 0.6, 0).project(camera);
      const pSpine = V(sp.x0, b.y0 + 0.6, 0).project(camera);
      const gapPx = ((pSpine.x - pNear.x) / 2) * W;
      const lw = gateEntry.w > 0 ? gateEntry.w : gateEntry.el.offsetWidth || 96;
      const near = gapPx >= lw + 8;
      if (near !== lastGateNear) {
        gateEntry.el.classList.toggle('bl', near);
        gateEntry.el.classList.toggle('r', !near);
        lastGateNear = near;
      }
      if (near) gateEntry.p.set(b.x1 + 2.6, b.y0 + 0.6, 0);
      else gateEntry.p.set(spineX, (b.y0 + b.y1) / 2, spineZ);
    }
  }
  lod();
  syncDynamic();
  settle(() => true, () => { lod(); syncDynamic(); });

  const tipEl = document.createElement('div');
  tipEl.id = 'tensor-tip';
  tipEl.hidden = true;
  stageEl.append(tipEl);
  const stepByTensor = new Map();
  for (const s of spec.steps) for (const id of [...s.writes, ...s.params]) if (!stepByTensor.has(id)) stepByTensor.set(id, s);
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const hitBox = new THREE.Box3();
  const hitPt = new THREE.Vector3();
  let activeHoverId = null;
  let lockedId = null;
  let downXY = null;
  const pickBlock = (ev) => {
    const r = renderer.domElement.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) return null;
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    camera.updateMatrixWorld();
    raycaster.setFromCamera(ndc, camera);
    let best = null;
    let bestDist = Infinity;
    for (let i = 0; i < WB.length; i++) {
      const b = WB[i];
      if (SHOWN && !SHOWN.has(b.id)) continue;
      hitBox.min.set(b.x0, b.y0, b.z0);
      hitBox.max.set(b.x1, b.y1, b.z1);
      if (raycaster.ray.intersectBox(hitBox, hitPt)) {
        const d = raycaster.ray.origin.distanceToSquared(hitPt);
        if (d < bestDist) {
          bestDist = d;
          best = b;
        }
      }
    }
    return best;
  };
  const LAYER_UI_HIDE_IDS = ['title', 'legend', 'views', 'tensor-tip'];
  let frameRequest = 0;
  let disposed = false;
  let firstFrameFired = false;
  function renderFrame() {
    syncPerspectiveClipPlanes(camera, controls.target, all);
    lod();
    syncDynamic();
    viewApi.frameLabels({ hideIds: LAYER_UI_HIDE_IDS });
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
  const showBlockTip = (b) => {
    const prev = activeHoverId;
    activeHoverId = b ? b.id : null;
    if (prev && prev !== activeHoverId) look.focus(prev, null, 0);
    if (!b) {
      tipEl.hidden = true;
      if (prev) frame();
      return;
    }
    look.focus(b.id, [[0, 0, 0], b.div], 0);
    const t = b.t;
    const st = stepByTensor.get(b.id);
    const isCache = b.kind === 'state' || b.id === 'c_kv' || b.id === 'pool_k';
    const role = t.routed ? ['路由专家权重池 (288 选 8)', 'wt'] : isCache ? ['推理跨步缓存', 'cache'] : b.kind === 'weight' ? ['常驻权重', 'wt'] : ['流动激活', ''];
    const axisDesc = t.deck ? { head: `${t.deck.n} 头`, expert: `${t.deck.n} 路由专家`, stream: `${t.deck.n} 路残差`, pick: `每词挑 ${t.deck.n} 专家` }[t.deck.kind] || '' : '';
    const note = [t.note, st?.title, st?.merged].filter(Boolean).join(' · ');
    tipEl.style.borderLeftColor = ACCENTS[b.comp] || '#E04F26';
    tipEl.innerHTML =
      `<div class="tt-hd"><span class="tt-role ${role[1]}">${role[0]}</span><span class="tt-name">${escHtml(t.name)}</span>${t.code ? `<span class="tt-code">${escHtml(t.code)}</span>` : ''}</div>` +
      `<div class="tt-dim">形状 [${t.shape.join(', ')}]${axisDesc ? ` · ${axisDesc}` : ''}${t.rows?.unit === 'token' ? ' · 6 词示例' : ''}</div>` +
      (note ? `<div class="tt-note">${escHtml(note)}</div>` : '');
    tipEl.hidden = false;
    frame();
  };
  renderer.domElement.addEventListener('pointermove', (ev) => { if (lockedId || ev.buttons) return; const b = pickBlock(ev); if ((b?.id || null) !== activeHoverId) showBlockTip(b); }, { signal });
  renderer.domElement.addEventListener('pointerdown', (ev) => { downXY = [ev.clientX, ev.clientY]; }, { signal });
  renderer.domElement.addEventListener('pointerup', (ev) => { if (!downXY || Math.hypot(ev.clientX - downXY[0], ev.clientY - downXY[1]) > 5) return; const b = pickBlock(ev); if (b && lockedId !== b.id) { lockedId = b.id; showBlockTip(b); } else { lockedId = null; showBlockTip(null); } }, { signal });
  renderer.domElement.addEventListener('pointerleave', () => { if (!lockedId && activeHoverId) showBlockTip(null); }, { signal });

  const onVisibility = () => {
    if (document.hidden && frameRequest) {
      cancelAnimationFrame(frameRequest);
      frameRequest = 0;
    } else if (!document.hidden) frame();
  };
  controls.addEventListener('change', frame);
  document.addEventListener('visibilitychange', onVisibility, { signal });

  const ro = new ResizeObserver((entries) => {
    if (disposed) return;
    const r = entries[0]?.contentRect || stageEl.getBoundingClientRect();
    const nw = Math.max(120, Math.round(r.width || 0));
    const nh = Math.max(120, Math.round(r.height || 0));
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
    settle(() => true, () => { lod(); syncDynamic(); });
    frame();
  });
  ro.observe(stageEl);

  document.fonts?.ready.then(() => {
    if (!disposed) {
      viewApi.invalidate();
      frame();
    }
  });
  frame();

  return {
    setTheme(nextTheme) {
      if (disposed) return;
      const normalized = nextTheme === 'basalt' ? 'basalt' : 'porcelain';
      if (normalized === currentTheme) return;
      currentTheme = normalized;
      const clearHex = clearHexOf(currentTheme);
      renderer.setClearColor(clearHex, 1);
      scene.background?.set(clearHex);
      pageCol.set(clearHex);
      look.setPage(uPageHexOf(currentTheme));
      if (SHOWN) arrowBatch.syncDim(keepArrow, pageCol, 0.85);
      frame();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (frameRequest) {
        cancelAnimationFrame(frameRequest);
        frameRequest = 0;
      }
      ac.abort();
      ro.disconnect();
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
