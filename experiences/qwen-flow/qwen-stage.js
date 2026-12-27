// Three.js WebGL 3D stage & GLM-class step-by-step visual computation lens for Qwen3-8B & Qwen3-30B-A3B.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { ACCENTS, PALETTES, arrowColor, mix } from '../glm-flow/flow-colors.js';
import { makeFlowLook } from '../glm-flow/flow-look.js';
import { makeView } from '../glm-flow/truth-view.js';
import { layoutQwenLayer, layoutQwenModel, ptWorld, toWorld } from './qwen-layout.js';
import { QWEN_MODELS, QWEN_SEGMENTS, QWEN_TOKENS, getQwenVariant, segComp } from './qwen-spec.js';
import { RAW_6X6, SUM_REVEAL_U, getStepVisual } from './qwen-trace.js';

// Dedicated neutral architectural slate tone for folded Transformer layer containers (L01..L35 / L01..L47),
// strictly distinct from L00's Botanical Moss-Sage green (`dense` = SwiGLU) and Ochre (`expert` = MoE).
const LAYER_PALETTE = ['#b5bcc4', '#c5cbd3'];
const LAYER_ACCENT = '#52606d';
const STAGE_ACCENTS = { ...ACCENTS, layer: LAYER_ACCENT };

const PORCELAIN_CLEAR_HEX = '#F7F6F2';
const BASALT_CLEAR_HEX = '#0F1117';
const BASALT_UPAGE_HEX = '#161A23';
const srgbVec = (hex) =>
  new THREE.Vector3(...[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255));
const DEFAULT_DIR = new THREE.Vector3(0.32, 0.24, 0.92).normalize();
const SVGNS = 'http://www.w3.org/2000/svg';
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const ease = (v) => {
  const x = clamp01(v);
  return x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2;
};
const onCard = (hex) => {
  const k = new THREE.Color(hex);
  const hsl = {};
  k.getHSL(hsl);
  if (hsl.l > 0.85) k.lerp(new THREE.Color(0x4a5852), 0.26);
  return `#${k.getHexString()}`;
};
const deep = (hex) => `#${new THREE.Color(hex).lerp(new THREE.Color(0x1b2421), 0.42).getHexString()}`;
const liftBasalt = (hex) => `#${new THREE.Color(hex).lerp(new THREE.Color(0xeae7df), 0.34).getHexString()}`;
const overArea = (a, b) =>
  Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) *
  Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
const rectGap = (a, b) => {
  const dx = Math.max(0, a[0] - b[2], b[0] - a[2]);
  const dy = Math.max(0, a[1] - b[3], b[1] - a[3]);
  return Math.hypot(dx, dy);
};
const ptInBox = ([x, y], [l, t, r, d]) => x > l && x < r && y > t && y < d;
const segHitsBox = ([ax, ay], [bx, by], [x0, y0, x1, y1]) => {
  if ((ax <= x0 && bx <= x0) || (ax >= x1 && bx >= x1) || (ay <= y0 && by <= y0) || (ay >= y1 && by >= y1)) return false;
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dy = by - ay;
  if (Math.abs(dx) < 1e-6) {
    if (ax <= x0 || ax >= x1) return false;
  } else {
    let r0 = (x0 - ax) / dx;
    let r1 = (x1 - ax) / dx;
    if (r0 > r1) [r0, r1] = [r1, r0];
    t0 = Math.max(t0, r0);
    t1 = Math.min(t1, r1);
    if (t0 >= t1 - 1e-4) return false;
  }
  if (Math.abs(dy) < 1e-6) {
    if (ay <= y0 || ay >= y1) return false;
  } else {
    let r0 = (y0 - ay) / dy;
    let r1 = (y1 - ay) / dy;
    if (r0 > r1) [r0, r1] = [r1, r0];
    t0 = Math.max(t0, r0);
    t1 = Math.min(t1, r1);
    if (t0 >= t1 - 1e-4) return false;
  }
  return t0 < t1 - 1e-4;
};

function buildSceneData(mode, variant) {
  if (mode === 'layer') {
    const raw = layoutQwenLayer(variant);
    const blocks = raw.blocks.map(toWorld);
    const arrows = raw.arrows.map((a) => ({ ...a, pts: a.pts.map(ptWorld) }));
    const B = Object.fromEntries(blocks.map((b) => [b.id, b]));
    const boxOf = (list) => ({
      x0: Math.min(...list.map((b) => b.x0)),
      x1: Math.max(...list.map((b) => b.x1)),
      y0: Math.min(...list.map((b) => b.y0)),
      y1: Math.max(...list.map((b) => b.y1)),
      z0: Math.min(...list.map((b) => b.z0)),
      z1: Math.max(...list.map((b) => b.z1)),
    });
    const bounds = boxOf(blocks);
    return {
      blocks,
      arrows,
      B,
      bounds,
      stackIds: [],
      variant: raw.variant,
      spec: raw.spec,
      groupBoxes: {
        whole: bounds,
        attn: boxOf(blocks.filter((b) => b.group === 'attn')),
        ffn: boxOf(blocks.filter((b) => b.group === 'ffn')),
      },
    };
  }
  return layoutQwenModel(variant);
}

function labelSpecFor(b, mode, dataB = null, majorOnly = true, activeSegN = -1) {
  const cx = (b.x0 + b.x1) * 0.5;
  const cy = (b.y0 + b.y1) * 0.5;
  if (b.id === 'token_ids') {
    return activeSegN === 1
      ? { x: b.x0 - 3.4, y: cy, z: 0.4, cls: 'rr' }
      : { x: cx, y: b.y1 + 2.8, z: 0.4, cls: 't' };
  }
  if (b.id === 'W_embed') {
    return majorOnly
      ? { x: b.x0 - 2.4, y: cy, z: 0.4, cls: 'rr' }
      : { x: b.x0, y: b.y1 + 3.0, z: 0.4, cls: 'tl' };
  }
  if (b.id === 'embed_out') return { x: cx, y: b.y0 - 2.6, z: 0.4, cls: 'b' };
  if (b.id === 'layer_stack') return { x: b.x0 - 2.0, y: b.y1 + 9.2, z: 0.4, cls: 'tl' };
  if (b.id === 'layer_stack_11') return { x: b.x0, y: b.y0 - 3.4, z: 0.4, cls: 'bl' };
  if (b.id.startsWith('layer_stack_')) return { x: b.x1 + 3.0, y: cy, z: 0.4, cls: 'r' };
  if (b.id === 'W_lm_head') {
    const outRight = (dataB?.final_norm?.x1 ?? b.x1) + 3.4;
    return majorOnly
      ? { x: outRight, y: cy, z: 0.4, cls: 'r' }
      : { x: cx - 1.5, y: b.y1 + 3.0, z: 0.4, cls: 't' };
  }
  if (b.id === 'gamma_final') {
    return majorOnly
      ? { x: cx, y: b.y1 + 2.4, z: 0.4, cls: 't' }
      : { x: b.x0 - 2.8, y: cy, z: 0.4, cls: 'rr' };
  }
  if (b.id === 'final_norm') {
    const outRight = (dataB?.final_norm?.x1 ?? b.x1) + 3.4;
    return majorOnly
      ? { x: outRight, y: cy, z: 0.4, cls: 'r' }
      : { x: cx, y: b.y1 + 3.2, z: 0.4, cls: 't' };
  }
  if (b.id === 'logits') {
    const outRight = (dataB?.final_norm?.x1 ?? b.x1) + 3.4;
    if (majorOnly) return { x: outRight, y: cy, z: 0.4, cls: 'r' };
    return activeSegN === 16
      ? { x: cx, y: b.y1 + 3.2, z: 0.4, cls: 't' }
      : { x: cx, y: b.y0 - 3.0, z: 0.4, cls: 'b' };
  }
  if (b.id === 'probs_next') {
    const outRight = (dataB?.final_norm?.x1 ?? b.x1) + 3.4;
    return majorOnly
      ? { x: outRight, y: cy, z: 0.4, cls: 'r' }
      : { x: cx, y: b.y0 - 3.0, z: 0.4, cls: 'b' };
  }
  if (b.id === 'residual_in' && activeSegN === 2) return { x: b.x1 + 1.0, y: b.y0 - 2.8, z: 0.4, cls: 'br' };
  if (b.id === 'residual_out' && activeSegN === 14) return { x: b.x0 - 3.2, y: cy, z: 0.4, cls: 'rr' };
  if (b.id === 'residual_in' || b.id === 'residual_mid' || b.id === 'residual_out') return { x: b.x1 + 3.4, y: cy, z: 0.4, cls: 'r' };
  if (b.id === 'x_attn' && activeSegN === 4) return { x: b.x1 + 1.5, y: b.y1 + 2.8, z: 0.4, cls: 'tr' };
  if (b.id === 'x_ffn' && activeSegN === 12) return { x: b.x1 + 2.0, y: b.y1 + 16.0, z: 0.4, cls: 'tr' };
  if (b.id === 'x_attn' || b.id === 'x_ffn') return { x: cx, y: b.y1 + 2.6, z: 0.4, cls: 't' };
  if (b.id === 'gamma_attn' || b.id === 'gamma_ffn') return { x: cx, y: b.y0 - 2.4, z: 0.4, cls: 'b' };
  if (b.id === 'q_norm' || b.id === 'k_norm') return { x: cx, y: b.y0 - 2.2, z: 0.4, cls: 'b' };
  if (b.id === 'W_q' || b.id === 'W_k' || b.id === 'W_v') return { x: cx, y: b.y1 + 2.4, z: b.z0 * 0.25, cls: 't' };
  if (b.id === 'Q') {
    return majorOnly
      ? { x: (dataB?.W_q?.x0 ?? b.x0) - 25.0, y: cy, z: 0.4, cls: 'rr' }
      : { x: cx, y: b.y0 - 2.8, z: 0.4, cls: 'b' };
  }
  if (b.id === 'K' || b.id === 'V') return { x: cx, y: b.y0 - 2.6, z: 0.4, cls: 'b' };
  if (b.id === 'Q_norm' || b.id === 'K_norm') return { x: cx, y: b.y1 + 2.8, z: b.z0 * 0.3, cls: 't' };
  if (b.id === 'Q_rope' || b.id === 'K_rope') {
    return mode === 'layer'
      ? { x: b.x1 + 3.2, y: cy, z: 0.4, cls: 'r' }
      : { x: cx, y: b.y0 - 2.6, z: 0.4, cls: 'b' };
  }
  if (b.id === 'W_o' || b.id === 'W_down' || b.id === 'W_moe_down') return { x: b.x0 - 2.6, y: cy, z: 0.4, cls: 'rr' };
  if (b.id === 'moe_down') return { x: cx + 3.0, y: b.y1 + 16.5, z: 0.4, cls: 't' };
  if (b.id === 'attn_out' || b.id === 'ffn_out') return { x: cx, y: b.y0 - 2.6, z: 0.4, cls: 'b' };
  if (b.id === 'W_gate' || b.id === 'W_up' || b.id === 'W_router' || b.id === 'W_moe_gu') {
    return { x: cx, y: b.y1 + 2.4, z: b.z0 * 0.2, cls: 't' };
  }
  if (b.id === 'up_ffn' || b.id === 'h_ffn' || b.id === 'moe_gu' || b.id === 'moe_h') {
    return { x: b.x0 - 2.6, y: cy, z: 0.4, cls: 'rr' };
  }
  if (b.id === 'gate_ffn') return { x: b.x1 + 2.8, y: cy, z: 0.4, cls: 'r' };
  if (b.id === 'router_logits' || b.id === 'topk_idx' || b.id === 'topk_prob') {
    return { x: b.x1 + 6.0, y: cy, z: 0.4, cls: 'r' };
  }
  if (b.id === 'kv_cache') {
    return activeSegN === 8 || activeSegN === 9
      ? { x: b.x1 + 3.0, y: b.y1 + 4.2, z: 0.4, cls: 'tr' }
      : { x: b.x0 - 4.2, y: cy, z: 0.4, cls: 'rr' };
  }
  if (b.id === 'attn_scores') {
    return activeSegN === 8
      ? { x: b.x1 + 3.0, y: b.y0 - 3.2, z: 0.4, cls: 'br' }
      : { x: cx, y: b.y1 + 2.4, z: 0.4, cls: 't' };
  }
  if (b.id === 'attn_pv') return { x: cx, y: b.y0 - 2.8, z: 0.4, cls: 'b' };
  return { x: cx, y: b.y1 + 2.2, z: 0.4, cls: 't' };
}

function sampleArrowPolyline3D(pts, z, cornerRadius = 2.2) {
  if (!pts || pts.length < 2) return { pts: [], cum: [0], len: 0, z };
  const path = [[pts[0][0], pts[0][1]]];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1];
    const c = pts[i];
    const n = pts[i + 1];
    const dax = c[0] - a[0];
    const day = c[1] - a[1];
    const dnx = n[0] - c[0];
    const dny = n[1] - c[1];
    const la = Math.hypot(dax, day) || 1;
    const ln = Math.hypot(dnx, dny) || 1;
    const rr = Math.min(cornerRadius, la * 0.5, ln * 0.5);
    const p0x = c[0] - (dax / la) * rr;
    const p0y = c[1] - (day / la) * rr;
    const p1x = c[0] + (dnx / ln) * rr;
    const p1y = c[1] + (dny / ln) * rr;
    for (let k = 0; k <= 12; k++) {
      const t = k / 12;
      const u = 1 - t;
      path.push([
        u * u * p0x + 2 * u * t * c[0] + t * t * p1x,
        u * u * p0y + 2 * u * t * c[1] + t * t * p1y,
      ]);
    }
  }
  path.push([pts[pts.length - 1][0], pts[pts.length - 1][1]]);
  const cum = [0];
  let len = 0;
  for (let i = 1; i < path.length; i++) {
    len += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
    cum.push(len);
  }
  return { pts: path, cum, len, z };
}

function evalPolyline3D(poly, frac) {
  if (!poly || poly.pts.length < 2 || poly.len <= 1e-4) return null;
  const s = clamp01(frac) * poly.len;
  const { pts, cum, z } = poly;
  if (s <= 0) {
    const dx = pts[1][0] - pts[0][0];
    const dy = pts[1][1] - pts[0][1];
    return { x: pts[0][0], y: pts[0][1], z, ang: Math.atan2(dy, dx) };
  }
  if (s >= poly.len) {
    const n = pts.length;
    const dx = pts[n - 1][0] - pts[n - 2][0];
    const dy = pts[n - 1][1] - pts[n - 2][1];
    return { x: pts[n - 1][0], y: pts[n - 1][1], z, ang: Math.atan2(dy, dx) };
  }
  for (let i = 1; i < pts.length; i++) {
    if (cum[i] >= s) {
      const seg = Math.max(1e-5, cum[i] - cum[i - 1]);
      const t = (s - cum[i - 1]) / seg;
      const dx = pts[i][0] - pts[i - 1][0];
      const dy = pts[i][1] - pts[i - 1][1];
      return {
        x: pts[i - 1][0] + dx * t,
        y: pts[i - 1][1] + dy * t,
        z,
        ang: Math.atan2(dy, dx),
      };
    }
  }
  return null;
}

const beatsForSeg = (seg, variant) => (variant === '30b-a3b' && seg?.beats30b ? seg.beats30b : seg?.beats || []);

export function parseQwenStageStep(raw) {
  const text = typeof raw === 'number' ? String(raw) : String(raw ?? '').trim();
  if (!text || !/^\d+$/.test(text)) return 0;
  const n = Number(text);
  return Number.isInteger(n) && n >= 1 && n <= QWEN_SEGMENTS.length ? n : 0;
}

export function mountQwenStage({
  host,
  mode = 'model',
  variant: rawVariant = '8b',
  theme: rawTheme = 'porcelain',
  siteMode = true,
  initialStep = 0,
  onVariantChange,
  onReload,
  onFirstFrame,
}) {
  const variant = getQwenVariant(rawVariant);
  const spec = QWEN_MODELS[variant];
  const data = buildSceneData(mode, variant);
  let currentTheme = rawTheme === 'basalt' ? 'basalt' : 'porcelain';
  const pageCol = new THREE.Color(currentTheme === 'basalt' ? BASALT_CLEAR_HEX : PORCELAIN_CLEAR_HEX);
  const ac = new AbortController();
  const { signal } = ac;
  host.innerHTML = '';

  const rect0 = host.getBoundingClientRect();
  let W = Math.max(320, Math.round(rect0.width || window.innerWidth));
  let H = Math.max(240, Math.round(rect0.height || window.innerHeight));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  const syncResponsiveClasses = () => {
    host.classList.toggle('short', H < 500);
    host.classList.toggle('narrow', W < 700);
  };
  syncResponsiveClasses();

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(dpr);
  renderer.setSize(W, H, false);
  renderer.setClearColor(currentTheme === 'basalt' ? BASALT_CLEAR_HEX : PORCELAIN_CLEAR_HEX, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  host.append(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(currentTheme === 'basalt' ? BASALT_CLEAR_HEX : PORCELAIN_CLEAR_HEX);
  const camera = new THREE.PerspectiveCamera(34, W / H, 0.5, 4500);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.maxPolarAngle = Math.PI * 0.85;
  controls.minPolarAngle = Math.PI * 0.12;
  controls.minDistance = 24;
  controls.maxDistance = 1600;

  const look = makeFlowLook({ px: dpr, pal: 'user', minPx: 1.5, viewH: H, slabs: 'gap', lines: 'band', prism: true });
  look.palette.layer = [...LAYER_PALETTE];
  const batchMeshes = look.addBlockBatch(scene, data.blocks);
  // Suppress matrix cell-noise on folded layer containers (`kind: 'layer'`) and apply dedicated slate rim accent
  const staticTex = batchMeshes[0]?.material?.uniforms?.uStaticTex?.value;
  if (staticTex?.image?.data) {
    const sArr = staticTex.image.data;
    const accRgb = [1, 3, 5].map((k) => Number.parseInt(LAYER_ACCENT.slice(k, k + 2), 16) / 255);
    for (let bi = 0; bi < data.blocks.length; bi++) {
      if (data.blocks[bi].kind !== 'layer') continue;
      const base = bi * 32;
      sArr[base + 7] = 0; // uNoise = 0 -> smooth architectural container, not a 32x32 matrix checkerboard
      sArr[base + 12] = accRgb[0];
      sArr[base + 13] = accRgb[1];
      sArr[base + 14] = accRgb[2];
    }
    staticTex.needsUpdate = true;
  }
  const P = { ...PALETTES.user, layer: [...LAYER_PALETTE] };

  const arrowMidZ = (a) => {
    const ends = [data.B[a.from], data.B[a.to]].filter(Boolean);
    if (!ends.length) return -1.4;
    return -Math.min(2.0, ...ends.map((b) => (b.z1 - b.z0) * 0.45));
  };
  const arrowDefs = data.arrows.map((a) => {
    const mz = arrowMidZ(a);
    return {
      pts: a.pts,
      color: arrowColor(P[a.comp]?.[0] || P.resid[0], a.comp),
      w: a.w || 2.1,
      z: mz,
      head: a.head !== false,
      r: 2.2,
      meta: { from: a.from, to: a.to, comp: a.comp, pts: a.pts, z: mz },
    };
  });
  const arrowPathByPair = new Map();
  for (const ad of arrowDefs) {
    const key = `${ad.meta.from}->${ad.meta.to}`;
    if (!arrowPathByPair.has(key)) {
      arrowPathByPair.set(key, {
        ...sampleArrowPolyline3D(ad.pts, ad.z + 0.35, ad.r),
        comp: ad.meta.comp,
        w: ad.w,
      });
    }
  }
  const arrowBatch = look.addArrowBatch(scene, arrowDefs);
  const view = makeView({ host, W, H, camera, controls });

  const modeLabel = mode === 'layer' ? '单层结构 (L00)' : mode === 'play' ? '计算演示舞台' : '整模型三维结构';
  view.title(`<b>${spec.name}</b> · ${modeLabel}`, spec.tagline);

  const viewsEl = document.createElement('div');
  viewsEl.id = 'views';
  const camBtns = mode === 'layer'
    ? `<button type="button" class="vbtn on" data-cam="whole">整层</button><button type="button" class="vbtn" data-cam="attn">注意力</button><button type="button" class="vbtn" data-cam="ffn">前馈</button><button type="button" class="vbtn" data-cam="reset">复位视角</button>`
    : `<button type="button" class="vbtn on" data-cam="whole">整模型</button><button type="button" class="vbtn" data-cam="input">输入词表</button><button type="button" class="vbtn" data-cam="attn">L00 注意力</button><button type="button" class="vbtn" data-cam="ffn">L00 前馈</button><button type="button" class="vbtn" data-cam="output">末层输出</button><button type="button" class="vbtn" data-cam="reset">复位视角</button>`;
  const variantRowHtml = siteMode
    ? ''
    : `<div class="q-variant-row">
      <button type="button" class="vbtn ${variant === '8b' ? 'on' : ''}" data-variant="8b">8B Dense</button>
      <button type="button" class="vbtn ${variant === '30b-a3b' ? 'on' : ''}" data-variant="30b-a3b">30B-A3B MoE</button>
    </div>`;
  viewsEl.innerHTML = `${variantRowHtml}<div>${camBtns}</div>`;
  host.append(viewsEl);

  const legendEl = document.createElement('div');
  legendEl.id = 'legend';
  const layerLegendItem =
    mode !== 'layer' ? [['layer', `同构折叠层 (L01–L${spec.numLayers - 1}，每层含Attn+FFN)`]] : [];
  const legItems =
    spec.ffnKind === 'moe'
      ? [
          ['embed', '词表/LM Head'],
          ['resid', '单路残差'],
          ['norm', 'RMSNorm/QK-Norm'],
          ['attn', 'GQA 8:1/RoPE/KV'],
          ['router', '128选8 Softmax路由'],
          ['expert', '激活专家(0共享)'],
          ...layerLegendItem,
        ]
      : [
          ['embed', '词表/LM Head'],
          ['resid', '单路残差'],
          ['norm', 'RMSNorm/QK-Norm'],
          ['attn', 'GQA 4:1/RoPE/KV'],
          ['dense', 'SwiGLU 稠密前馈'],
          ...layerLegendItem,
        ];
  legendEl.innerHTML =
    `<h1>${spec.name}</h1><span class="leg-rule">主干按列(1词1列)、前馈/路由按行 · 同色深浅区分激活与权重 · 中性灰块为完整同构层容器</span>` +
    legItems.map(([k, n]) => `<span class="k" style="background:linear-gradient(135deg,${P[k][0]} 52%,${P[k][1]} 52%)"></span>${n}`).join('') +
    ` <span style="margin-left:10px;color:var(--ink-secondary,#4E555E)">KV Cache: ${spec.kvKiBPerTokenTotal} KiB/tok (${spec.kvKiBPerTokenTotal} KiB/词)</span>`;
  host.append(legendEl);

  const MAJOR_IDS = mode === 'layer'
    ? new Set(['residual_in', 'x_attn', 'Q', 'kv_cache', 'residual_mid', 'h_ffn', 'W_moe_gu', 'residual_out'])
    : new Set(['token_ids', 'W_embed', 'Q', 'kv_cache', 'h_ffn', 'W_moe_gu', 'layer_stack', 'layer_stack_11', 'final_norm', 'W_lm_head', 'probs_next']);
  const DETAIL_IDS = new Set([
    'token_ids', 'W_embed', 'embed_out', 'residual_in', 'gamma_attn', 'x_attn',
    'W_q', 'Q', 'q_norm', 'Q_norm', 'Q_rope', 'W_k', 'K', 'k_norm', 'K_norm', 'K_rope', 'W_v', 'V',
    'kv_cache', 'attn_scores', 'attn_pv', 'W_o', 'attn_out', 'residual_mid',
    'gamma_ffn', 'x_ffn', 'W_gate', 'W_up', 'gate_ffn', 'up_ffn', 'h_ffn', 'W_down',
    'W_router', 'router_logits', 'topk_idx', 'topk_prob', 'W_moe_gu', 'moe_gu', 'moe_h', 'W_moe_down', 'moe_down',
    'ffn_out', 'residual_out', 'layer_stack', 'layer_stack_11',
    'gamma_final', 'final_norm', 'W_lm_head', 'logits', 'probs_next',
  ]);

  const labelEntries = [];
  const elidedEntries = [];
  for (const b of data.blocks) {
    if (b.elided) {
      const shortTag = b.elided.includes('151,936')
        ? '151,936词'
        : b.elided.includes('24/128')
          ? '24/128片'
          : b.elided.includes('同构折叠')
            ? `同构折叠 L02–L${spec.numLayers - 2}`
            : '省略层';
      const ep = view.V((b.x0 + b.x1) * 0.5, (b.y0 + b.y1) * 0.5, 0.6);
      const eel = view.label(`<span class="elide-pill" title="${b.elided}">⋯ <i>${shortTag}</i></span>`, ep, 'c trunc', true);
      elidedEntries.push({ id: b.id, group: b.group, el: eel });
    }
    if (!DETAIL_IDS.has(b.id) && !b.id.startsWith('layer_stack_')) continue;
    const sp = labelSpecFor(b, mode, data.B, true);
    const hintHtml = b.dimHint ? `<em class="dim-hint">${b.dimHint}</em>` : '';
    const isMidStack = b.id.startsWith('layer_stack_') && !DETAIL_IDS.has(b.id);
    const labelHtml = isMidStack
      ? `<b>${b.label}</b>`
      : `<b>${b.label}</b> <i>${b.shapeText}</i>${hintHtml}`;
    const pVec = view.V(sp.x, sp.y, sp.z);
    const el = view.label(labelHtml, pVec, sp.cls, false);
    labelEntries.push({ id: b.id, b, group: b.group, major: MAJOR_IDS.has(b.id), midStack: isMidStack, pVec, anchorCls: sp.cls, el });
  }

  // Stage-scoped anti-flicker & hierarchy styles: dashed 1.85px expansion leaders vs solid 2.5px write-back arrow, stable sum height
  const stageStyleEl = document.createElement('style');
  stageStyleEl.textContent = `
    .dotlines path.dl.w,.dotlines path.dl.x{stroke-width:1.85;stroke-dasharray:5.5 3.5}
    .dotlines path.dl-halo{stroke-width:4.4}
    .dotlines path.dl.o{stroke-width:2.5;stroke-dasharray:none}
    .dotlines path.dl-halo.o{stroke-width:5.4}
    .dot-cell.badge{z-index:9;box-shadow:0 2px 7px rgba(17,19,21,.15)}
    .q-col-tok{z-index:6;box-shadow:0 1px 4px rgba(17,19,21,.08)}
    #stage:not(.short):not(.micro) .dot-shape.all,
    #stage:not(.short):not(.micro) .dot-shape.one{min-height:34px}
    .dc-ellipsis{min-height:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .dc-sum{min-height:40px;display:flex;align-items:center;flex-wrap:wrap;gap:0 3px}
    #stage.short .dc-sum{min-height:28px}
  `;
  host.append(stageStyleEl);

  // 3D pooled overlay meshes: active MoE expert slab highlight frames + exact single-cell landing markers + 3D connector packets
  const highlightGroup = new THREE.Group();
  scene.add(highlightGroup);
  const hlUnitGeo = new THREE.BoxGeometry(1, 1, 1);
  const hlEdgeGeo = new THREE.EdgesGeometry(hlUnitGeo);
  const ownedHlMaterials = [];
  const mkHighlightBox = (fillOpacity, edgeOpacity, orderBase = 6) => {
    const fillMat = new THREE.MeshBasicMaterial({
      color: '#E04F26',
      transparent: true,
      opacity: fillOpacity,
      depthWrite: false,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const edgeMat = new THREE.LineBasicMaterial({
      color: '#E04F26',
      transparent: true,
      opacity: edgeOpacity,
      toneMapped: false,
    });
    ownedHlMaterials.push(fillMat, edgeMat);
    const mesh = new THREE.Mesh(hlUnitGeo, fillMat);
    const edges = new THREE.LineSegments(hlEdgeGeo, edgeMat);
    mesh.add(edges);
    mesh.visible = false;
    mesh.renderOrder = orderBase;
    edges.renderOrder = orderBase + 1;
    highlightGroup.add(mesh);
    return { mesh, edges, fillMat, edgeMat };
  };
  const expertHighlightPool = Array.from({ length: 16 }, () => mkHighlightBox(0.24, 0.94, 6));
  const singleCellPool = Array.from({ length: 16 }, () => mkHighlightBox(0.92, 0.96, 6));
  const arrowPacketPool = Array.from({ length: 8 }, () => mkHighlightBox(0.9, 0.98, 8));
  const hideAll3DHighlights = () => {
    for (const h of expertHighlightPool) h.mesh.visible = false;
    for (const h of singleCellPool) h.mesh.visible = false;
    for (const h of arrowPacketPool) {
      h.mesh.visible = false;
      h.mesh.rotation.z = 0;
    }
  };

  // GLM-class Computation Lens Layer (.dotlayer): curved Bezier stems (lw/lx/lo), pins, runners, reticle, dims, #dotcard & #dotpill
  const dotlayer = document.createElement('div');
  dotlayer.className = 'dotlayer';
  const svg = document.createElementNS(SVGNS, 'svg');
  svg.setAttribute('class', 'dotlines');
  svg.innerHTML = `<defs><marker id="dotarrow" viewBox="0 0 10 10" refX="8.2" refY="5" markerWidth="6.4" markerHeight="6.4" orient="auto"><path id="dotarrow-path" d="M1.2 1.6 L8.8 5 L1.2 8.4 L2.6 5 Z" fill="#24352f" stroke="rgba(252,252,250,.94)" stroke-width="1.2" stroke-linejoin="round" paint-order="stroke"/></marker></defs>`;
  const haloGrp = document.createElementNS(SVGNS, 'g');
  const lineGrp = document.createElementNS(SVGNS, 'g');
  svg.append(haloGrp, lineGrp);
  dotlayer.append(svg);

  const makeLine = (cls, withHalo = true) => {
    const p = document.createElementNS(SVGNS, 'path');
    p.setAttribute('class', cls);
    lineGrp.append(p);
    if (withHalo) {
      const h = document.createElementNS(SVGNS, 'path');
      h.setAttribute('class', `dl-halo${cls.includes(' o') ? ' o' : ''}`);
      haloGrp.append(h);
      p._halo = h;
    }
    p._pts = [];
    p._cum = [0];
    p._len = 0;
    return p;
  };
  const mkDiv = (cls, html = '') => {
    const e = document.createElement('div');
    e.className = cls;
    if (html) e.innerHTML = html;
    dotlayer.append(e);
    return e;
  };

  const lw = makeLine('dl w');
  const lx = makeLine('dl x');
  const lw2 = makeLine('dl w');
  const lx2 = makeLine('dl x');
  const lo = makeLine('dl o');
  const DIMS = Array.from({ length: 4 }, () => ({ p: makeLine('dl dim', false), t: mkDiv('dot-dim') }));
  const pinW = mkDiv('dot-anchor');
  const pinX = mkDiv('dot-anchor');
  const pinW2 = mkDiv('dot-anchor');
  const pinX2 = mkDiv('dot-anchor');
  const targetCell = mkDiv(
    'dot-target',
    '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M1.4 4.9V1.4H4.9M9.1 1.4H12.6V4.9M12.6 9.1V12.6H9.1M4.9 12.6H1.4V9.1" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  );
  const runW = mkDiv('dot-cell badge');
  const runX = mkDiv('dot-cell badge');
  const runW2 = mkDiv('dot-cell badge');
  const runX2 = mkDiv('dot-cell badge');
  const dropCell = mkDiv('dot-cell badge drop');
  const bypassPill = mkDiv('q-bypass-pill', 'V 原值直通');

  const colWordNodes = QWEN_TOKENS.map((t, i) => {
    const e = mkDiv('q-col-tok', `<b>${t.text}</b><i>#${t.id}</i>`);
    e.dataset.ti = String(i);
    e.hidden = true;
    return e;
  });
  const tokBadges = QWEN_TOKENS.map((t, i) => {
    const e = mkDiv('tok-badge', `<b>${t.text}</b><i>#${t.id}</i>`);
    e.dataset.ti = String(i);
    return e;
  });

  const dotcard = mkDiv(
    'dot-card',
    '<div class="dot-tag"></div><div class="dot-shape all"></div><div class="dot-shape one"></div><div class="dot-tray"></div>',
  );
  dotcard.id = 'dotcard';
  const dotTagEl = dotcard.querySelector('.dot-tag');
  const dotAllEl = dotcard.querySelector('.all');
  const dotOneEl = dotcard.querySelector('.one');
  const dotTrayEl = dotcard.querySelector('.dot-tray');

  const dotpill = mkDiv('dot-pill', '<div class="dot-formula"></div>');
  dotpill.id = 'dotpill';
  const dotFormulaEl = dotpill.querySelector('.dot-formula');
  host.append(dotlayer);

  const lostEl = document.createElement('div');
  lostEl.id = 'webgl-lost';
  lostEl.hidden = true;
  lostEl.innerHTML = `<div class="lost-box"><b>WebGL 渲染上下文暂时中断</b><p>浏览器回收了显卡资源，可点击下方按钮恢复三维舞台。</p><button type="button" class="btn primary" id="reload-stage">重新加载舞台</button></div>`;
  host.append(lostEl);
  const onLost = (ev) => { ev.preventDefault(); lostEl.hidden = false; };
  renderer.domElement.addEventListener('webglcontextlost', onLost, { signal });
  lostEl.querySelector('#reload-stage').addEventListener('click', () => {
    if (typeof onReload === 'function') onReload();
    else location.reload();
  }, { signal });

  const segOrderByBlock = new Map();
  for (const s of QWEN_SEGMENTS) {
    for (const wid of s.writeIds || []) {
      if (!segOrderByBlock.has(wid)) segOrderByBlock.set(wid, s.n);
      if (wid === 'topk_prob' && !segOrderByBlock.has('topk_idx')) segOrderByBlock.set('topk_idx', s.n);
      if (wid === 'layer_stack') {
        for (const sid of data.stackIds) segOrderByBlock.set(sid, s.n);
      }
    }
  }
  if (!segOrderByBlock.has('moe_down')) segOrderByBlock.set('moe_down', 12);

  let dirty = true;
  let rafId = 0;
  let disposed = false;
  let inViewport = true;
  const isStageActive = () => !disposed && inViewport && (typeof document === 'undefined' || !document.hidden);
  let firstFrameFired = false;
  let activeCamKey = 'whole';
  let lastSegN = -1;
  let lastCamSubKey = '';
  let curSegRef = null;
  let curBeatRef = 0;
  let curFracRef = 0;
  let activeFocusBlocks = [];
  let activeKeepSet = null;
  let activeArrowKeepFn = null;
  let cardState = null;
  let pillState = null;
  let targetState = null;
  let camAnim = null;
  let userMovedCam = false;
  let activeCamGoalPose = null;
  const dockCache = new Map();
  const domCache = {
    tag: null,
    all: null,
    one: null,
    pillStructKey: null,
    pillVal: null,
    pillValEl: null,
    swRowRel: null,
    swColRel: null,
    valBoldRel: null,
    cw: 0,
    ch: 150,
    pw: 220,
    ph: 30,
    maxCardH: 0,
    trayStructKey: null,
    trayRows: [],
    trayEllipsis: null,
    traySum: null,
    traySumCls: '',
    traySumHtml: '',
    trayChips: [],
    trayBars: [],
    trayGridCells: [],
    trayRope: null,
    trayCascadeFill: null,
    trayCascadeVal: null,
  };

  function applyThemeToScene(themeName) {
    const isBasalt = themeName === 'basalt';
    const clearHex = isBasalt ? BASALT_CLEAR_HEX : PORCELAIN_CLEAR_HEX;
    const uPageHex = isBasalt ? BASALT_UPAGE_HEX : PORCELAIN_CLEAR_HEX;
    const uPageVec = srgbVec(uPageHex);
    renderer.setClearColor(clearHex, 1);
    scene.background?.set(clearHex);
    pageCol.set(clearHex);
    if (typeof look.setPage === 'function') look.setPage(uPageHex);
    for (const m of batchMeshes) {
      if (m?.material?.uniforms?.uPage?.value) m.material.uniforms.uPage.value.copy(uPageVec);
    }
    for (const m of look.meshes || []) {
      if (m?.material?.uniforms?.uPage?.value) m.material.uniforms.uPage.value.copy(uPageVec);
    }
    if (activeArrowKeepFn) {
      arrowBatch.syncDim(activeArrowKeepFn, pageCol, 0.85);
    } else if (activeKeepSet) {
      arrowBatch.syncDim((it) => activeKeepSet.has(it.from) && activeKeepSet.has(it.to), pageCol, 0.85);
    } else {
      arrowBatch.syncDim(() => true, pageCol, 0);
    }
  }
  applyThemeToScene(currentTheme);

  const _projV = new THREE.Vector3();
  const _camV = new THREE.Vector3();
  function px3(x, y, z = 0) {
    _camV.set(x, y, z).applyMatrix4(camera.matrixWorldInverse);
    if (_camV.z >= -camera.near) return [W * 0.5, -1e5, false];
    _projV.set(x, y, z).project(camera);
    const sx = (_projV.x + 1) * 0.5 * W;
    const sy = (1 - _projV.y) * 0.5 * H;
    return [sx, sy, sx >= 2 && sx <= W - 2 && sy >= 2 && sy <= H - 2];
  }

  function screenBox(b) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const x of [b.x0, b.x1]) {
      for (const y of [b.y0, b.y1]) {
        for (const z of [b.z0, b.z1]) {
          const [sx, sy] = px3(x, y, z);
          if (sx < x0) x0 = sx;
          if (sy < y0) y0 = sy;
          if (sx > x1) x1 = sx;
          if (sy > y1) y1 = sy;
        }
      }
    }
    return [x0, y0, x1, y1];
  }

  function slabZ(b, h = 0) {
    const Hn = b.div?.[2] || 1;
    if (Hn <= 1) return b.z1;
    const clampedH = Math.max(0, Math.min(Hn - 1, h));
    const pitch = (b.z1 - b.z0) / Hn;
    return b.z1 - clampedH * pitch - pitch / (1 + (b.headGap || 0)) / 2;
  }

  function slicePoint2D(specObj) {
    if (!specObj) return null;
    if (specObj.tokChip !== undefined) {
      const badge = tokBadges[specObj.tokChip];
      if (badge && badge.style.display === 'block') {
        const bx = Number(badge.dataset.sx || W * 0.3);
        const by = Number(badge.dataset.sy || 40);
        return [bx, by + 2, true];
      }
    }
    const b = data.B[specObj.id];
    if (!b) return null;
    let x = (b.x0 + b.x1) * 0.5;
    let y = (b.y0 + b.y1) * 0.5;
    const z = specObj.head !== undefined ? slabZ(b, specObj.head) : b.z1;
    if (b.orient === 'row' && b.div[1] > 1) {
      const wRow = specObj.row ?? specObj.col;
      if (wRow !== undefined) {
        const rr = Math.max(0, Math.min(b.div[1] - 1, wRow));
        y = b.y1 - ((rr + 0.5) / b.div[1]) * (b.y1 - b.y0);
      } else if (specObj.rowFrac !== undefined) {
        y = b.y1 - clamp01(specObj.rowFrac) * (b.y1 - b.y0);
      }
      if (specObj.row !== undefined && specObj.col !== undefined && b.div[0] > 1) {
        const cc = Math.max(0, Math.min(b.div[0] - 1, specObj.col));
        x = b.x0 + ((cc + 0.5) / b.div[0]) * (b.x1 - b.x0);
      } else if (specObj.colFrac !== undefined) {
        x = b.x0 + clamp01(specObj.colFrac) * (b.x1 - b.x0);
      }
    } else {
      if (specObj.col !== undefined && b.div[0] > 1) {
        const cc = Math.max(0, Math.min(b.div[0] - 1, specObj.col));
        x = b.x0 + ((cc + 0.5) / b.div[0]) * (b.x1 - b.x0);
      } else if (specObj.colFrac !== undefined) {
        x = b.x0 + clamp01(specObj.colFrac) * (b.x1 - b.x0);
      }
      if (specObj.row !== undefined && b.div[1] > 1) {
        const rr = Math.max(0, Math.min(b.div[1] - 1, specObj.row));
        y = b.y1 - ((rr + 0.5) / b.div[1]) * (b.y1 - b.y0);
      } else if (specObj.rowFrac !== undefined) {
        y = b.y1 - clamp01(specObj.rowFrac) * (b.y1 - b.y0);
      }
    }
    return px3(x, y, z);
  }

  function hideLine(line) {
    line.style.display = 'none';
    line._len = 0;
    if (line._halo) line._halo.style.display = 'none';
  }

  function syncLine(line, pts, frac = 1, opacity = 1, isOut = false) {
    if (!pts || pts.length < 2 || frac <= 0.03 || opacity <= 0.02) {
      hideLine(line);
      return;
    }
    const cum = [0];
    let len = 0;
    for (let i = 1; i < pts.length; i++) {
      len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      cum.push(len);
    }
    line._pts = pts;
    line._cum = cum;
    line._len = len;
    if (len < 3) {
      hideLine(line);
      return;
    }
    const effLen = isOut && len > 20 ? len - 7.5 : len;
    const target = effLen * clamp01(frac);
    let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
    for (let i = 1; i < pts.length; i++) {
      if (cum[i] >= target) {
        const seg = Math.max(1e-5, cum[i] - cum[i - 1]);
        const t = (target - cum[i - 1]) / seg;
        const tx = pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t;
        const ty = pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t;
        d += ` L${tx.toFixed(1)} ${ty.toFixed(1)}`;
        break;
      }
      d += ` L${pts[i][0].toFixed(1)} ${pts[i][1].toFixed(1)}`;
    }
    line.setAttribute('d', d);
    line.style.display = 'block';
    line.style.opacity = String(opacity);
    if (line._halo) {
      line._halo.setAttribute('d', d);
      line._halo.style.display = 'block';
      line._halo.style.opacity = String(opacity);
    }
  }

  function pointAtLen(line, s) {
    const pts = line._pts;
    const cum = line._cum;
    if (!pts.length) return [0, 0];
    if (s <= 0) return pts[0];
    const total = cum[cum.length - 1];
    if (s >= total) return pts[pts.length - 1];
    for (let i = 1; i < pts.length; i++) {
      if (cum[i] >= s) {
        const t = (s - cum[i - 1]) / Math.max(1e-5, cum[i] - cum[i - 1]);
        return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t];
      }
    }
    return pts[pts.length - 1];
  }

  function cubicPts(p0, c1, c2, p3, steps = 32) {
    const out = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const u = 1 - t;
      out.push([
        u * u * u * p0[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * p3[0],
        u * u * u * p0[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * p3[1],
      ]);
    }
    return out;
  }

  function roundedQuadPts(waypoints, stepsPerCorner = 8) {
    if (waypoints.length < 3) return waypoints;
    const out = [waypoints[0]];
    for (let i = 1; i < waypoints.length - 1; i++) {
      const a = waypoints[i - 1], c = waypoints[i], n = waypoints[i + 1];
      const la = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1;
      const ln = Math.hypot(n[0] - c[0], n[1] - c[1]) || 1;
      const r = Math.min(20, la * 0.45, ln * 0.45);
      const p0 = [c[0] - ((c[0] - a[0]) / la) * r, c[1] - ((c[1] - a[1]) / la) * r];
      const p1 = [c[0] + ((n[0] - c[0]) / ln) * r, c[1] + ((n[1] - c[1]) / ln) * r];
      for (let k = 0; k <= stepsPerCorner; k++) {
        const t = k / stepsPerCorner, u = 1 - t;
        out.push([
          u * u * p0[0] + 2 * u * t * c[0] + t * t * p1[0],
          u * u * p0[1] + 2 * u * t * c[1] + t * t * p1[1],
        ]);
      }
    }
    out.push(waypoints[waypoints.length - 1]);
    return out;
  }

  function routeBezier(fromPt, toPt, hardBoxes, softBoxes = [], bowSign = 1, exitDir = null, enterDir = null, corridorBoxes = null) {
    const dx = toPt[0] - fromPt[0];
    const dy = toPt[1] - fromPt[1];
    const dist = Math.hypot(dx, dy);
    if (dist < 6) return [fromPt, toPt];
    const cBoxes = corridorBoxes && corridorBoxes.length ? corridorBoxes : hardBoxes;
    const minL = cBoxes.length ? Math.min(...cBoxes.map((b) => b[0])) : Math.min(fromPt[0], toPt[0]);
    const maxR = cBoxes.length ? Math.max(...cBoxes.map((b) => b[2])) : Math.max(fromPt[0], toPt[0]);
    const minT = cBoxes.length ? Math.min(...cBoxes.map((b) => b[1])) : Math.min(fromPt[1], toPt[1]);
    const maxB = cBoxes.length ? Math.max(...cBoxes.map((b) => b[3])) : Math.max(fromPt[1], toPt[1]);
    const gutterX = cBoxes.length ? Math.max(12, minL - 22) : Math.max(12, Math.min(fromPt[0], toPt[0]) - 22);
    const leftX = Math.max(10, Math.min(fromPt[0], toPt[0], minL) - 22);
    const rightX = Math.min(W - 10, Math.max(fromPt[0], toPt[0], maxR) + 22);
    const topY = Math.max(10, Math.min(fromPt[1], toPt[1], minT) - 18);
    let maxSafeY = H - 10;
    for (const hb of hardBoxes) {
      if (hb[2] - hb[0] > 420 && hb[1] > Math.max(fromPt[1], toPt[1]) + 4) {
        maxSafeY = Math.min(maxSafeY, hb[1] - 10);
      }
    }
    const botY = Math.min(maxSafeY, Math.max(fromPt[1], toPt[1], maxB) + 14);
    const arm = Math.max(22, Math.min(104, dist * 0.38));

    const candidates = [];
    if (exitDir || enterDir) {
      const c1 = exitDir
        ? [fromPt[0] + exitDir[0] * arm, fromPt[1] + exitDir[1] * arm]
        : [fromPt[0] + dx * 0.38, fromPt[1] + dy * 0.2];
      const c2 = enterDir
        ? [toPt[0] + enterDir[0] * arm, toPt[1] + enterDir[1] * arm]
        : [toPt[0] - dx * 0.38, toPt[1] - dy * 0.2];
      candidates.push(cubicPts(fromPt, c1, c2, toPt));
    }
    candidates.push(
      cubicPts(
        fromPt,
        [fromPt[0] + dx * 0.45, fromPt[1]],
        [toPt[0] - Math.sign(dx || 1) * Math.max(24, Math.abs(dx) * 0.4), toPt[1]],
        toPt,
      ),
      cubicPts(fromPt, [fromPt[0], fromPt[1] + dy * 0.5], [toPt[0], toPt[1] - dy * 0.42], toPt),
      cubicPts(
        fromPt,
        [fromPt[0] + dx * 0.34 - dy * 0.18 * bowSign, fromPt[1] + dy * 0.34 + dx * 0.18 * bowSign],
        [fromPt[0] + dx * 0.68 - dy * 0.18 * bowSign, fromPt[1] + dy * 0.68 + dx * 0.18 * bowSign],
        toPt,
      ),
      cubicPts(
        fromPt,
        [fromPt[0] + dx * 0.34 + dy * 0.22 * bowSign, fromPt[1] + dy * 0.34 - dx * 0.22 * bowSign],
        [fromPt[0] + dx * 0.68 + dy * 0.22 * bowSign, fromPt[1] + dy * 0.68 - dx * 0.22 * bowSign],
        toPt,
      ),
    );
    const minEndX = Math.min(fromPt[0], toPt[0]);
    const maxEndX = Math.max(fromPt[0], toPt[0]);
    if (gutterX > minEndX + 10 && gutterX < maxEndX - 10) {
      const underPillY = Math.min(maxSafeY, Math.max(fromPt[1], maxB) + 12);
      candidates.push(
        cubicPts(fromPt, [gutterX, Math.min(maxSafeY, fromPt[1] + 24)], [gutterX, toPt[1]], toPt),
        roundedQuadPts([fromPt, [gutterX, fromPt[1]], [gutterX, toPt[1]], toPt], 10),
        roundedQuadPts([fromPt, [fromPt[0], underPillY], [gutterX, underPillY], [gutterX, toPt[1]], toPt], 10),
      );
    }
    candidates.push(
      cubicPts(fromPt, [fromPt[0], botY], [toPt[0], botY], toPt),
      roundedQuadPts([fromPt, [fromPt[0], botY], [toPt[0], botY], toPt], 10),
      cubicPts(fromPt, [fromPt[0], topY], [toPt[0], topY], toPt),
      roundedQuadPts([fromPt, [fromPt[0], topY], [toPt[0], topY], toPt], 10),
      cubicPts(fromPt, [leftX, fromPt[1]], [leftX, toPt[1]], toPt),
      roundedQuadPts([fromPt, [leftX, fromPt[1]], [leftX, toPt[1]], toPt], 10),
      roundedQuadPts([fromPt, [rightX, fromPt[1]], [rightX, toPt[1]], toPt], 10),
    );

    const trimSegs = (pts) => {
      const segs = [];
      for (let i = 1; i < pts.length; i++) {
        let p0 = pts[i - 1], p1 = pts[i];
        if (i === 1) p0 = [p0[0] + (p1[0] - p0[0]) * 0.35, p0[1] + (p1[1] - p0[1]) * 0.35];
        if (i === pts.length - 1) p1 = [p0[0] + (p1[0] - p0[0]) * 0.65, p0[1] + (p1[1] - p0[1]) * 0.65];
        segs.push([p0, p1]);
      }
      return segs;
    };

    let bestPts = candidates[0];
    let bestPen = Infinity;
    for (let idx = 0; idx < candidates.length; idx++) {
      const pts = candidates[idx];
      const segs = trimSegs(pts);
      let pen = idx * 4;
      let oob = false;
      let minPtX = fromPt[0], maxPtX = fromPt[0];
      let pathLen = 0;
      for (let i = 1; i < pts.length; i++) {
        const p = pts[i];
        if (p[0] < 4 || p[0] > W - 4 || p[1] < 4 || p[1] > H - 4) oob = true;
        if (p[0] < minPtX) minPtX = p[0];
        if (p[0] > maxPtX) maxPtX = p[0];
        pathLen += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]);
      }
      if (oob) pen += 1e6;
      for (const hb of hardBoxes) {
        if (segs.some(([a, b]) => segHitsBox(a, b, hb))) pen += 1e5;
      }
      for (const sb of softBoxes) {
        if (segs.some(([a, b]) => segHitsBox(a, b, sb))) pen += sb[4] || 280;
      }
      const overX = Math.max(0, minEndX - 28 - minPtX) + Math.max(0, maxPtX - (maxEndX + 28));
      pen += pathLen * 0.36 + overX * 3.2;
      if (pen < bestPen) {
        bestPen = pen;
        bestPts = pts;
      }
    }
    return bestPts;
  }

  const _fitC = new THREE.Vector3();
  const _fitQ = new THREE.Vector3();
  const _camOff0 = new THREE.Vector3();
  const _camOff1 = new THREE.Vector3();
  const _camDir = new THREE.Vector3();
  const _camTgt = new THREE.Vector3();

  function applyCamPose(p, t) {
    camera.position.copy(p);
    controls.target.copy(t);
    camera.lookAt(controls.target);
    camera.updateMatrixWorld(true);
    controls.update();
  }

  function startCamAnim(toP, toT, dur = 720, instant = false) {
    if (instant || !firstFrameFired || camera.position.distanceToSquared(toP) + controls.target.distanceToSquared(toT) < 0.04) {
      camAnim = null;
      applyCamPose(toP, toT);
      return;
    }
    camAnim = {
      fromP: camera.position.clone(),
      fromT: controls.target.clone(),
      toP: toP.clone(),
      toT: toT.clone(),
      elapsed: 0,
      lastNow: 0,
      dur,
    };
  }

  function stepCamAnim(now) {
    if (!camAnim) return false;
    if (camAnim.lastNow > 0 && now > camAnim.lastNow) {
      camAnim.elapsed += Math.min(now - camAnim.lastNow, 64);
    }
    camAnim.lastNow = now;
    const rawU = clamp01(camAnim.elapsed / Math.max(1, camAnim.dur));
    const e = rawU * rawU * (3 - 2 * rawU);
    _camTgt.lerpVectors(camAnim.fromT, camAnim.toT, e);
    _camOff0.subVectors(camAnim.fromP, camAnim.fromT);
    _camOff1.subVectors(camAnim.toP, camAnim.toT);
    const d0 = Math.max(1, _camOff0.length());
    const d1 = Math.max(1, _camOff1.length());
    _camOff0.divideScalar(d0);
    _camOff1.divideScalar(d1);
    _camDir.lerpVectors(_camOff0, _camOff1, e);
    if (_camDir.lengthSq() < 1e-6) _camDir.copy(_camOff1);
    else _camDir.normalize();
    const dist = Math.exp(Math.log(d0) + (Math.log(d1) - Math.log(d0)) * e);
    camera.position.copy(_camTgt).addScaledVector(_camDir, dist);
    controls.target.copy(_camTgt);
    camera.lookAt(controls.target);
    camera.updateMatrixWorld(true);
    controls.update();
    if (rawU >= 1) camAnim = null;
    return true;
  }

  function computeFitPose(box, subRect, pad = 0.88) {
    if (!box || W <= 0 || H <= 0) return null;
    const origP = camera.position.clone();
    const origT = controls.target.clone();
    const [rx0, ry0, rx1, ry1] = subRect;
    const rw = Math.max(80, rx1 - rx0);
    const rh = Math.max(80, ry1 - ry0);
    const ndcCx = ((rx0 + rx1) / W) - 1;
    const ndcCy = 1 - ((ry0 + ry1) / H);
    const mx = Math.max(0.08, (rw / W) * pad);
    const my = Math.max(0.08, (rh / H) * pad);
    const c = view.V((box.x0 + box.x1) * 0.5, (box.y0 + box.y1) * 0.5, (box.z0 + box.z1) * 0.5);
    const corners = [];
    for (const x of [box.x0, box.x1]) {
      for (const y of [box.y0, box.y1]) {
        for (const z of [box.z0, box.z1]) corners.push(view.V(x, y, z));
      }
    }
    let d = Math.max(24, Math.max(box.x1 - box.x0, box.y1 - box.y0, box.z1 - box.z0) * 2.1);
    for (let i = 0; i < 16; i++) {
      camera.position.copy(c).addScaledVector(DEFAULT_DIR, d);
      camera.lookAt(c);
      camera.updateMatrixWorld(true);
      const qc = _fitC.copy(c).project(camera);
      let m = 0;
      for (const p of corners) {
        const q = _fitQ.copy(p).project(camera);
        m = Math.max(m, Math.abs(q.x - qc.x) / mx, Math.abs(q.y - qc.y) / my);
      }
      if (!Number.isFinite(m) || m <= 0 || Math.abs(m - 1) < 1e-4) break;
      d = Math.max(24, d * m);
    }
    camera.position.copy(c).addScaledVector(DEFAULT_DIR, d);
    camera.lookAt(c);
    camera.updateMatrixWorld(true);
    const q = _fitC.copy(c).project(camera);
    const back = view.V(ndcCx - q.x, ndcCy - q.y, q.z).unproject(camera).sub(c);
    const toP = camera.position.clone();
    const toT = c.clone();
    if ([back.x, back.y, back.z].every(Number.isFinite)) {
      toP.sub(back);
      toT.sub(back);
    }
    camera.position.copy(origP);
    controls.target.copy(origT);
    camera.lookAt(controls.target);
    camera.updateMatrixWorld(true);
    return { p: toP, t: toT };
  }

  const cardWidthOf = () => (W < 540 ? Math.min(358, W - 16) : W < 820 ? 304 : 348);

  function barBox() {
    const rootNode = host?.getRootNode?.();
    const bEl = rootNode && typeof rootNode.getElementById === 'function' ? rootNode.getElementById('bar') : null;
    if (!bEl || bEl.hidden || bEl.style.display === 'none') return null;
    const br = bEl.getBoundingClientRect();
    if (!(br.width > 0 && br.height > 0)) return null;
    const hr = host.getBoundingClientRect();
    const l = br.left - hr.left;
    const t = br.top - hr.top;
    const r = br.right - hr.left;
    const b = br.bottom - hr.top;
    if (r <= 4 || l >= W - 4 || b <= 4 || t >= H - 4) return null;
    return [l - 8, t - 12, r + 8, b + 8];
  }

  function barSafeBottom(minPx = 12) {
    const bb = barBox();
    if (!bb) return minPx;
    // Reserve full 2-line #bar height (~156px) in desktop overlay mode so 1-line vs 2-line .say text never shifts #dotcard!
    const minBarReserve = H >= 460 ? 156 : 124;
    return Math.max(minPx, Math.min(H - 96, Math.max(minBarReserve, H - bb[1])));
  }

  function computeSegmentCameraPose(blocks) {
    if (!blocks || !blocks.length) return null;
    const box = {
      x0: Math.min(...blocks.map((b) => b.x0)) - 6,
      x1: Math.max(...blocks.map((b) => b.x1)) + 6,
      y0: Math.min(...blocks.map((b) => b.y0)) - 9,
      y1: Math.max(...blocks.map((b) => b.y1)) + 11,
      z0: Math.min(...blocks.map((b) => b.z0)) - 2,
      z1: 1.5,
    };
    const cw = cardWidthOf();
    return W < 540
      ? computeFitPose(box, [8, 4, W - 8, Math.max(68, H - 132)], 0.72)
      : computeFitPose(
          box,
          [
            W > 960 ? 124 : W >= 820 ? 74 : 32,
            24,
            Math.max(180, Math.min(W * 0.56, W - cw - (W < 820 ? 52 : 84))),
            Math.max(120, H - barSafeBottom(18)),
          ],
          W < 820 ? 0.8 : 0.84,
        );
  }

  function fitSegmentCamera(blocks, instant = false, dur = 480) {
    const pose = computeSegmentCameraPose(blocks);
    if (pose) {
      activeCamGoalPose = pose;
      startCamAnim(pose.p, pose.t, dur, instant);
    }
  }

  function hideLensOverlay() {
    cardState = null;
    pillState = null;
    targetState = null;
    hideLine(lw);
    hideLine(lx);
    hideLine(lw2);
    hideLine(lx2);
    hideLine(lo);
    for (const d of DIMS) {
      hideLine(d.p);
      d.t.style.display = 'none';
    }
    pinW.style.display = 'none';
    pinX.style.display = 'none';
    pinW2.style.display = 'none';
    pinX2.style.display = 'none';
    targetCell.style.display = 'none';
    runW.style.display = 'none';
    runX.style.display = 'none';
    runW2.style.display = 'none';
    runX2.style.display = 'none';
    dropCell.style.display = 'none';
    bypassPill.style.display = 'none';
    for (const w of colWordNodes) w.hidden = true;
    for (const tb of tokBadges) tb.style.display = 'none';
  }

  function syncLabelVisibility(keepSet = null, activeStackId = null) {
    const majorOnly = lastSegN < 0 && activeCamKey === 'whole';
    const groupMatches = (e) =>
      e.group === activeCamKey || (activeCamKey === 'output' && (e.id === 'layer_stack_11' || e.group === 'stack'));
    let anchorChanged = false;
    for (const e of labelEntries) {
      const sp = labelSpecFor(e.b, mode, data.B, majorOnly, lastSegN);
      e.pVec.set(sp.x, sp.y, sp.z);
      if (e.anchorCls !== sp.cls) {
        e.el.classList.remove(e.anchorCls);
        e.el.classList.add(sp.cls);
        e.anchorCls = sp.cls;
        anchorChanged = true;
      }
      let show;
      if (keepSet) {
        if (e.midStack) show = e.id === activeStackId;
        else show = keepSet.has(e.id);
      } else {
        show = majorOnly ? e.major : !e.midStack && groupMatches(e);
      }
      e.el.classList.toggle('seg', Boolean(keepSet && show));
      e.el.classList.toggle('off', !show);
    }
    if (anchorChanged) view.invalidate();
    for (const e of elidedEntries) {
      const show = keepSet ? keepSet.has(e.id) : majorOnly ? true : groupMatches(e);
      e.el.classList.toggle('seg', Boolean(keepSet && show));
      e.el.classList.toggle('off', !show);
    }
  }

  function setCamPreset(key, instant = false) {
    if (key === 'reset' && lastSegN > 0 && activeFocusBlocks.length > 0) {
      userMovedCam = false;
      fitSegmentCamera(activeFocusBlocks, instant, 480);
      viewsEl.querySelectorAll('button[data-cam]').forEach((b) => b.classList.remove('on'));
      dirty = true;
      scheduleFrame();
      return;
    }
    if (key !== 'reset') activeCamKey = key;
    else if (lastSegN <= 0 && !activeCamKey) activeCamKey = 'whole';
    userMovedCam = lastSegN > 0;
    const box = data.groupBoxes[activeCamKey] || data.bounds;
    const origP = camera.position.clone();
    const origT = controls.target.clone();
    view.fit(box, DEFAULT_DIR, 0.9, [0, 0], false, activeCamKey === 'whole' ? 0.94 : 0.88);
    const toP = camera.position.clone();
    const toT = controls.target.clone();
    if (!instant && firstFrameFired) {
      applyCamPose(origP, origT);
      startCamAnim(toP, toT, 650, false);
    } else {
      camAnim = null;
    }
    viewsEl.querySelectorAll('button[data-cam]').forEach((b) => {
      b.classList.toggle('on', b.dataset.cam === activeCamKey);
    });
    if (lastSegN < 0) syncLabelVisibility(null);
    dirty = true;
    scheduleFrame();
  }

  function showWhole(instant = false) {
    lastSegN = -1;
    lastCamSubKey = '';
    curSegRef = null;
    activeFocusBlocks = [];
    activeKeepSet = null;
    activeArrowKeepFn = null;
    activeCamGoalPose = null;
    hideAll3DHighlights();
    for (const b of data.blocks) {
      const axis = b.orient === 'row' ? 1 : 0;
      look.dimOne(b.id, 0);
      look.focus(b.id, null, 0);
      look.setRecv(b.id, 0);
      look.grow(b.id, null, 1, axis);
    }
    arrowBatch.syncDim(() => true, pageCol, 0);
    hideLensOverlay();
    dotcard.style.display = 'none';
    dotpill.style.display = 'none';
    host.classList.remove('inseg');
    setCamPreset('whole', instant);
    syncLabelVisibility(null);
    dirty = true;
    scheduleFrame();
  }

  function writeGroupsFor(seg) {
    if (seg.n === 4) return [['Q'], ['K', 'V']];
    if (seg.n === 5) return [['Q_norm'], ['K_norm']];
    if (seg.n === 10) return [['attn_out'], ['residual_mid']];
    if (seg.n === 12) {
      return variant === '30b-a3b'
        ? [['router_logits', 'topk_idx', 'topk_prob'], ['moe_gu', 'moe_h'], ['moe_down', 'ffn_out']]
        : [['gate_ffn', 'up_ffn'], ['h_ffn'], ['ffn_out']];
    }
    if (seg.n === 15) return [['final_norm'], ['logits']];
    return null;
  }

  function placeHighlightBox(slot, cx, cy, cz, sx, sy, sz, hex, fillOp, edgeOp) {
    if (!slot) return;
    slot.mesh.position.set(cx, cy, cz);
    slot.mesh.scale.set(Math.max(0.08, sx), Math.max(0.08, sy), Math.max(0.08, sz));
    slot.fillMat.color.set(hex);
    slot.fillMat.opacity = fillOp;
    slot.edgeMat.color.set(hex);
    slot.edgeMat.opacity = edgeOp;
    slot.mesh.visible = true;
  }

  function slabZRange(b, h = 0) {
    const Hn = b.div?.[2] || 1;
    const clampedH = Math.max(0, Math.min(Hn - 1, h));
    if (Hn <= 1) return [b.z0, b.z1];
    const pitch = (b.z1 - b.z0) / Hn;
    const thick = pitch / (1 + (b.headGap || 0));
    const zTop = b.z1 - clampedH * pitch;
    return [zTop - thick, zTop];
  }

  function applyBlockWriteProgress(b, prog) {
    const axis = b.orient === 'row' ? 1 : 0;
    const isStack = b.headGap > 0 && b.alt === 'z' && b.div[2] > 1;
    if (prog <= 0.001) {
      look.setRecv(b.id, 1);
      look.grow(b.id, 0, 0, axis);
    } else if (prog >= 0.999) {
      look.setRecv(b.id, 0);
      look.grow(b.id, null, 1, axis);
    } else {
      look.setRecv(b.id, 1);
      if (isStack) {
        const c = prog * b.div[2];
        const k = Math.min(b.div[2] - 1, Math.floor(c));
        look.grow(b.id, k, Math.max(0.03, c - k), axis);
      } else {
        look.grow(b.id, 0, prog, axis);
      }
    }
  }

  function placeBlockCellBox(b, { colStart = 0, colEnd = null, rowStart = 0, rowEnd = null, head = undefined, allHeads = false, fillOp = 0.85, edgeOp = 0.96 }, singleIdxRef) {
    if (singleIdxRef.i >= singleCellPool.length) return;
    const xW = b.x1 - b.x0;
    const yH = b.y1 - b.y0;
    const divX = Math.max(1, b.div[0]);
    const divY = Math.max(1, b.div[1]);
    const c0 = Math.max(0, Math.min(divX, colStart));
    const c1 = Math.max(c0 + 0.08, Math.min(divX, colEnd ?? divX));
    const r0 = Math.max(0, Math.min(divY, rowStart));
    const r1 = Math.max(r0 + 0.08, Math.min(divY, rowEnd ?? divY));
    const cx0 = b.x0 + (c0 / divX) * xW;
    const cx1 = b.x0 + (c1 / divX) * xW;
    const cy1 = b.y1 - (r0 / divY) * yH;
    const cy0 = b.y1 - (r1 / divY) * yH;
    const [z0, z1] = !allHeads && head !== undefined ? slabZRange(b, head) : [b.z0, b.z1];
    const isGapped = !allHeads && head !== undefined && b.headGap > 0 && b.div[2] > 1;
    const renderZ = isGapped ? Math.max(z1 - z0, ((b.z1 - b.z0) / b.div[2]) * 0.9) + 0.22 : (z1 - z0) + 0.16;
    const czBias = isGapped && head === 0 ? 0.06 : 0;
    const hex = P[b.comp]?.[0] || '#E04F26';
    placeHighlightBox(
      singleCellPool[singleIdxRef.i++],
      (cx0 + cx1) * 0.5,
      (cy0 + cy1) * 0.5,
      (z0 + z1) * 0.5 + czBias,
      (cx1 - cx0) * 1.03,
      (cy1 - cy0) * 1.03,
      renderZ,
      hex,
      fillOp,
      edgeOp,
    );
  }

  function applyFrontEntry(b, entry, focusCol, singleIdxRef, stemOutSpec = null) {
    const axis = b.orient === 'row' ? 1 : 0;
    const modeKind = entry.mode || 'full';
    const frac = clamp01(entry.frac ?? 1);
    // Preserve already-computed subregions (e.g. Seg 8 Beat 3 keeping Head 0 Row 5 while placing Head 1)
    if (Array.isArray(entry.preserve)) {
      for (const pr of entry.preserve) {
        placeBlockCellBox(
          b,
          {
            colStart: pr.colStart ?? 0,
            colEnd: (pr.colEnd ?? b.div[0] - 1) + 1,
            rowStart: pr.row ?? 0,
            rowEnd: (pr.row ?? b.div[1] - 1) + 1,
            head: pr.head,
            fillOp: 0.78,
            edgeOp: 0.94,
          },
          singleIdxRef,
        );
      }
    }
    if (modeKind === 'empty') {
      look.setRecv(b.id, 1);
      look.grow(b.id, 0, 0, axis);
      return;
    }
    if (modeKind === 'full') {
      look.setRecv(b.id, 0);
      look.grow(b.id, null, 1, axis);
      return;
    }
    if (modeKind === 'causal') {
      // Lower-triangle causal mask staircase (rows 0..maxRow, cols 0..ri): upper triangle j>i stays visibly empty/masked!
      look.setRecv(b.id, entry.allHeads ? 0 : 1);
      look.grow(b.id, 0, 0, axis);
      const maxRow = Math.max(0, Math.min(b.div[1] - 1, entry.maxRow ?? 5));
      for (let ri = 0; ri <= maxRow; ri++) {
        placeBlockCellBox(
          b,
          {
            colStart: 0,
            colEnd: ri + 1,
            rowStart: ri,
            rowEnd: ri + 1,
            head: entry.head ?? 0,
            allHeads: Boolean(entry.allHeads),
            fillOp: ri === maxRow && !entry.allHeads ? 0.9 : 0.76,
            edgeOp: 0.96,
          },
          singleIdxRef,
        );
      }
      return;
    }
    if (modeKind === 'single') {
      look.setRecv(b.id, 1);
      look.grow(b.id, 0, 0, axis);
      if (singleIdxRef.i >= singleCellPool.length) return;
      const xW = b.x1 - b.x0;
      const yH = b.y1 - b.y0;
      const matchOut = stemOutSpec?.id === b.id ? stemOutSpec : null;
      // Strict "连续交接": highlight target receiving slot frame first (frac < 0.66), fill solidly ONLY as drop lands (frac >= 0.66)
      const landed = frac >= 0.66;
      const landU = landed ? ease((frac - 0.66) / 0.34) : 0;
      const fillOp = landed ? 0.56 + 0.34 * landU : 0.13 + 0.15 * (frac / 0.66);
      let cx0 = b.x0;
      let cx1 = b.x1;
      let cy0 = b.y0;
      let cy1 = b.y1;
      if (b.orient === 'row' && b.div[1] > 1) {
        const rr = Math.max(0, Math.min(b.div[1] - 1, entry.row ?? matchOut?.row ?? entry.col ?? focusCol));
        cy1 = b.y1 - (rr / b.div[1]) * yH;
        cy0 = b.y1 - ((rr + 1) / b.div[1]) * yH;
        const targetCol = entry.col ?? matchOut?.col;
        if (targetCol !== undefined && b.div[0] > 1) {
          const cc = Math.max(0, Math.min(b.div[0] - 1, targetCol));
          const cellX0 = b.x0 + (cc / b.div[0]) * xW;
          const cellX1 = b.x0 + ((cc + 1) / b.div[0]) * xW;
          cx0 = cellX0 * (1 - landU) + b.x0 * landU;
          cx1 = cellX1 + (b.x1 - cellX1) * landU;
        }
      } else {
        const col = entry.col ?? matchOut?.col ?? focusCol;
        const hasCols = b.div[0] > 1;
        const rowSpec = entry.row ?? matchOut?.row;
        const hasRows = b.div[1] > 1 && rowSpec !== undefined;
        cx0 = hasCols ? b.x0 + (Math.max(0, Math.min(b.div[0] - 1, col)) / b.div[0]) * xW : b.x0;
        cx1 = hasCols ? b.x0 + ((Math.max(0, Math.min(b.div[0] - 1, col)) + 1) / b.div[0]) * xW : b.x1;
        if (hasRows) {
          const rr = Math.max(0, Math.min(b.div[1] - 1, rowSpec));
          cy1 = b.y1 - (rr / b.div[1]) * yH;
          cy0 = b.y1 - ((rr + 1) / b.div[1]) * yH;
        } else if (entry.rowFrac !== undefined) {
          const rf = clamp01(entry.rowFrac);
          const span = Math.max(yH * 0.16, yH / Math.max(1, Math.min(8, b.div[1])));
          const midY = b.y1 - rf * yH;
          cy0 = Math.max(b.y0, midY - span * 0.5);
          cy1 = Math.min(b.y1, midY + span * 0.5);
        }
      }
      const headIdx = entry.head ?? matchOut?.head;
      const [z0, z1] = headIdx !== undefined ? slabZRange(b, headIdx) : [b.z0, b.z1];
      const isGapped = headIdx !== undefined && b.headGap > 0 && b.div[2] > 1;
      const renderZ = isGapped ? Math.max(z1 - z0, ((b.z1 - b.z0) / b.div[2]) * 0.9) + 0.22 : (z1 - z0) + 0.16;
      const czBias = isGapped && headIdx === 0 ? 0.06 : 0;
      const hex = P[b.comp]?.[0] || '#E04F26';
      placeHighlightBox(
        singleCellPool[singleIdxRef.i++],
        (cx0 + cx1) * 0.5,
        (cy0 + cy1) * 0.5,
        (z0 + z1) * 0.5 + czBias,
        (cx1 - cx0) * 1.03,
        (cy1 - cy0) * 1.03,
        renderZ,
        hex,
        fillOp,
        0.96,
      );
      return;
    }
    // 'prefix' or 'sweep'
    if (modeKind === 'prefix' && b.div[1] > 1 && entry.row !== undefined && b.orient !== 'row') {
      look.setRecv(b.id, 1);
      look.grow(b.id, 0, 0, axis);
      const rr = Math.max(0, Math.min(b.div[1] - 1, entry.row));
      const cSpan = Math.min(b.div[0], Math.max(0.18, (entry.col ?? 0) + 0.85));
      placeBlockCellBox(
        b,
        { colStart: 0, colEnd: cSpan, rowStart: rr, rowEnd: rr + 1, head: entry.head ?? 0, fillOp: 0.84, edgeOp: 0.96 },
        singleIdxRef,
      );
      if (entry.keepCol !== undefined && cSpan < entry.keepCol + 0.95) {
        const kr = entry.keepRow ?? rr;
        placeBlockCellBox(
          b,
          { colStart: entry.keepCol, colEnd: entry.keepCol + 1, rowStart: kr, rowEnd: kr + 1, head: entry.head ?? 0, fillOp: 0.88, edgeOp: 0.96 },
          singleIdxRef,
        );
      }
      return;
    }
    const isRow = entry.axis === 'row' || (entry.axis !== 'col' && b.orient === 'row');
    const nW = isRow ? Math.max(1, b.div[1]) : Math.max(1, b.div[0]);
    const nS = Math.max(1, b.div[2]);
    // MoE expert-slab sweep (axis === 'head'): lock 3D frontier slab & full row/col directly to entry.head (kPick)!
    if (entry.axis === 'head' && nS > 1) {
      if (frac >= 0.98) {
        look.setRecv(b.id, 0);
        look.grow(b.id, null, 1, axis);
        return;
      }
      look.setRecv(b.id, 1);
      const startHead = entry.keepHead === 0 ? 1 : 0;
      const fallbackHead = Math.min(nS - 1, Math.floor(startHead + clamp01(frac) * (nS - startHead)));
      const targetHead = entry.head !== undefined ? Math.max(0, Math.min(nS - 1, entry.head)) : fallbackHead;
      look.grow(b.id, targetHead, 1, axis);
      if (isRow && entry.row !== undefined) {
        placeBlockCellBox(
          b,
          { rowStart: entry.row, rowEnd: entry.row + 1, head: targetHead, fillOp: 0.82, edgeOp: 0.98 },
          singleIdxRef,
        );
      } else if (!isRow && entry.col !== undefined) {
        placeBlockCellBox(
          b,
          { colStart: entry.col, colEnd: entry.col + 1, head: targetHead, fillOp: 0.82, edgeOp: 0.98 },
          singleIdxRef,
        );
      }
      return;
    }
    look.setRecv(b.id, 1);
    const hasKeepWord = !isRow ? entry.keepCol !== undefined : entry.keepRow !== undefined;
    // Keep already-landed word 5 (from `place`) solidly anchored so it NEVER vanishes when `sweep` starts!
    if (modeKind === 'sweep' && frac < 0.98 && hasKeepWord) {
      if (isRow) {
        placeBlockCellBox(
          b,
          { rowStart: entry.keepRow, rowEnd: entry.keepRow + 1, head: entry.keepHead, allHeads: entry.keepHead === undefined, fillOp: 0.86, edgeOp: 0.96 },
          singleIdxRef,
        );
      } else {
        placeBlockCellBox(
          b,
          { colStart: entry.keepCol, colEnd: entry.keepCol + 1, head: entry.keepHead, allHeads: entry.keepHead === undefined, fillOp: 0.86, edgeOp: 0.96 },
          singleIdxRef,
        );
      }
    }
    if (modeKind === 'prefix') {
      look.grow(b.id, null, 1, axis);
      const wIdx = Math.max(0, Math.min(nW - 1, (isRow ? entry.row : entry.col) ?? focusCol));
      const sIdx = Math.max(0, Math.min(nS - 1, entry.head ?? (nS - 1)));
      const chFrac = isRow && entry.col !== undefined && b.div[0] > 1
        ? clamp01((entry.col + frac) / b.div[0])
        : Math.max(0.04, frac);
      look.front(b.id, isRow ? 4 : 5, wIdx, sIdx, Math.max(0.04, chFrac), 0);
      return;
    }
    if (frac <= 0.005) {
      look.grow(b.id, 0, 0, axis);
      return;
    }
    if (frac >= 0.98) {
      look.setRecv(b.id, 0);
      look.grow(b.id, null, 1, axis);
      return;
    }
    const sweepWords = hasKeepWord && nW > 1 ? nW - 1 : nW;
    if (nW > 1) {
      const isGappedStack = b.headGap > 0 && b.alt === 'z' && nS > 1;
      if (isGappedStack && entry.head !== undefined) {
        // Lock 3D head-depth frontier gk === entry.head AND word frontier === entry.col (zero 8B Seg 4 head-frontier mismatch!)
        const targetH = Math.max(0, Math.min(nS - 1, entry.head));
        const activeW = Math.max(0, Math.min(nW - 1, (isRow ? entry.row : entry.col) ?? Math.floor(frac * sweepWords)));
        const subW = (clamp01(frac) * sweepWords) % 1;
        const wFill = clamp01((activeW + 0.42 + 0.58 * subW) / nW);
        look.grow(b.id, targetH, Math.max(0.08, wFill), axis);
        placeBlockCellBox(
          b,
          isRow
            ? { rowStart: activeW, rowEnd: activeW + 1, head: targetH, fillOp: 0.8, edgeOp: 0.96 }
            : { colStart: activeW, colEnd: activeW + 1, head: targetH, fillOp: 0.8, edgeOp: 0.96 },
          singleIdxRef,
        );
      } else {
        const wordFillFrac = clamp01((frac * sweepWords) / nW);
        look.grow(b.id, isGappedStack ? -1 : 0, Math.max(0.03, wordFillFrac), axis);
      }
      return;
    }
    look.grow(b.id, null, 1, axis);
    look.front(b.id, isRow ? 4 : 5, 0, 0, Math.max(0.04, frac), 0);
  }

  function fracBand(val, span = 0.14) {
    if (Array.isArray(val) && val.length >= 2) {
      const a = clamp01(val[0]);
      const b = Math.max(a + 0.04, clamp01(val[1]));
      return [a, b];
    }
    if (typeof val === 'number' && Number.isFinite(val)) {
      const c = clamp01(val);
      return [Math.max(0, c - span * 0.5), Math.min(1, c + span * 0.5)];
    }
    return null;
  }

  function applyWeightFocus(b, wf, activeHeadHint, expertIdxRef) {
    if (!b || !wf) return;
    const colB = fracBand(wf.colFrac, 0.16);
    const rowB = fracBand(wf.rowFrac, 0.16);
    const x0 = colB ? colB[0] * b.div[0] : 0;
    const x1 = colB ? Math.max(x0 + 0.08, colB[1] * b.div[0]) : b.div[0];
    const y0 = rowB ? rowB[0] * b.div[1] : 0;
    const y1 = rowB ? Math.max(y0 + 0.08, rowB[1] * b.div[1]) : b.div[1];
    const hasHead = wf.head !== undefined && b.div[2] > 1;
    const z0 = hasHead ? Math.max(0, Math.min(b.div[2] - 1, wf.head)) : 0;
    const z1 = hasHead ? z0 + 0.999 : b.div[2];
    const isSubSlice = hasHead || Boolean(rowB) || Boolean(colB);
    if (isSubSlice) {
      look.dimOne(b.id, 0.34);
      look.focus(b.id, [[x0, y0, z0], [x1, y1, z1]], 0);
    } else if (Array.isArray(wf.expertSlabs) && wf.expertSlabs.length > 0) {
      look.dimOne(b.id, 0.34);
      look.focus(b.id, null, 0);
    }
    if (Array.isArray(wf.expertSlabs) && wf.expertSlabs.length > 0 && b.div[2] > 1) {
      const primarySlab = wf.head ?? activeHeadHint ?? wf.expertSlabs[0];
      const baseHex = P[b.comp]?.[0] || '#D4722C';
      const sigHex = currentTheme === 'basalt' ? '#FF6842' : '#E04F26';
      for (const rawSlab of wf.expertSlabs) {
        if (expertIdxRef.i >= expertHighlightPool.length) break;
        const si = Math.max(0, Math.min(b.div[2] - 1, Math.round(rawSlab)));
        const [sz0, sz1] = slabZRange(b, si);
        const isPrimary = si === primarySlab;
        placeHighlightBox(
          expertHighlightPool[expertIdxRef.i++],
          (b.x0 + b.x1) * 0.5,
          (b.y0 + b.y1) * 0.5,
          (sz0 + sz1) * 0.5,
          (b.x1 - b.x0) + 0.52,
          (b.y1 - b.y0) + 0.52,
          (sz1 - sz0) + 0.18,
          isPrimary ? sigHex : baseHex,
          isPrimary ? 0.34 : 0.2,
          isPrimary ? 1.0 : 0.9,
        );
      }
    }
  }

  const grid6RowIndices = (rIdx) => [
    ...new Set(W < 540 ? [rIdx] : H < 500 ? [0, 2, rIdx] : [0, 1, 2, 3, 4, 5]),
  ];

  function buildTrayHtml(vis) {
    const t = vis.tray;
    if (!t) return '';
    const ph = vis.phase;
    const pu = clamp01(vis.phaseU ?? 0);
    const reveal = ph === 'pick' ? 0.35 : ph === 'pull' ? 0.45 + 0.55 * ease(pu) : 1;
    const sq = (comp, isWeight = false) => {
      const hex = onCard(P[comp]?.[isWeight ? 1 : 0] || P.attn[0]);
      return `<i class="dc-sq" style="background:${hex};border-color:${deep(hex)}"></i>`;
    };

    if (t.kind === 'tok_chips') {
      const chips = QWEN_TOKENS.map((tk, idx) => {
        const cls = idx === t.active ? 'dc-chip on' : idx <= t.upto ? 'dc-chip' : 'dc-chip dim';
        return `<span class="${cls}">${tk.text} → #${tk.id}</span>`;
      }).join('');
      return `<div class="dc-chips">${chips}</div><div class="dc-sum active">${t.sumHtml}</div>`;
    }

    if (t.kind === 'moe_chips') {
      const chips = t.picks
        .map((p, idx) => `<span class="dc-chip ${idx === t.activeIdx ? 'on' : ''}">#${p.id} w=${p.weight.toFixed(2)}</span>`)
        .join('');
      return `<div class="dc-chips">${chips}<span class="dc-chip dim">其余 120 专家休眠 (0 FLOPs)</span></div><div class="dc-sum active">${t.sumHtml}</div>`;
    }

    if (t.kind === 'cascade') {
      const tags = [0, 1, 2, Math.floor(t.numLayers * 0.5), t.numLayers - 1];
      const chips = tags
        .map((l) => `<span class="dc-chip ${l <= t.curL ? 'on' : ''}">L${String(l).padStart(2, '0')}</span>`)
        .join('<span class="dc-op">→</span>');
      const pct = Math.min(100, Math.round(((t.curL + 1) / t.numLayers) * 100));
      return `<div class="dc-chips" style="align-items:center">${chips}</div>
        <div class="dc-bar-row"><span class="dc-bar-lbl">KV 累积</span><div class="dc-bar-trk"><div class="dc-bar-fill" style="width:${pct}%"></div></div><span class="dc-bar-val">${t.cumKv}/${t.totalKv} KiB</span></div>
        <div class="dc-sum active">${t.sumHtml}</div>`;
    }

    if (t.kind === 'bars') {
      const maxRows = H < 500 ? 3 : t.bars.length;
      const rows = t.bars
        .slice(0, maxRows)
        .map(([lbl, frac, valTxt]) => {
          const wPct = Math.round(clamp01(frac * reveal) * 100);
          return `<div class="dc-bar-row"><span class="dc-bar-lbl">${lbl}</span><div class="dc-bar-trk"><div class="dc-bar-fill" style="width:${wPct}%"></div></div><span class="dc-bar-val">${valTxt}</span></div>`;
        })
        .join('');
      return `${rows}<div class="dc-sum active">${t.sumHtml}</div>`;
    }

    if (t.kind === 'grid6') {
      const rIdx = t.activeRow ?? 5;
      const cLim = t.activeCol;
      const mat = t.matrix || RAW_6X6;
      const hd = ['<span>Q\\K</span>', ...QWEN_TOKENS.map((w) => `<span class="hd">${w.text}</span>`)].join('');
      const rowIndices = grid6RowIndices(rIdx);
      const body = rowIndices
        .map((i) => {
          const cells = [0, 1, 2, 3, 4, 5]
            .map((j) => {
              const val = mat[i]?.[j];
              if (j > i || val === null) return `<span class="mask">−∞</span>`;
              if (val === undefined) return `<span class="wait">·</span>`;
              const cls = i === rIdx ? (j === cLim ? 'hi now' : 'hi') : '';
              return `<span class="${cls}">${Number(val).toFixed(2)}</span>`;
            })
            .join('');
          return `<span class="hd">${QWEN_TOKENS[i].text}</span>${cells}`;
        })
        .join('');
      return `<div class="dc-grid6">${hd}${body}</div><div class="dc-sum active">${t.sumHtml}</div>`;
    }

    if (t.kind === 'rope') {
      const isBasalt = currentTheme === 'basalt';
      // Standard Cartesian angle (cos right, -sin up in SVG y-down): applyNeoxRope rotates CCW by +phi
      const a0 = Math.atan2(t.qIn[1], t.qIn[0]);
      const rotAmt = ph === 'pick' ? 0 : ph === 'pull' ? ease(pu) * 0.35 : ph === 'op' || ph === 'mul' ? 0.35 + ease(pu) * 0.65 : 1;
      const dPhi = t.phi * rotAmt;
      const a1 = a0 + dPhi;
      const x0 = (23 + 16 * Math.cos(a0)).toFixed(1), y0 = (23 - 16 * Math.sin(a0)).toFixed(1);
      const x1 = (23 + 16 * Math.cos(a1)).toFixed(1), y1 = (23 - 16 * Math.sin(a1)).toFixed(1);
      const ringCol = isBasalt ? '#343C47' : '#CAC7BE';
      const beforeCol = isBasalt ? '#939BA8' : '#848C96';
      const afterCol = isBasalt ? '#FF6842' : '#E04F26';
      let arcSvg = '';
      if (Math.abs(dPhi) > 0.03) {
        const ax0 = (23 + 9.5 * Math.cos(a0)).toFixed(1), ay0 = (23 - 9.5 * Math.sin(a0)).toFixed(1);
        const ax1 = (23 + 9.5 * Math.cos(a1)).toFixed(1), ay1 = (23 - 9.5 * Math.sin(a1)).toFixed(1);
        const largeArc = Math.abs(dPhi) > Math.PI ? 1 : 0;
        const sweepFlag = dPhi >= 0 ? 0 : 1;
        arcSvg = `<path d="M${ax0} ${ay0} A9.5 9.5 0 ${largeArc} ${sweepFlag} ${ax1} ${ay1}" fill="none" stroke="${afterCol}" stroke-width="1.4" stroke-opacity="0.72"/>`;
      }
      const dial = `<svg viewBox="0 0 46 46" aria-hidden="true"><circle cx="23" cy="23" r="16" fill="none" stroke="${ringCol}" stroke-dasharray="2.2 2"/>${arcSvg}<line x1="23" y1="23" x2="${x0}" y2="${y0}" stroke="${beforeCol}" stroke-width="1.6"/><line x1="23" y1="23" x2="${x1}" y2="${y1}" stroke="${afterCol}" stroke-width="2.2"/><circle cx="${x1}" cy="${y1}" r="2.6" fill="${afterCol}"/></svg>`;
      const eqs = t.rows
        .map(([lhs, sub, res]) => `<div class="dc-row">${sq('norm')}<span class="dc-expr">${lhs}${sub ? ` <small style="color:var(--muted)">(${sub})</small>` : ''}</span><span class="dc-res">${ph === 'pick' ? '= ?' : `= ${res}`}</span></div>`)
        .join('');
      return `<div class="dc-rope">${dial}<div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:3px">${eqs}</div></div><div class="dc-sum ${ph === 'sum' || ph === 'place' || ph === 'sweep' || ph === 'done' ? 'active' : ''}">${t.sumHtml}</div>`;
    }

    // 5-phase physical operator engine for 'pairs' (pick -> pull -> mul/op -> sum collapse -> place/sweep/done)
    const maxR = W < 540 ? 2 : H < 500 ? 3 : t.rows.length;
    const shownRows = t.rows.slice(0, maxR);
    const collapse = ph === 'sum' ? ease(pu) : 0;
    const rowsHtml = shownRows
      .map(([wTxt, xTxt, resTxt], idx) => {
        let op = 1;
        let tx = 0;
        let ty = 0;
        let sc = 1;
        let showProd = true;
        let opHi = false;
        if (ph === 'pick') {
          op = 0.34;
          tx = -8;
          showProd = false;
        } else if (ph === 'pull') {
          const st = clamp01((ease(pu) * 1.35 - idx * 0.16) / 0.65);
          op = 0.36 + 0.64 * st;
          tx = (1 - st) * -10;
          showProd = false;
        } else if (ph === 'mul' || ph === 'op') {
          const st = clamp01((pu * 1.45 - idx * 0.15) / 0.55);
          op = 0.72 + 0.28 * st;
          sc = 0.96 + 0.04 * st;
          showProd = st > 0.28;
          opHi = st > 0.12;
        } else if (ph === 'sum') {
          op = 1 - collapse * 0.44;
          ty = collapse * (shownRows.length - idx) * 6.5;
          sc = 1 - collapse * 0.05;
          showProd = true;
        } else {
          op = 0.92;
        }
        const style = `opacity:${op.toFixed(2)};transform:translate(${tx.toFixed(1)}px,${ty.toFixed(1)}px) scale(${sc.toFixed(3)})`;
        const opCls = opHi ? 'dc-op hi' : 'dc-op';
        return `<div class="dc-row" style="${style}">${
          t.singleSq ? sq(t.compX) : `${sq(t.compW, true)}<span class="${opCls}">${t.op}</span>${sq(t.compX)}`
        }<span class="dc-expr">${wTxt}${xTxt ? ` ${t.op} ${xTxt}` : ''}</span><span class="dc-res${showProd && (ph === 'mul' || ph === 'op' || ph === 'sum') ? ' hi' : ''}">${showProd ? `= ${resTxt}` : '…'}</span></div>`;
      })
      .join('');
    const ell = `<div class="dc-ellipsis" style="opacity:${(1 - collapse * 0.55).toFixed(2)}${t.ellipsis ? '' : ';visibility:hidden'}">${t.ellipsis || '&nbsp;'}</div>`;
    const sumReady = ph === 'place' || ph === 'sweep' || ph === 'done' || (ph === 'sum' && pu >= SUM_REVEAL_U);
    const sumPendingTxt = ph === 'pick'
      ? `${t.sumLabel || '等待对齐输入'} = <b>?</b>`
      : ph === 'pull'
        ? `${t.sumLabel || '送入操作数'} = <b>?</b>`
        : `${t.sumLabel || '逐通道乘积累加中'} …`;
    const sumCls = sumReady ? 'dc-sum active' : 'dc-sum pending';
    return `${rowsHtml}${ell}<div class="${sumCls}">${sumReady ? t.sumHtml : sumPendingTxt}</div>`;
  }

  function syncTraySumEl(wantCls, wantHtml) {
    if (!domCache.traySum) return false;
    let changed = false;
    if (domCache.traySumCls !== wantCls) {
      domCache.traySum.className = wantCls;
      domCache.traySumCls = wantCls;
    }
    if (domCache.traySumHtml !== wantHtml) {
      domCache.traySum.innerHTML = wantHtml;
      domCache.traySumHtml = wantHtml;
      changed = true;
    }
    return changed;
  }

  /** Keyed in-place tray updater across ALL 7 tray kinds: zero 60fps innerHTML teardown or node recreation. */
  function syncTrayDom(vis) {
    const t = vis.tray;
    if (!t) {
      if (domCache.trayStructKey !== 'empty') {
        dotTrayEl.innerHTML = '';
        domCache.trayStructKey = 'empty';
        domCache.traySum = null;
        return true;
      }
      return false;
    }
    const ph = vis.phase;
    const pu = clamp01(vis.phaseU ?? 0);

    if (t.kind === 'tok_chips') {
      const structKey = 'tok_chips';
      let resized = false;
      if (domCache.trayStructKey !== structKey) {
        dotTrayEl.innerHTML = buildTrayHtml(vis);
        domCache.trayStructKey = structKey;
        domCache.trayChips = Array.from(dotTrayEl.querySelectorAll('.dc-chip'));
        domCache.traySum = dotTrayEl.querySelector('.dc-sum');
        domCache.traySumCls = 'dc-sum active';
        domCache.traySumHtml = t.sumHtml;
        resized = true;
      } else {
        for (let idx = 0; idx < domCache.trayChips.length; idx++) {
          const want = idx === t.active ? 'dc-chip on' : idx <= t.upto ? 'dc-chip' : 'dc-chip dim';
          if (domCache.trayChips[idx].className !== want) domCache.trayChips[idx].className = want;
        }
        if (syncTraySumEl('dc-sum active', t.sumHtml)) resized = true;
      }
      return resized;
    }

    if (t.kind === 'moe_chips') {
      const structKey = `moe_chips:${t.picks.map((p) => p.id).join(',')}`;
      let resized = false;
      if (domCache.trayStructKey !== structKey) {
        dotTrayEl.innerHTML = buildTrayHtml(vis);
        domCache.trayStructKey = structKey;
        domCache.trayChips = Array.from(dotTrayEl.querySelectorAll('.dc-chip'));
        domCache.traySum = dotTrayEl.querySelector('.dc-sum');
        domCache.traySumCls = 'dc-sum active';
        domCache.traySumHtml = t.sumHtml;
        resized = true;
      } else {
        for (let idx = 0; idx < t.picks.length; idx++) {
          const chipEl = domCache.trayChips[idx];
          if (!chipEl) continue;
          const want = idx === t.activeIdx ? 'dc-chip on' : 'dc-chip';
          if (chipEl.className !== want) chipEl.className = want;
        }
        if (syncTraySumEl('dc-sum active', t.sumHtml)) resized = true;
      }
      return resized;
    }

    if (t.kind === 'cascade') {
      const tags = [0, 1, 2, Math.floor(t.numLayers * 0.5), t.numLayers - 1];
      const structKey = `cascade:${t.numLayers}`;
      let resized = false;
      if (domCache.trayStructKey !== structKey) {
        dotTrayEl.innerHTML = buildTrayHtml(vis);
        domCache.trayStructKey = structKey;
        domCache.trayChips = Array.from(dotTrayEl.querySelectorAll('.dc-chip'));
        domCache.trayCascadeFill = dotTrayEl.querySelector('.dc-bar-fill');
        domCache.trayCascadeVal = dotTrayEl.querySelector('.dc-bar-val');
        domCache.traySum = dotTrayEl.querySelector('.dc-sum');
        domCache.traySumCls = 'dc-sum active';
        domCache.traySumHtml = t.sumHtml;
        resized = true;
      } else {
        for (let idx = 0; idx < tags.length; idx++) {
          const chipEl = domCache.trayChips[idx];
          if (!chipEl) continue;
          const want = tags[idx] <= t.curL ? 'dc-chip on' : 'dc-chip';
          if (chipEl.className !== want) chipEl.className = want;
        }
        const pct = `${Math.min(100, Math.round(((t.curL + 1) / t.numLayers) * 100))}%`;
        if (domCache.trayCascadeFill && domCache.trayCascadeFill.style.width !== pct) {
          domCache.trayCascadeFill.style.width = pct;
        }
        const kvTxt = `${t.cumKv}/${t.totalKv} KiB`;
        if (domCache.trayCascadeVal && domCache.trayCascadeVal.textContent !== kvTxt) {
          domCache.trayCascadeVal.textContent = kvTxt;
        }
        if (syncTraySumEl('dc-sum active', t.sumHtml)) resized = true;
      }
      return resized;
    }

    if (t.kind === 'bars') {
      const maxRows = H < 500 ? 3 : t.bars.length;
      const shown = t.bars.slice(0, maxRows);
      const reveal = ph === 'pick' ? 0.35 : ph === 'pull' ? 0.45 + 0.55 * ease(pu) : 1;
      const structKey = `bars:${shown.length}`;
      let resized = false;
      if (domCache.trayStructKey !== structKey) {
        dotTrayEl.innerHTML = buildTrayHtml(vis);
        domCache.trayStructKey = structKey;
        domCache.trayBars = Array.from(dotTrayEl.querySelectorAll('.dc-bar-row')).map((rowEl) => ({
          lbl: rowEl.querySelector('.dc-bar-lbl'),
          fill: rowEl.querySelector('.dc-bar-fill'),
          val: rowEl.querySelector('.dc-bar-val'),
        }));
        domCache.traySum = dotTrayEl.querySelector('.dc-sum');
        domCache.traySumCls = 'dc-sum active';
        domCache.traySumHtml = t.sumHtml;
        resized = true;
      } else {
        for (let idx = 0; idx < shown.length; idx++) {
          const item = domCache.trayBars[idx];
          if (!item) continue;
          const [lbl, frac, valTxt] = shown[idx];
          const wPct = `${Math.round(clamp01(frac * reveal) * 100)}%`;
          if (item.lbl && item.lbl.textContent !== lbl) item.lbl.textContent = lbl;
          if (item.fill && item.fill.style.width !== wPct) item.fill.style.width = wPct;
          if (item.val && item.val.textContent !== valTxt) item.val.textContent = valTxt;
        }
        if (syncTraySumEl('dc-sum active', t.sumHtml)) resized = true;
      }
      return resized;
    }

    if (t.kind === 'grid6') {
      const rIdx = t.activeRow ?? 5;
      const cLim = t.activeCol;
      const mat = t.matrix || RAW_6X6;
      const rowIndices = grid6RowIndices(rIdx);
      const structKey = `grid6:${rowIndices.length}`;
      let resized = false;
      if (domCache.trayStructKey !== structKey) {
        dotTrayEl.innerHTML = buildTrayHtml(vis);
        domCache.trayStructKey = structKey;
        const spans = Array.from(dotTrayEl.querySelectorAll('.dc-grid6 span'));
        // First 7 spans are header row; each body row has 1 header span + 6 value spans
        domCache.trayGridCells = rowIndices.map((_, rPos) => {
          const base = 7 + rPos * 7;
          return { rowHd: spans[base], cells: spans.slice(base + 1, base + 7) };
        });
        domCache.traySum = dotTrayEl.querySelector('.dc-sum');
        domCache.traySumCls = 'dc-sum active';
        domCache.traySumHtml = t.sumHtml;
        resized = true;
      } else {
        for (let rPos = 0; rPos < rowIndices.length; rPos++) {
          const i = rowIndices[rPos];
          const rec = domCache.trayGridCells[rPos];
          if (!rec) continue;
          if (rec.rowHd && rec.rowHd.textContent !== QWEN_TOKENS[i].text) rec.rowHd.textContent = QWEN_TOKENS[i].text;
          for (let j = 0; j < 6; j++) {
            const cellEl = rec.cells[j];
            if (!cellEl) continue;
            const val = mat[i]?.[j];
            let wantCls = '';
            let wantTxt = '';
            if (j > i || val === null) {
              wantCls = 'mask';
              wantTxt = '−∞';
            } else if (val === undefined) {
              wantCls = 'wait';
              wantTxt = '·';
            } else {
              wantCls = i === rIdx ? (j === cLim ? 'hi now' : 'hi') : '';
              wantTxt = Number(val).toFixed(2);
            }
            if (cellEl.className !== wantCls) cellEl.className = wantCls;
            if (cellEl.textContent !== wantTxt) cellEl.textContent = wantTxt;
          }
        }
        if (syncTraySumEl('dc-sum active', t.sumHtml)) resized = true;
      }
      return resized;
    }

    if (t.kind === 'pairs') {
      const ph = vis.phase;
      const pu = clamp01(vis.phaseU ?? 0);
      const maxR = W < 540 ? 2 : H < 500 ? 3 : t.rows.length;
      const shownRows = t.rows.slice(0, maxR);
      const structKey = JSON.stringify([maxR, t.compW, t.compX, t.op, Boolean(t.singleSq), shownRows]);
      let resized = false;
      if (domCache.trayStructKey !== structKey) {
        dotTrayEl.innerHTML = buildTrayHtml(vis);
        domCache.trayStructKey = structKey;
        domCache.trayHtml = null;
        domCache.trayRows = Array.from(dotTrayEl.querySelectorAll('.dc-row'));
        domCache.trayEllipsis = dotTrayEl.querySelector('.dc-ellipsis');
        domCache.traySum = dotTrayEl.querySelector('.dc-sum');
        domCache.traySumCls = domCache.traySum?.className || '';
        domCache.traySumHtml = domCache.traySum?.innerHTML || '';
        resized = true;
      } else {
        const collapse = ph === 'sum' ? ease(pu) : 0;
        for (let idx = 0; idx < shownRows.length; idx++) {
          const rowEl = domCache.trayRows[idx];
          if (!rowEl) continue;
          const resTxt = shownRows[idx][2];
          let op = 1, tx = 0, ty = 0, sc = 1, showProd = true, opHi = false;
          if (ph === 'pick') {
            op = 0.34; tx = -8; showProd = false;
          } else if (ph === 'pull') {
            const st = clamp01((ease(pu) * 1.35 - idx * 0.16) / 0.65);
            op = 0.36 + 0.64 * st; tx = (1 - st) * -10; showProd = false;
          } else if (ph === 'mul' || ph === 'op') {
            const st = clamp01((pu * 1.45 - idx * 0.15) / 0.55);
            op = 0.72 + 0.28 * st; sc = 0.96 + 0.04 * st; showProd = st > 0.28; opHi = st > 0.12;
          } else if (ph === 'sum') {
            op = 1 - collapse * 0.44; ty = collapse * (shownRows.length - idx) * 6.5; sc = 1 - collapse * 0.05; showProd = true;
          } else {
            op = 0.92;
          }
          rowEl.style.opacity = op.toFixed(2);
          rowEl.style.transform = `translate(${tx.toFixed(1)}px,${ty.toFixed(1)}px) scale(${sc.toFixed(3)})`;
          const opEl = rowEl.querySelector('.dc-op');
          if (opEl) opEl.classList.toggle('hi', opHi);
          const resEl = rowEl.querySelector('.dc-res');
          if (resEl) {
            const wantRes = showProd ? `= ${resTxt}` : '…';
            if (resEl.textContent !== wantRes) resEl.textContent = wantRes;
            resEl.classList.toggle('hi', showProd && (ph === 'mul' || ph === 'op' || ph === 'sum'));
          }
        }
        if (domCache.trayEllipsis) {
          const wantEll = t.ellipsis || '\u00a0';
          if (domCache.trayEllipsis.textContent !== wantEll) {
            domCache.trayEllipsis.textContent = wantEll;
          }
          domCache.trayEllipsis.style.visibility = t.ellipsis ? 'visible' : 'hidden';
          domCache.trayEllipsis.style.opacity = (1 - collapse * 0.55).toFixed(2);
        }
        if (domCache.traySum) {
          const sumReady = ph === 'place' || ph === 'sweep' || ph === 'done' || (ph === 'sum' && pu >= SUM_REVEAL_U);
          const sumPendingTxt = ph === 'pick'
            ? `${t.sumLabel || '等待对齐输入'} = <b>?</b>`
            : ph === 'pull'
              ? `${t.sumLabel || '送入操作数'} = <b>?</b>`
              : `${t.sumLabel || '逐通道乘积累加中'} …`;
          const wantCls = sumReady ? 'dc-sum active' : 'dc-sum pending';
          const wantHtml = sumReady ? t.sumHtml : sumPendingTxt;
          if (domCache.traySumCls !== wantCls) {
            domCache.traySum.className = wantCls;
            domCache.traySumCls = wantCls;
          }
          if (domCache.traySumHtml !== wantHtml) {
            domCache.traySum.innerHTML = wantHtml;
            domCache.traySumHtml = wantHtml;
            resized = true;
          }
        }
      }
      return resized;
    }

    if (t.kind === 'rope') {
      const structKey = `rope:${currentTheme}:${t.rows.map((r) => `${r[0]}|${r[1] || ''}`).join(';')}`;
      const isBasalt = currentTheme === 'basalt';
      const afterCol = isBasalt ? '#FF6842' : '#E04F26';
      const a0 = Math.atan2(t.qIn[1], t.qIn[0]);
      const rotAmt = ph === 'pick' ? 0 : ph === 'pull' ? ease(pu) * 0.35 : ph === 'op' || ph === 'mul' ? 0.35 + ease(pu) * 0.65 : 1;
      const dPhi = t.phi * rotAmt;
      const a1 = a0 + dPhi;
      const x0 = (23 + 16 * Math.cos(a0)).toFixed(1), y0 = (23 - 16 * Math.sin(a0)).toFixed(1);
      const x1 = (23 + 16 * Math.cos(a1)).toFixed(1), y1 = (23 - 16 * Math.sin(a1)).toFixed(1);
      let resized = false;
      if (domCache.trayStructKey !== structKey) {
        dotTrayEl.innerHTML = buildTrayHtml(vis);
        domCache.trayStructKey = structKey;
        const svgEl = dotTrayEl.querySelector('.dc-rope svg');
        let arcEl = svgEl?.querySelector('path');
        if (svgEl && !arcEl) {
          arcEl = document.createElementNS(SVGNS, 'path');
          arcEl.setAttribute('fill', 'none');
          arcEl.setAttribute('stroke', afterCol);
          arcEl.setAttribute('stroke-width', '1.4');
          arcEl.setAttribute('stroke-opacity', '0.72');
          svgEl.insertBefore(arcEl, svgEl.querySelector('line'));
        }
        const lines = svgEl ? Array.from(svgEl.querySelectorAll('line')) : [];
        const circles = svgEl ? Array.from(svgEl.querySelectorAll('circle')) : [];
        domCache.trayRope = {
          arc: arcEl,
          line0: lines[0] || null,
          line1: lines[1] || null,
          tip: circles[1] || null,
          resEls: Array.from(dotTrayEl.querySelectorAll('.dc-res')),
        };
        domCache.traySum = dotTrayEl.querySelector('.dc-sum');
        domCache.traySumCls = domCache.traySum?.className || '';
        domCache.traySumHtml = t.sumHtml;
        resized = true;
      } else if (domCache.trayRope) {
        const rp = domCache.trayRope;
        if (rp.line0) { rp.line0.setAttribute('x2', x0); rp.line0.setAttribute('y2', y0); }
        if (rp.line1) { rp.line1.setAttribute('x2', x1); rp.line1.setAttribute('y2', y1); }
        if (rp.tip) { rp.tip.setAttribute('cx', x1); rp.tip.setAttribute('cy', y1); }
        if (rp.arc) {
          if (Math.abs(dPhi) > 0.03) {
            const ax0 = (23 + 9.5 * Math.cos(a0)).toFixed(1), ay0 = (23 - 9.5 * Math.sin(a0)).toFixed(1);
            const ax1 = (23 + 9.5 * Math.cos(a1)).toFixed(1), ay1 = (23 - 9.5 * Math.sin(a1)).toFixed(1);
            rp.arc.setAttribute('d', `M${ax0} ${ay0} A9.5 9.5 0 ${Math.abs(dPhi) > Math.PI ? 1 : 0} ${dPhi >= 0 ? 0 : 1} ${ax1} ${ay1}`);
            rp.arc.style.display = '';
          } else {
            rp.arc.style.display = 'none';
          }
        }
        for (let idx = 0; idx < t.rows.length; idx++) {
          const resEl = rp.resEls[idx];
          if (!resEl) continue;
          const wantRes = ph === 'pick' ? '= ?' : `= ${t.rows[idx][2]}`;
          if (resEl.textContent !== wantRes) resEl.textContent = wantRes;
        }
        const sumCls = ph === 'sum' || ph === 'place' || ph === 'sweep' || ph === 'done' ? 'dc-sum active' : 'dc-sum';
        if (syncTraySumEl(sumCls, t.sumHtml)) resized = true;
      }
      return resized;
    }

    const fallbackKey = `other:${t.kind}:${buildTrayHtml(vis)}`;
    if (domCache.trayStructKey !== fallbackKey) {
      dotTrayEl.innerHTML = buildTrayHtml(vis);
      domCache.trayStructKey = fallbackKey;
      return true;
    }
    return false;
  }

  function syncPillDom(pillSpec, wIsData = false) {
    if (!pillSpec) {
      if (domCache.pillStructKey !== 'empty') {
        dotFormulaEl.innerHTML = '';
        domCache.pillStructKey = 'empty';
        domCache.pillValEl = null;
        return true;
      }
      return false;
    }
    const wShadeIdx = wIsData ? 0 : 1;
    const structKey = JSON.stringify([
      pillSpec.pre || '',
      pillSpec.swW || '',
      pillSpec.mid || '',
      pillSpec.swX || '',
      pillSpec.post ?? null,
      pillSpec.xFirst ?? null,
      wShadeIdx,
    ]);
    const wantVal = String(pillSpec.val ?? '');
    if (domCache.pillStructKey !== structKey || !domCache.pillValEl) {
      dotFormulaEl.innerHTML = buildPillHtml(pillSpec, wIsData);
      domCache.pillStructKey = structKey;
      domCache.pillVal = wantVal;
      domCache.pillValEl = dotFormulaEl.querySelector('b');
      return true;
    }
    if (domCache.pillVal !== wantVal) {
      domCache.pillValEl.textContent = wantVal;
      domCache.pillVal = wantVal;
      return true;
    }
    return false;
  }

  function buildPillHtml(pillSpec, wIsData = false) {
    if (!pillSpec) return '';
    const wShadeIdx = wIsData ? 0 : 1;
    const swW = pillSpec.swW
      ? `<i class="sw row" style="background:${onCard(P[pillSpec.swW]?.[wShadeIdx] || P.attn[wShadeIdx])}"></i>`
      : '';
    const swX = pillSpec.swX
      ? `<i class="sw col" style="background:${onCard(P[pillSpec.swX]?.[0] || P.attn[0])}"></i>`
      : '';
    if (pillSpec.swW && pillSpec.swX && pillSpec.post !== undefined) {
      const xFirst =
        pillSpec.xFirst !== undefined
          ? Boolean(pillSpec.xFirst)
          : pillSpec.pre === '' && (pillSpec.mid.includes('÷') || pillSpec.mid.includes('w_k'));
      return xFirst
        ? `${pillSpec.pre}${swX}${pillSpec.mid}${swW}${pillSpec.post}<b>${pillSpec.val}</b>`
        : `${pillSpec.pre}${swW}${pillSpec.mid}${swX}${pillSpec.post}<b>${pillSpec.val}</b>`;
    }
    return `${pillSpec.pre || ''}${swW}${swX}${pillSpec.mid || ''}<b>${pillSpec.val}</b>`;
  }

  function focusSegment(seg, beatIdx = 0, beatFrac = 1, instantCam = false) {
    if (!seg) return showWhole(instantCam);
    const segChanged = seg.n !== lastSegN;
    lastSegN = seg.n;
    curSegRef = seg;
    curBeatRef = beatIdx;
    curFracRef = clamp01(beatFrac);
    host.classList.add('inseg');
    viewsEl.querySelectorAll('button[data-cam]').forEach((btn) => btn.classList.remove('on'));

    const keep = new Set(seg.focusIds);
    const writes = new Set(seg.writeIds || []);
    const reads = new Set(seg.readIds || []);
    const recvs = new Set(seg.recvIds || []);
    for (const rId of recvs) keep.add(rId);
    if (keep.has('topk_prob')) keep.add('topk_idx');
    if (writes.has('topk_prob')) writes.add('topk_idx');
    if (variant === '30b-a3b' && seg.n === 12 && data.B.moe_down) {
      keep.add('moe_down');
      writes.add('moe_down');
    }
    if (seg.n === 15 && data.B.gamma_final) {
      keep.add('gamma_final');
      reads.add('gamma_final');
    }
    if (keep.has('layer_stack')) {
      for (const sid of data.stackIds) {
        keep.add(sid);
        if (writes.has('layer_stack')) writes.add(sid);
      }
    }
    const vis = getStepVisual(seg.n, beatIdx, curFracRef, spec);
    const activeStackId = seg.n === 14 && vis.stems?.o?.id ? vis.stems.o.id : null;
    const beatStemIds = [vis.stems?.w?.id, vis.stems?.x?.id, vis.stems?.w2?.id, vis.stems?.x2?.id, vis.stems?.o?.id].filter(
      (id) => id && data.B[id],
    );
    const beatDimIds = Array.isArray(vis.dims) ? vis.dims.map((d) => d?.[0]).filter((id) => id && data.B[id]) : [];
    const labelKeep =
      Array.isArray(vis.camFocusIds) && vis.camFocusIds.length > 0 && vis.phase !== 'done' && beatStemIds.length > 0
        ? new Set([...beatStemIds, ...beatDimIds])
        : Array.isArray(vis.camFocusIds) && vis.camFocusIds.length > 0 && vis.phase !== 'done'
          ? new Set([...vis.camFocusIds.filter((id) => data.B[id]), ...beatStemIds])
          : keep;
    syncLabelVisibility(labelKeep, activeStackId);
    const focusCol = vis.focusWord ?? 5;
    const segBeats = beatsForSeg(seg, variant);
    const nBeats = Math.max(1, segBeats.length);
    const segProg = (beatIdx + curFracRef) / nBeats;
    const groups = writeGroupsFor(seg);

    hideAll3DHighlights();
    const singleIdxRef = { i: 0 };
    const expertIdxRef = { i: 0 };
    const packetIdxRef = { i: 0 };

    const frontMap = new Map();
    if (Array.isArray(vis.front)) {
      for (const entry of vis.front) {
        if (entry?.id) frontMap.set(entry.id, entry);
      }
    }

    const weightFocusMap = new Map();
    if (Array.isArray(vis.weightFocus)) {
      for (const wf of vis.weightFocus) {
        if (wf?.id) weightFocusMap.set(wf.id, wf);
      }
    } else {
      for (const st of [vis.stems?.w, vis.stems?.w2]) {
        if (st?.id && data.B[st.id]?.kind === 'weight' && !weightFocusMap.has(st.id)) {
          const wf = { id: st.id };
          if (st.head !== undefined) wf.head = st.head;
          if (st.rowFrac !== undefined) wf.rowFrac = [Math.max(0, st.rowFrac - 0.08), Math.min(1, st.rowFrac + 0.08)];
          weightFocusMap.set(st.id, wf);
        }
      }
    }

    for (const b of data.blocks) {
      const hit = keep.has(b.id);
      const axis = b.orient === 'row' ? 1 : 0;
      look.dimOne(b.id, hit ? 0 : 0.56);
      look.focus(b.id, null, 0);

      // Weight slice & MoE expert slab focus (keep vibrant semantic color while highlighting active slice + focusStroke)
      const wf = weightFocusMap.get(b.id);
      if (wf && vis.phase !== 'done') {
        applyWeightFocus(b, wf, vis.stems?.w?.head, expertIdxRef);
      } else if (reads.has(b.id) && b.kind === 'data' && vis.phase !== 'done') {
        const stemMatch = [vis.stems?.x, vis.stems?.x2, vis.stems?.w].find((s) => s?.id === b.id);
        const rHead = stemMatch?.head;
        const z0 = rHead !== undefined && b.div[2] > 1 ? Math.max(0, Math.min(b.div[2] - 1, rHead)) : 0;
        const z1 = rHead !== undefined && b.div[2] > 1 ? z0 + 0.999 : b.div[2];
        let box;
        if (b.orient === 'row') {
          const rRow = Math.max(0, Math.min(b.div[1] - 1, stemMatch?.row ?? stemMatch?.col ?? focusCol));
          box = [[0, rRow, z0], [b.div[0], rRow + 1, z1]];
        } else if (b.id === 'attn_scores' && stemMatch?.row !== undefined) {
          const qRow = Math.max(0, Math.min(b.div[1] - 1, stemMatch.row));
          box = [[0, qRow, z0], [b.div[0], qRow + 1, z1]];
        } else {
          const rCol = Math.max(0, Math.min(b.div[0] - 1, stemMatch?.col ?? focusCol));
          box = [[rCol, 0, z0], [rCol + 1, b.div[1], z1]];
        }
        look.dimOne(b.id, 0.38);
        look.focus(b.id, box, 0);
      }

      // Explicit per-block frontier from vis.front takes top priority
      const fEntry = frontMap.get(b.id);
      if (fEntry) {
        applyFrontEntry(b, fEntry, focusCol, singleIdxRef, vis.stems?.o || null);
        continue;
      }

      if (recvs.has(b.id) && !writes.has(b.id)) {
        look.setRecv(b.id, 1);
        look.grow(b.id, 0, 0, axis);
        continue;
      }
      if (!writes.has(b.id)) {
        const writeSegN = segOrderByBlock.get(b.id);
        const isFutureUncomputed = b.kind !== 'weight' && writeSegN !== undefined && writeSegN > seg.n;
        if (isFutureUncomputed) {
          // Downstream uncomputed tensor/layer: render as empty architectural receiving slot (never pre-filled!)
          look.setRecv(b.id, 0);
          look.grow(b.id, 0, 0, axis);
        } else {
          look.setRecv(b.id, 0);
          look.grow(b.id, null, 1, axis);
        }
        continue;
      }
      if (seg.n === 14 && data.stackIds.length > 0) {
        const sIdx = data.stackIds.indexOf(b.id);
        if (sIdx >= 0) {
          const sweep = clamp01((segProg - 0.1) / 0.8) * data.stackIds.length - sIdx;
          applyBlockWriteProgress(b, clamp01(sweep));
          continue;
        }
      }
      if (groups) {
        const gi = groups.findIndex((g) => g.includes(b.id));
        const gFrac = nBeats / groups.length;
        const gStart = gi * gFrac;
        const gEnd = (gi + 1) * gFrac;
        const pos = beatIdx + curFracRef;
        if (gi >= 0 && pos >= gEnd - 0.02) applyBlockWriteProgress(b, 1);
        else if (gi >= 0 && pos < gStart) { look.setRecv(b.id, 1); look.grow(b.id, 0, 0, axis); }
        else {
          const u = clamp01((pos - gStart) / Math.max(0.2, gEnd - gStart));
          applyFrontEntry(b, { id: b.id, mode: u < 0.2 ? 'empty' : 'sweep', frac: clamp01((u - 0.2) / 0.78) }, focusCol, singleIdxRef);
        }
      } else if (vis.phase === 'pick' || vis.phase === 'pull' || vis.phase === 'mul' || vis.phase === 'op' || vis.phase === 'sum') {
        look.setRecv(b.id, 1);
        look.grow(b.id, 0, 0, axis);
      } else if (vis.phase === 'place') {
        applyFrontEntry(b, { id: b.id, mode: 'single', col: focusCol, frac: ease(vis.phaseU) }, focusCol, singleIdxRef);
      } else if (vis.phase === 'sweep') {
        applyFrontEntry(b, { id: b.id, mode: 'sweep', frac: vis.phaseU }, focusCol, singleIdxRef);
      } else {
        look.setRecv(b.id, 0);
        look.grow(b.id, null, 1, axis);
      }
    }

    activeKeepSet = keep;
    // Only highlight 3D arrows relevant to the current Beat (avoid cluttering the scene with double arrows)
    const beatActiveIds = new Set(
      [vis.stems?.w?.id, vis.stems?.x?.id, vis.stems?.w2?.id, vis.stems?.x2?.id, vis.stems?.o?.id].filter(Boolean),
    );
    const seg14Reached =
      seg.n === 14 && vis.activeStackSlab !== undefined
        ? new Set(['residual_out', ...data.stackIds.slice(0, vis.activeStackSlab + 1)])
        : null;
    activeArrowKeepFn = (it) => {
      if (seg14Reached) return seg14Reached.has(it.from) && seg14Reached.has(it.to);
      if (vis.phase === 'done') return keep.has(it.from) && keep.has(it.to);
      if (beatActiveIds.size >= 2) return beatActiveIds.has(it.from) && beatActiveIds.has(it.to);
      return keep.has(it.from) && keep.has(it.to);
    };
    arrowBatch.syncDim(activeArrowKeepFn, pageCol, 0.84);

    // Deterministic 3D sliding data packets strictly sharing 3D connector polylines & arriving BEFORE target reveal
    const dstId = vis.stems?.o?.id;
    if (dstId && vis.phase !== 'done') {
      let pktFrac = -1;
      if (vis.phase === 'pull') {
        pktFrac = 0.04 + 0.92 * ease(vis.phaseU);
      } else if (seg.n === 14 && (vis.phase === 'sweep' || vis.phase === 'place')) {
        const activeFront = frontMap.get(dstId);
        const lf = clamp01(activeFront?.frac ?? vis.phaseU);
        if (lf < 0.78) pktFrac = clamp01(lf / 0.78);
      } else if (
        vis.phase === 'mul' &&
        ((seg.n === 12 && (beatIdx === 2 || beatIdx === 3 || beatIdx === 6 || beatIdx === 9)) ||
          (seg.n === 9 && beatIdx === 2) ||
          (seg.n === 8 && beatIdx === 3))
      ) {
        pktFrac = 0.06 + 0.9 * ease(vis.phaseU);
      }
      if (pktFrac >= 0) {
        const srcSpecs = [vis.stems?.x, vis.stems?.w, vis.stems?.x2, vis.stems?.w2].filter((s) => s?.id);
        for (const sp of srcSpecs) {
          if (packetIdxRef.i >= arrowPacketPool.length) break;
          const poly = arrowPathByPair.get(`${sp.id}->${dstId}`);
          if (!poly || poly.len < 2) continue;
          const pose = evalPolyline3D(poly, pktFrac);
          if (!pose) continue;
          const srcB = data.B[sp.id];
          const pHex = P[sp.comp || srcB?.comp]?.[srcB?.kind === 'weight' ? 1 : 0] || '#E04F26';
          const slot = arrowPacketPool[packetIdxRef.i++];
          const pLen = Math.min(4.0, Math.max(1.9, poly.len * 0.11));
          const pWid = Math.max(1.4, (poly.w || 2.1) * 0.9);
          placeHighlightBox(slot, pose.x, pose.y, pose.z, pLen, pWid, 1.3, pHex, 0.88, 0.98);
          slot.mesh.rotation.z = pose.ang;
        }
      }
    }

    const camSubKey = `${seg.n}:${vis.camKey || 'seg'}`;
    if (segChanged) {
      userMovedCam = false;
    }
    if (segChanged || (camSubKey !== lastCamSubKey && !userMovedCam)) {
      lastCamSubKey = camSubKey;
      const rawCamIds = vis.camFocusIds || seg.cameraIds || seg.focusIds;
      const camIds = new Set(rawCamIds);
      if (!vis.camFocusIds) {
        if (camIds.has('topk_prob')) camIds.add('topk_idx');
        if (variant === '30b-a3b' && seg.n === 12 && data.B.moe_down) camIds.add('moe_down');
        if (seg.n === 15 && data.B.gamma_final) camIds.add('gamma_final');
        if (camIds.has('layer_stack')) for (const sid of data.stackIds) camIds.add(sid);
      }
      activeFocusBlocks = data.blocks.filter((b) => camIds.has(b.id));
      fitSegmentCamera(activeFocusBlocks, instantCam, segChanged ? 480 : 420);
    }

    dirty = true;
    scheduleFrame();
  }

  function deoverlapElidedLabels() {
    const pad = 5;
    const primary = [];
    const elidedMap = new Map();
    for (const l of view.labels || []) {
      if (!l.vis || !l.rect) continue;
      if (l.el.classList.contains('trunc')) elidedMap.set(l.el, l);
      else primary.push(l.rect);
    }
    const keptElided = [];
    for (const e of elidedEntries) {
      const l = elidedMap.get(e.el);
      if (!l || !l.vis || !l.rect) continue;
      const r = l.rect;
      const hitRect = (p) =>
        r.left - pad < p.right && p.left < r.right + pad && r.top - pad < p.bottom && p.top < r.bottom + pad;
      if (primary.some(hitRect) || keptElided.some(hitRect)) {
        l.vis = false;
        l.rect = null;
      } else {
        keptElided.push(r);
      }
    }
  }

  function renderComputationLens(uiSnapshot = null) {
    if (!curSegRef) {
      hideLensOverlay();
      dotcard.style.display = 'none';
      dotpill.style.display = 'none';
      return;
    }
    targetState = null;
    const seg = curSegRef;
    const isBasalt = currentTheme === 'basalt';
    const strokeOf = (hex) => (isBasalt ? liftBasalt(hex) : deep(hex));
    const vis = getStepVisual(seg.n, curBeatRef, curFracRef, spec);
    const curComp = segComp(seg, variant);
    const compAccent = STAGE_ACCENTS[curComp] || (isBasalt ? '#FF6842' : '#E04F26');
    const outStroke = isBasalt ? '#FF6842' : deep(compAccent);
    dotcard.style.setProperty('--dot-accent', isBasalt ? liftBasalt(compAccent) : compAccent);
    dotlayer.style.setProperty('--dot-out', outStroke);
    const arrowPath = svg.querySelector('#dotarrow-path');
    if (arrowPath) {
      arrowPath.setAttribute('fill', outStroke);
      arrowPath.setAttribute('stroke', isBasalt ? 'rgba(11,13,16,.92)' : 'rgba(247,246,242,.94)');
    }

    // 1. Seg 1 floating BPE token badges right above token_ids [6] (evenly spaced so 6 badges never collide!)
    let showedTokBadges = false;
    if (seg.n === 1 && data.B.token_ids) {
      const tb = data.B.token_ids;
      const [cxTok, topTok, ok] = px3((tb.x0 + tb.x1) * 0.5, tb.y1 + 5.8, 0.3);
      if (ok) {
        showedTokBadges = true;
        const cwEst = cardWidthOf();
        const maxTokSpan = W >= 540 && W < 860 ? Math.max(216, W - cwEst - 84) : W - 24;
        const pitch = Math.min(54, Math.floor(maxTokSpan / 6));
        const baseX = Math.max(pitch * 3 + 8, Math.min(W - pitch * 3 - 8, cxTok));
        const clampedY = Math.max(28, Math.min(H - 52, topTok - 2));
        for (let k = 0; k < 6; k++) {
          const sx = baseX + (k - 2.5) * pitch;
          const badge = tokBadges[k];
          badge.style.display = 'block';
          badge.style.left = `${Math.round(sx)}px`;
          badge.style.top = `${Math.round(clampedY)}px`;
          badge.dataset.sx = String(sx);
          badge.dataset.sy = String(clampedY);
          badge.classList.toggle('active', k === vis.focusWord);
        }
      }
    }
    if (!showedTokBadges) {
      for (const tb of tokBadges) tb.style.display = 'none';
    }

    // 2. Diff-guarded header + visual compute tray + swatch formula pill (eliminates 60fps innerHTML teardown & reflow)
    const cw = cardWidthOf();
    const wIsData = Boolean(vis.stems?.w?.id && data.B[vis.stems.w.id]?.kind === 'data');
    const w2IsData = Boolean(vis.stems?.w2?.id && data.B[vis.stems.w2.id]?.kind === 'data');
    let cardDirty = cw !== domCache.cw || dotcard.style.display !== 'block';
    if (domCache.tag !== vis.title) {
      dotTagEl.textContent = vis.title;
      domCache.tag = vis.title;
      cardDirty = true;
    }
    if (domCache.all !== vis.wholeHtml) {
      dotAllEl.innerHTML = vis.wholeHtml;
      domCache.all = vis.wholeHtml;
      cardDirty = true;
    }
    if (domCache.one !== vis.oneHtml) {
      dotOneEl.innerHTML = vis.oneHtml;
      domCache.one = vis.oneHtml;
      cardDirty = true;
    }
    if (syncTrayDom(vis)) {
      cardDirty = true;
    }
    if (cw !== domCache.cw) {
      dotcard.style.width = `${cw}px`;
      dotpill.style.maxWidth = `${cw}px`;
      dotFormulaEl.style.whiteSpace = W < 540 ? 'normal' : 'nowrap';
      domCache.cw = cw;
    }
    if (dotcard.style.display !== 'block') dotcard.style.display = 'block';

    const pillDirty = syncPillDom(vis.pill, wIsData) || dotpill.style.display !== 'block';
    if (dotpill.style.display !== 'block') dotpill.style.display = 'block';

    const edge = W < 540 ? 8 : 12;
    const pillGap = W < 540 ? 4 : 6;
    const preBarRaw = uiSnapshot?.rawById?.bar;
    const barRect = preBarRaw
      ? [preBarRaw.left - 8, preBarRaw.top - 12, preBarRaw.right + 8, preBarRaw.bottom + 8]
      : barBox();
    const minBarReserve = H >= 460 ? 156 : 124;
    const botSafe = barRect ? Math.max(edge, Math.min(H - 96, Math.max(minBarReserve, H - barRect[1]))) : edge;
    const botBound = Math.max(edge + 64, H - botSafe);
    // Lock per-segment desktop card min-height so sub-phase & tray switches never bounce #dotpill vertically!
    const desktopTall = W >= 540 && H >= 580;
    const baseSegMinH = !desktopTall
      ? 0
      : seg.n === 8
        ? 352
        : seg.n === 9 || (seg.n === 12 && variant === '30b-a3b')
          ? 302
          : seg.n === 16
            ? 280
            : seg.n === 7
              ? 250
              : seg.n === 1 || seg.n === 6 || seg.n === 14
                ? 240
                : 284;
    const maxCardH = Math.max(76, botBound - edge - (domCache.ph || 30) - pillGap - 4);
    const effMinH = baseSegMinH > 0 ? Math.min(maxCardH, baseSegMinH) : 0;
    const wantMinH = effMinH > 0 ? `${effMinH}px` : '';
    if (dotcard.style.minHeight !== wantMinH) {
      dotcard.style.minHeight = wantMinH;
      cardDirty = true;
    }

    if (pillDirty || cardDirty) {
      domCache.pw = Math.min(cw, dotpill.offsetWidth || 220);
      domCache.ph = dotpill.offsetHeight || 30;
      const pr = dotpill.getBoundingClientRect();
      const swRowEl0 = dotFormulaEl.querySelector('.sw.row');
      const swColEl0 = dotFormulaEl.querySelector('.sw.col');
      const valBoldEl0 = domCache.pillValEl || dotFormulaEl.querySelector('b');
      const relOf = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return r.width > 0 || r.height > 0 ? [(r.left + r.right) * 0.5 - pr.left, (r.top + r.bottom) * 0.5 - pr.top] : null;
      };
      domCache.swRowRel = relOf(swRowEl0);
      domCache.swColRel = relOf(swColEl0);
      domCache.valBoldRel = relOf(valBoldEl0);
    }
    const pw = Math.min(cw, domCache.pw);
    const ph = domCache.ph;
    const clampedMaxCardH = Math.max(76, botBound - edge - ph - pillGap - 4);
    if (domCache.maxCardH !== clampedMaxCardH) {
      dotcard.style.maxHeight = `${clampedMaxCardH}px`;
      domCache.maxCardH = clampedMaxCardH;
      cardDirty = true;
    }
    if (cardDirty) {
      domCache.ch = Math.min(clampedMaxCardH, Math.max(effMinH, dotcard.offsetHeight || 150));
      const isScrollable = dotcard.scrollHeight > clampedMaxCardH + 2;
      dotcard.classList.toggle('is-scrollable', isScrollable);
    }
    const ch = Math.min(clampedMaxCardH, Math.max(effMinH, domCache.ch));

    // 3. Pure deterministic card docking cached per (seg, camKey, W, H): zero frame-to-frame drift or Seg 8 jump!
    const dockKey = `${seg.n}:${vis.camKey || 'seg'}:${W}x${H}:${siteMode ? 1 : 0}`;
    const hasFab = Boolean(siteMode);
    const fabBox = hasFab ? [W - 76, H - 66, W, H] : null;
    const preViewsRaw = uiSnapshot?.rawById?.views;
    let viewsBox = preViewsRaw
      ? [preViewsRaw.left - 8, preViewsRaw.top - 6, preViewsRaw.right + 8, preViewsRaw.bottom + 8]
      : null;
    if (!uiSnapshot && viewsEl && viewsEl.offsetWidth > 0 && viewsEl.offsetHeight > 0) {
      const hr0 = host.getBoundingClientRect();
      const vr = viewsEl.getBoundingClientRect();
      viewsBox = [vr.left - hr0.left - 8, vr.top - hr0.top - 6, vr.right - hr0.left + 8, vr.bottom - hr0.top + 8];
    }
    const allKeepBlocks = activeFocusBlocks.length
      ? activeFocusBlocks
      : seg.focusIds.map((id) => data.B[id]).filter(Boolean);
    const tokBoxes = seg.n === 1
      ? tokBadges
          .filter((b) => b.style.display === 'block')
          .map((b) => {
            const sx = Number(b.dataset.sx || 0), sy = Number(b.dataset.sy || 0);
            return [sx - 26, sy - 30, sx + 26, sy + 2];
          })
      : [];
    const unionOf = (bxs) => [
      Math.max(4, Math.min(...bxs.map((b) => b[0]))),
      Math.max(4, Math.min(...bxs.map((b) => b[1]))),
      Math.min(W - 4, Math.max(...bxs.map((b) => b[2]))),
      Math.min(H - 4, Math.max(...bxs.map((b) => b[3]))),
    ];

    const solveDeterministicDock = (useGoalPose) => {
      const savedP = camera.position.clone();
      const savedT = controls.target.clone();
      if (useGoalPose && activeCamGoalPose) {
        camera.position.copy(activeCamGoalPose.p);
        controls.target.copy(activeCamGoalPose.t);
        camera.lookAt(controls.target);
        camera.updateMatrixWorld(true);
      }
      const keepIdSet = new Set(allKeepBlocks.map((b) => b.id));
      const spineBoxes = [];
      for (const a of data.arrows) {
        if (!a.spine || !keepIdSet.has(a.from) || !keepIdSet.has(a.to) || !Array.isArray(a.pts)) continue;
        for (let i = 1; i < a.pts.length; i++) {
          const p0 = px3(a.pts[i - 1][0], a.pts[i - 1][1], -0.8);
          const p1 = px3(a.pts[i][0], a.pts[i][1], -0.8);
          if (p0[2] && p1[2]) {
            spineBoxes.push([
              Math.min(p0[0], p1[0]) - 8,
              Math.min(p0[1], p1[1]) - 6,
              Math.max(p0[0], p1[0]) + 8,
              Math.max(p0[1], p1[1]) + 6,
            ]);
          }
        }
      }
      let goalTokBoxes = tokBoxes;
      if (seg.n === 1 && data.B.token_ids) {
        const tb = data.B.token_ids;
        const [cxT, topT, okT] = px3((tb.x0 + tb.x1) * 0.5, tb.y1 + 5.8, 0.3);
        if (okT) {
          const maxSpan = W >= 540 && W < 860 ? Math.max(216, W - cw - 84) : W - 24;
          const pt = Math.min(54, Math.floor(maxSpan / 6));
          const bX = Math.max(pt * 3 + 8, Math.min(W - pt * 3 - 8, cxT));
          const cY = Math.max(28, Math.min(H - 52, topT - 2));
          goalTokBoxes = [0, 1, 2, 3, 4, 5].map((k) => {
            const sx = bX + (k - 2.5) * pt;
            return [sx - 26, cY - 30, sx + 26, cY + 2];
          });
        }
      }
      const keepBoxes = allKeepBlocks.map(screenBox).concat(goalTokBoxes, spineBoxes);
      const lblBoxes = [];
      for (const le of labelEntries) {
        if (le.el.classList.contains('off')) continue;
        const bRef = data.B[le.id];
        if (!bRef) continue;
        const sp = labelSpecFor(bRef, mode, data.B, false, lastSegN);
        const [lx0, ly0, lok] = px3(sp.x, sp.y, sp.z);
        if (lok) lblBoxes.push([lx0 - 68, ly0 - 18, lx0 + 68, ly0 + 18]);
      }
      if (useGoalPose && activeCamGoalPose) {
        camera.position.copy(savedP);
        controls.target.copy(savedT);
        camera.lookAt(controls.target);
        camera.updateMatrixWorld(true);
      }
      const minCanon = H < 500 ? 156 : 216;
      const canonCh = Math.min(clampedMaxCardH, Math.max(effMinH, ch, minCanon));
      const canonTotalH = canonCh + pillGap + (H < 500 ? 26 : 32);
      const anchorB = keepBoxes.length ? unionOf(keepBoxes) : [W * 0.15, H * 0.2, W * 0.48, H * 0.72];
      const dockGap = W >= 740 ? 64 : W >= 540 ? 44 : 12;
      const acy = (anchorB[1] + anchorB[3]) * 0.5;
      const acx = (anchorB[0] + anchorB[2]) * 0.5;
      const clampX = (x) => Math.max(edge, Math.min(W - edge - cw, x));
      const clampY = (y) => Math.max(edge, Math.min(Math.max(edge, botBound - canonTotalH), y));
      const cands = [];
      if (W < 540) {
        const bandTop = Math.max(anchorB[3] + dockGap + 32 + pillGap, botBound - canonCh);
        cands.push([clampX(acx - cw * 0.5), Math.max(edge + 32 + pillGap, Math.min(botBound - canonCh, bandTop))]);
      } else {
        const xCols = new Set([anchorB[2] + dockGap, anchorB[2] + 92, anchorB[0] - dockGap - cw]);
        for (const bBox of keepBoxes) {
          xCols.add(bBox[2] + dockGap);
          xCols.add(bBox[0] - dockGap - cw);
        }
        for (const rx of xCols) {
          const cxClamped = clampX(rx);
          cands.push([cxClamped, clampY(acy - canonTotalH * 0.45)]);
          if (viewsBox) cands.push([cxClamped, clampY(Math.ceil(viewsBox[3]) + 2)]);
          for (let y = edge; y <= Math.max(edge, botBound - canonTotalH); y += 20) cands.push([cxClamped, clampY(y)]);
        }
        cands.push([clampX(acx - cw * 0.5), clampY(anchorB[3] + dockGap)]);
        cands.push([clampX(acx - cw * 0.5), clampY(anchorB[1] - dockGap - canonTotalH)]);
      }
      let best = null;
      for (const [cx0, cy0] of cands) {
        const uBox = W < 540 ? [cx0, cy0 - pillGap - 32, cx0 + cw, cy0 + canonCh] : [cx0, cy0, cx0 + cw, cy0 + canonTotalH];
        const cBox = [cx0, cy0, cx0 + cw, cy0 + canonCh];
        const hit3D = keepBoxes.reduce((s, b) => s + overArea(uBox, b), 0);
        const hitUI = (fabBox ? overArea(uBox, fabBox) : 0) + (barRect ? overArea(uBox, barRect) : 0) + (viewsBox ? overArea(uBox, viewsBox) : 0);
        const hitLbl = lblBoxes.reduce((s, b) => s + overArea(uBox, b), 0);
        const gKeep = keepBoxes.length ? Math.min(...keepBoxes.map((b) => rectGap(cBox, b))) : rectGap(cBox, anchorB);
        const shortPen = gKeep < 52 ? (52 - gKeep) * 45 : 0;
        const distPen = gKeep < 16 ? (16 - gKeep) * 220 : gKeep <= 108 ? Math.abs(gKeep - dockGap) * 4 : 6000 + (gKeep - 108) * 280;
        const score = hit3D * 650 + hitUI * 1e6 + hitLbl * 850 + distPen + shortPen + Math.abs(cy0 + canonCh * 0.5 - acy) * 0.3;
        if (!best || score < best.score) best = { x: Math.round(cx0), y: Math.round(cy0), score };
      }
      return best || { x: Math.round(clampX(W - cw - edge)), y: Math.round(edge) };
    };

    let docked;
    if (!userMovedCam) {
      if (!dockCache.has(dockKey)) dockCache.set(dockKey, solveDeterministicDock(true));
      docked = dockCache.get(dockKey);
    } else {
      docked = solveDeterministicDock(false);
    }
    const cardX = docked.x;
    const cardY = Math.max(edge, Math.min(Math.max(edge, botBound - (ch + pillGap + ph)), docked.y));
    const allKeepBoxes = allKeepBlocks.map(screenBox).concat(tokBoxes);
    const anchorBox = allKeepBoxes.length ? unionOf(allKeepBoxes) : [W * 0.15, H * 0.2, W * 0.48, H * 0.72];
    dotcard.style.left = `${cardX}px`;
    dotcard.style.top = `${cardY}px`;
    dotcard.style.transform = 'none';
    cardState = [cardX, cardY, cardX + cw, cardY + ch];

    let pillX = cardX;
    let pillY = W < 540 ? Math.max(4, cardY - pillGap - ph) : cardY + ch + pillGap;
    const pillHitsBar = (px0, py0) => (barRect ? overArea([px0, py0, px0 + pw, py0 + ph], barRect) > 0 : false);
    if (W >= 540 && (pillY + ph > botBound || pillHitsBar(pillX, pillY) || (fabBox && overArea([pillX, pillY, pillX + pw, pillY + ph], fabBox) > 0))) {
      if (fabBox && !pillHitsBar(Math.max(edge, fabBox[0] - pw - 6), pillY) && pillX + pw > fabBox[0] - 4 && cardX <= fabBox[0] - pw - 4 && pillY + ph <= botBound) {
        pillX = Math.max(edge, fabBox[0] - pw - 6);
      } else if (cardY - pillGap - ph >= 6) {
        pillY = cardY - pillGap - ph;
      } else {
        pillX = Math.max(edge, Math.min(W - pw - (fabBox ? 80 : 8), cardX));
        pillY = Math.max(4, botBound - ph);
      }
    }
    dotpill.style.left = `${Math.round(pillX)}px`;
    dotpill.style.top = `${Math.round(pillY)}px`;
    dotpill.style.transform = 'none';
    pillState = [pillX, pillY, pillX + pw, pillY + ph];
    window.__qwenCardMetrics = {
      gapTo3D: allKeepBoxes.length ? Math.min(...allKeepBoxes.map((b) => rectGap(cardState, b))) : rectGap(cardState, anchorBox),
      over3D: allKeepBoxes.reduce((s, b) => s + overArea(cardState, b) + overArea(pillState, b), 0),
    };
    view.hideUnderBoxes([
      { left: cardState[0], right: cardState[2], top: cardState[1], bottom: cardState[3] },
      { left: pillState[0], right: pillState[2], top: pillState[1], bottom: pillState[3] },
    ]);

    const elemPort = (rel, fallbackFrac = 0.5) => {
      if (!rel) return [pillState[0] + pw * fallbackFrac, (pillState[1] + pillState[3]) * 0.5];
      return [pillState[0] + rel[0], pillState[1] + rel[1]];
    };
    // Distinct swatch-aligned pill ports: top/bottom directly at each swatch's X, or fanned cleanly on side edge (never 1px collapse!)
    const pillAboveCard = pillState[3] <= cardState[1] + 2;
    const pillPortDock = (innerPt, targetPt, sideSlotY = 0) => {
      const pillCy = (pillState[1] + pillState[3]) * 0.5;
      const clampedX = Math.max(pillState[0] + 8, Math.min(pillState[2] - 8, innerPt[0]));
      const clampedY = Math.max(pillState[1] + 5, Math.min(pillState[3] - 5, pillCy + sideSlotY));
      if (!pillAboveCard && targetPt[1] > pillState[3] + 10) {
        return { pt: [clampedX, pillState[3]], dir: [0, 1] };
      }
      if (pillAboveCard && targetPt[1] < pillState[1] - 10) {
        return { pt: [clampedX, pillState[1]], dir: [0, -1] };
      }
      if (targetPt[0] <= pillState[0] - 8) {
        return { pt: [pillState[0], clampedY], dir: [-1, 0] };
      }
      if (targetPt[0] >= pillState[2] + 8) {
        return { pt: [pillState[2], clampedY], dir: [1, 0] };
      }
      return pillAboveCard
        ? { pt: [clampedX, pillState[1]], dir: [0, -1] }
        : { pt: [clampedX, pillState[3]], dir: [0, 1] };
    };

    const cardHard = [cardState[0] - 3, cardState[1] - 3, cardState[2] + 3, cardState[3] + 3];
    const pillInner = [pillState[0] + 3, pillState[1] + 3, pillState[2] - 3, pillState[3] - 3];
    const corridorObstacles = [
      cardHard,
      ...(pillInner[2] > pillInner[0] && pillInner[3] > pillInner[1] ? [pillInner] : []),
    ];
    const stemHard = [
      ...corridorObstacles,
      ...(barRect ? [barRect] : []),
    ];
    const dimSoftBoxes = [];
    if (W >= 540 && Array.isArray(vis.dims)) {
      for (const [bid, axisKind] of vis.dims.slice(0, DIMS.length)) {
        const b = data.B[bid];
        if (!b) continue;
        let a2, b2, nx = 0, ny = 0;
        if (axisKind === 'words') { a2 = px3(b.x0, b.y0, b.z1); b2 = px3(b.x1, b.y0, b.z1); ny = 1; }
        else if (axisKind === 'cols') { a2 = px3(b.x0, b.y1, b.z1); b2 = px3(b.x0, b.y0, b.z1); nx = -1; }
        else { a2 = px3(b.x1, b.y1, b.z1); b2 = px3(b.x1, b.y1, b.z0); nx = 0.7; ny = -0.7; }
        if (!a2[2] || !b2[2]) continue;
        const mx = (a2[0] + b2[0]) * 0.5 + nx * 46;
        const my = (a2[1] + b2[1]) * 0.5 + ny * 22;
        dimSoftBoxes.push([mx - 54, my - 13, mx + 54, my + 13, 340]);
      }
    }
    const staticLabelBoxes = (view.labels || [])
      .filter((l) => l.vis && l.rect)
      .map((l) => [l.rect.left - 3, l.rect.top - 2, l.rect.right + 3, l.rect.bottom + 2, 340])
      .concat(dimSoftBoxes);
    const keep3DBoxById = new Map(allKeepBlocks.map((b) => [b.id, screenBox(b)]));
    const softBoxesFor = (excludeId) => {
      const out = [...staticLabelBoxes];
      for (const [bid, bx] of keep3DBoxById) {
        if (bid !== excludeId) out.push([bx[0] + 2, bx[1] + 2, bx[2] - 2, bx[3] - 2, 760]);
      }
      return out;
    };
    const lineDraw = vis.phase === 'pick' ? Math.max(0.9, ease(vis.phaseU * 2.2)) : 1;
    const wShadeIdx = wIsData ? 0 : 1;
    const w2ShadeIdx = w2IsData ? 0 : 1;

    // 4. Dashed expansion read leaders (lw, lx, lw2, lx2) & solid write-back arrow (lo) with 100% pure deterministic routing
    const w3 = slicePoint2D(vis.stems?.w);
    if (w3 && w3[2]) {
      const wCol = strokeOf(onCard(P[vis.stems.w.comp]?.[wShadeIdx] || P.attn[wShadeIdx]));
      const dockW = pillPortDock(elemPort(domCache.swRowRel, 0.28), w3, -7);
      lw.style.stroke = wCol;
      syncLine(lw, routeBezier(w3, dockW.pt, stemHard, softBoxesFor(vis.stems?.w?.id), 1, null, dockW.dir, corridorObstacles), lineDraw, 0.94, false);
      pinW.style.background = wCol;
      pinW.style.display = 'block';
      pinW.style.left = `${Math.round(w3[0])}px`;
      pinW.style.top = `${Math.round(w3[1])}px`;
    } else {
      hideLine(lw);
      pinW.style.display = 'none';
    }

    const x3 = slicePoint2D(vis.stems?.x);
    if (x3 && x3[2]) {
      const xCol = strokeOf(onCard(P[vis.stems.x.comp]?.[0] || P.attn[0]));
      const dockX = pillPortDock(elemPort(domCache.swColRel, 0.52), x3, 0);
      lx.style.stroke = xCol;
      syncLine(lx, routeBezier(x3, dockX.pt, stemHard, softBoxesFor(vis.stems?.x?.id), -1, null, dockX.dir, corridorObstacles), lineDraw, 0.94, false);
      pinX.style.background = xCol;
      pinX.style.display = 'block';
      pinX.style.left = `${Math.round(x3[0])}px`;
      pinX.style.top = `${Math.round(x3[1])}px`;
    } else {
      hideLine(lx);
      pinX.style.display = 'none';
    }

    const w23 = slicePoint2D(vis.stems?.w2);
    if (w23 && w23[2]) {
      const w2Col = strokeOf(onCard(P[vis.stems.w2.comp]?.[w2ShadeIdx] || P.attn[w2ShadeIdx]));
      const dockW2 = pillPortDock(elemPort(domCache.swRowRel, 0.36), w23, -4);
      lw2.style.stroke = w2Col;
      syncLine(lw2, routeBezier(w23, dockW2.pt, stemHard, softBoxesFor(vis.stems?.w2?.id), 1, null, dockW2.dir, corridorObstacles), lineDraw, 0.9, false);
      pinW2.style.background = w2Col;
      pinW2.style.display = 'block';
      pinW2.style.left = `${Math.round(w23[0])}px`;
      pinW2.style.top = `${Math.round(w23[1])}px`;
    } else {
      hideLine(lw2);
      pinW2.style.display = 'none';
    }

    const x23 = slicePoint2D(vis.stems?.x2);
    if (x23 && x23[2]) {
      const x2Col = strokeOf(onCard(P[vis.stems.x2.comp]?.[0] || P.attn[0]));
      const dockX2 = pillPortDock(elemPort(domCache.swColRel, 0.62), x23, 4);
      lx2.style.stroke = x2Col;
      syncLine(lx2, routeBezier(x23, dockX2.pt, stemHard, softBoxesFor(vis.stems?.x2?.id), -1, null, dockX2.dir, corridorObstacles), lineDraw, 0.9, false);
      pinX2.style.background = x2Col;
      pinX2.style.display = 'block';
      pinX2.style.left = `${Math.round(x23[0])}px`;
      pinX2.style.top = `${Math.round(x23[1])}px`;
    } else {
      hideLine(lx2);
      pinX2.style.display = 'none';
    }

    const o3 = slicePoint2D(vis.stems?.o);
    // Strict arrival gating & zero mid-air dangling arrowhead: draw full connector path ONLY in place / sweep / done!
    const hasOut = vis.phase === 'place' || vis.phase === 'sweep' || vis.phase === 'done';
    const loOpacity = vis.phase === 'place' ? Math.min(0.96, 0.54 + vis.phaseU * 1.4) : 0.96;
    // Fade placeholder reticle out smoothly as dropCell lands (u >= 0.58 in place) so reticle and arriving value NEVER overlap!
    const reticleOp =
      vis.phase === 'place'
        ? clamp01((0.88 - vis.phaseU) / 0.3)
        : vis.phase === 'done'
          ? 0
          : 1;
    targetCell.classList.toggle('pulse', vis.phase === 'pick');
    if (o3 && o3[2] && !ptInBox(o3, cardHard) && !ptInBox(o3, pillState)) {
      const oHex = onCard(P[vis.stems.o.comp]?.[0] || compAccent);
      const oStroke = strokeOf(oHex);
      targetCell.style.color = oStroke;
      if (reticleOp > 0.02) {
        if (targetCell.style.display !== 'block') targetCell.style.display = 'block';
        targetCell.style.opacity = reticleOp.toFixed(2);
        targetCell.style.left = `${Math.round(o3[0])}px`;
        targetCell.style.top = `${Math.round(o3[1])}px`;
      } else {
        targetCell.style.display = 'none';
      }
      targetState = [o3[0] - 10, o3[1] - 10, o3[0] + 10, o3[1] + 10];
      if (hasOut) {
        const valPt = elemPort(domCache.valBoldRel, 0.86);
        const valX = Math.max(pillState[0] + 12, Math.min(pillState[2] - 10, valPt[0]));
        const maxWireY = barRect ? barRect[1] - 10 : H - 10;
        const canExitBottom = !pillAboveCard && pillState[3] <= maxWireY - 14;
        const upperLeftTarget = !pillAboveCard && o3[0] < pillState[0] - 20 && o3[1] < pillState[1] - 18;
        const exitX = upperLeftTarget
          ? Math.max(pillState[0] + 16, Math.min(valX, pillState[0] + pw * 0.44))
          : valX;
        const dockO = pillAboveCard
          ? { pt: [valX, pillState[1]], dir: [0, -0.45] }
          : canExitBottom
            ? { pt: [exitX, pillState[3]], dir: upperLeftTarget ? [-0.36, 0.42] : [0, 0.45] }
            : pillPortDock(valPt, o3, 8);
        const enterO = o3[0] < dockO.pt[0] - 24 ? [0.82, o3[1] < dockO.pt[1] ? 0.28 : -0.18] : null;
        lo.style.stroke = oStroke;
        const arrowPathEl = svg.querySelector('#dotarrow-path');
        if (arrowPathEl) {
          arrowPathEl.setAttribute('fill', oStroke);
          arrowPathEl.setAttribute('stroke', currentTheme === 'basalt' ? 'rgba(15,17,23,.92)' : 'rgba(252,252,250,.94)');
        }
        syncLine(lo, routeBezier(dockO.pt, o3, stemHard, softBoxesFor(vis.stems?.o?.id), 1, dockO.dir, enterO, corridorObstacles), 1, loOpacity, true);
      } else {
        hideLine(lo);
      }
    } else {
      targetCell.style.display = 'none';
      hideLine(lo);
    }

    // Preserve active .l.seg tensor labels (pill-backed above .dotlines); reuse pure-JS l.rect (zero DOM reflow!).
    const activeLines = [lw, lx, lw2, lx2, lo].filter((ln) => ln.style.display === 'block' && ln._pts.length >= 2);
    const liveDomLabelBoxes = [];
    for (const l of view.labels || []) {
      const el = l.el;
      if (!el || !l.vis || !l.rect || el.classList.contains('off') || el.style.display === 'none') continue;
      const lb = [l.rect.left - 3, l.rect.top - 2, l.rect.right + 3, l.rect.bottom + 2];
      const isSegLabel = el.classList.contains('seg') && !el.classList.contains('trunc');
      if (isSegLabel) {
        liveDomLabelBoxes.push(lb);
        continue;
      }
      const hitTarget = targetState && overArea(lb, targetState) > 0;
      const hitStem = activeLines.some((ln) => {
        for (let i = 1; i < ln._pts.length; i++) {
          if (segHitsBox(ln._pts[i - 1], ln._pts[i], lb)) return true;
        }
        return false;
      });
      if (hitTarget || hitStem) {
        l.vis = false;
        l.rect = null;
        el.style.display = 'none';
      } else {
        liveDomLabelBoxes.push(lb);
      }
    }

    // 5. Seg 5 explicit V-bypass indicator below V block (seeded into badgeAvoid so runners never touch it)
    const bypassRects = [];
    let showedBypass = false;
    if (vis.bypassV && data.B.V && W >= 520) {
      const vb = data.B.V;
      const [vx, vy, vok] = px3((vb.x0 + vb.x1) * 0.5, vb.y0 - 2.8, 0.3);
      if (vok && !ptInBox([vx, vy], cardState) && !ptInBox([vx, vy], pillState) && (!barRect || !ptInBox([vx, vy], barRect))) {
        const bx = Math.round(Math.max(48, Math.min(W - 48, vx)));
        const by = Math.round(Math.min(botBound - 14, vy + 8));
        const bRect = [bx - 42, by - 13, bx + 42, by + 13];
        if (!barRect || overArea(bRect, barRect) === 0) {
          showedBypass = true;
          bypassPill.style.display = 'block';
          bypassPill.style.left = `${bx}px`;
          bypassPill.style.top = `${by}px`;
          bypassRects.push(bRect);
        }
      }
    }
    if (!showedBypass) bypassPill.style.display = 'none';

    // 6. Strict on-path (off = 0) monotonic runner & drop glides: zero sideways jumping, zero targetState repulsion!
    const glideInputOnLine = (badgeEl, line, rawU, delay, text, bg, stroke) => {
      if (!line || line.style.display !== 'block' || line._len < 24 || !text) {
        badgeEl.style.display = 'none';
        return;
      }
      const prog = clamp01((rawU - delay) / Math.max(0.2, 1 - delay));
      if (prog <= 0.01 || prog >= 0.98) {
        badgeEl.style.display = 'none';
        return;
      }
      if (badgeEl._txt !== text) {
        badgeEl.textContent = text;
        badgeEl._txt = text;
        badgeEl._bw = 0;
        badgeEl._bh = 0;
      }
      badgeEl.style.background = bg;
      badgeEl.style.borderColor = stroke;
      if (badgeEl.style.display !== 'block') badgeEl.style.display = 'block';
      if (!badgeEl._bw) {
        badgeEl._bw = badgeEl.offsetWidth || 38;
        badgeEl._bh = badgeEl.offsetHeight || 18;
      }
      const hw = Math.max(16, badgeEl._bw * 0.5 + 3);
      const hh = Math.max(10, badgeEl._bh * 0.5 + 3);
      const L = line._len;
      const sStart = Math.min(L * 0.25, 14);
      let sEnd = Math.max(sStart + 6, L - Math.max(hw, hh) - 4);
      const pillPad = [pillState[0] - hw, pillState[1] - hh, pillState[2] + hw, pillState[3] + hh];
      for (let s = sEnd; s > sStart + 6; s -= 6) {
        if (!ptInBox(pointAtLen(line, s), pillPad)) {
          sEnd = s;
          break;
        }
      }
      const sCur = sStart + (sEnd - sStart) * ease(prog);
      const [sx, sy] = pointAtLen(line, sCur);
      const op = prog < 0.1 ? prog / 0.1 : prog > 0.86 ? (0.98 - prog) / 0.12 : 1;
      const maxRunnerY = (barRect ? barRect[1] : H) - hh - 2;
      badgeEl.style.opacity = op.toFixed(2);
      badgeEl.style.transform = 'translate(-50%,-50%)';
      badgeEl.style.left = `${Math.round(Math.max(hw + 4, Math.min(W - hw - 4, sx)))}px`;
      badgeEl.style.top = `${Math.round(Math.max(hh + 4, Math.min(maxRunnerY, sy)))}px`;
    };

    const glideDropOnLine = (badgeEl, line, rawU, text, bg, stroke) => {
      if (!line || line.style.display !== 'block' || line._len < 16 || !text) {
        badgeEl.style.display = 'none';
        return;
      }
      const prog = clamp01(rawU);
      if (badgeEl._txt !== text) {
        badgeEl.textContent = text;
        badgeEl._txt = text;
        badgeEl._bw = 0;
        badgeEl._bh = 0;
      }
      badgeEl.style.background = bg;
      badgeEl.style.borderColor = stroke;
      if (badgeEl.style.display !== 'block') badgeEl.style.display = 'block';
      if (!badgeEl._bw) {
        badgeEl._bw = badgeEl.offsetWidth || 38;
        badgeEl._bh = badgeEl.offsetHeight || 18;
      }
      const hw = Math.max(16, badgeEl._bw * 0.5 + 3);
      const hh = Math.max(10, badgeEl._bh * 0.5 + 3);
      const L = line._len;
      let sStart = Math.min(L * 0.36, Math.max(hw, hh) + 2);
      const pillPad = [pillState[0] - hw, pillState[1] - hh, pillState[2] + hw, pillState[3] + hh];
      for (let s = sStart; s < L * 0.72; s += 6) {
        if (!ptInBox(pointAtLen(line, s), pillPad)) {
          sStart = s;
          break;
        }
      }
      const sCur = sStart + (L - sStart) * ease(prog);
      const [sx, sy] = pointAtLen(line, sCur);
      const sc = 1 - 0.14 * ease(prog);
      const op = prog < 0.08 ? prog / 0.08 : 1;
      const maxDropY = (barRect ? barRect[1] : H) - hh - 2;
      badgeEl.style.opacity = op.toFixed(2);
      badgeEl.style.transform = `translate(-50%,-50%) scale(${sc.toFixed(3)})`;
      badgeEl.style.left = `${Math.round(Math.max(hw + 4, Math.min(W - hw - 4, sx)))}px`;
      badgeEl.style.top = `${Math.round(Math.max(hh + 4, Math.min(maxDropY, sy)))}px`;
    };

    if (vis.phase === 'pull') {
      if (w3 && w3[2]) {
        const bgW = onCard(P[vis.stems.w.comp]?.[wShadeIdx] || P.attn[wShadeIdx]);
        glideInputOnLine(runW, lw, vis.phaseU, 0, vis.stems.w.valText, bgW, deep(bgW));
      } else {
        runW.style.display = 'none';
      }
      if (x3 && x3[2]) {
        const bgX = onCard(P[vis.stems.x.comp]?.[0] || P.attn[0]);
        glideInputOnLine(runX, lx, vis.phaseU, 0.08, vis.stems.x.valText, bgX, deep(bgX));
      } else {
        runX.style.display = 'none';
      }
      if (w23 && w23[2]) {
        const bgW2 = onCard(P[vis.stems.w2.comp]?.[w2ShadeIdx] || P.attn[w2ShadeIdx]);
        glideInputOnLine(runW2, lw2, vis.phaseU, 0.14, vis.stems.w2.valText, bgW2, deep(bgW2));
      } else {
        runW2.style.display = 'none';
      }
      if (x23 && x23[2]) {
        const bgX2 = onCard(P[vis.stems.x2.comp]?.[0] || P.attn[0]);
        glideInputOnLine(runX2, lx2, vis.phaseU, 0.2, vis.stems.x2.valText, bgX2, deep(bgX2));
      } else {
        runX2.style.display = 'none';
      }
    } else {
      runW.style.display = 'none';
      runX.style.display = 'none';
      runW2.style.display = 'none';
      runX2.style.display = 'none';
    }
    if ((vis.phase === 'place' || (seg.n === 1 && vis.phase === 'sweep')) && o3 && o3[2]) {
      const bgO = onCard(P[vis.stems.o.comp]?.[0] || compAccent);
      glideDropOnLine(dropCell, lo, vis.phaseU, vis.stems.o.dropText, bgO, deep(bgO));
    } else {
      dropCell.style.display = 'none';
    }

    // 7. 6-word column headers tested ONLY against static UI chrome (never moving runners/stems -> ZERO #26288..#24360 blinking!)
    const is6ColBlock = (id) => Boolean(id && data.B[id]?.orient === 'col' && data.B[id]?.div[0] === 6);
    const hbId =
      seg.n === 1
        ? null
        : [
            vis.stems?.o?.id,
            vis.stems?.x?.id,
            vis.stems?.x2?.id,
            ...(seg.writeIds || []),
          ].find(is6ColBlock) || null;
    const hb = hbId ? data.B[hbId] : null;
    const occupied = [
      [cardState[0] - 4, cardState[1] - 4, cardState[2] + 4, cardState[3] + 4],
      [pillState[0] - 4, pillState[1] - 4, pillState[2] + 4, pillState[3] + 4],
      ...(barRect ? [barRect] : []),
      ...(viewsBox ? [viewsBox] : []),
      ...tokBoxes,
      ...bypassRects,
      ...liveDomLabelBoxes,
    ];
    for (const node of colWordNodes) node.hidden = true;
    if (hb && W >= 560) {
      const p0 = px3(hb.x0, hb.y1 + 1.8, 0.3);
      const p1 = px3(hb.x1, hb.y1 + 1.8, 0.3);
      if (p0[2] && p1[2] && Math.abs(p1[0] - p0[0]) / 6 >= 25) {
        for (let k = 0; k < 6; k++) {
          const [cx0, cy0, ok] = px3(hb.x0 + ((k + 0.5) / 6) * (hb.x1 - hb.x0), hb.y1 + 2.0, 0.3);
          const node = colWordNodes[k];
          if (!ok || cy0 < 28) continue;
          const rBox = [cx0 - 20, cy0 - 24, cx0 + 20, cy0 + 2];
          if (occupied.some((ob) => overArea(rBox, ob) > 0)) continue;
          occupied.push(rBox);
          node.hidden = false;
          node.classList.toggle('now', k === vis.focusWord);
          node.style.left = `${Math.round(cx0)}px`;
          node.style.top = `${Math.round(cy0)}px`;
        }
      }
    }

    // 8. GLM-style 3D edge dimension brackets (6 个词, 每词 4096 维, 32 头 × 128)
    for (const d of DIMS) {
      d.p.style.display = 'none';
      d.t.style.display = 'none';
    }
    if (W >= 540 && vis.dims) {
      vis.dims.slice(0, DIMS.length).forEach(([bid, axisKind, txt], idx) => {
        const b = data.B[bid];
        const d = DIMS[idx];
        if (!b || !d) return;
        let a2, b2, nx = 0, ny = 0;
        if (axisKind === 'words') {
          a2 = px3(b.x0, b.y0, b.z1);
          b2 = px3(b.x1, b.y0, b.z1);
          ny = 1;
        } else if (axisKind === 'cols') {
          a2 = px3(b.x0, b.y1, b.z1);
          b2 = px3(b.x0, b.y0, b.z1);
          nx = -1;
        } else {
          a2 = px3(b.x1, b.y1, b.z1);
          b2 = px3(b.x1, b.y1, b.z0);
          nx = 0.7;
          ny = -0.7;
        }
        if (!a2[2] || !b2[2] || Math.hypot(b2[0] - a2[0], b2[1] - a2[1]) < 22) return;
        const off = 9;
        const p0 = [a2[0] + nx * off, a2[1] + ny * off];
        const p1 = [b2[0] + nx * off, b2[1] + ny * off];
        if (d._txt !== txt) {
          d.t.textContent = txt;
          d._txt = txt;
          d._tw = 0;
          d._th = 0;
        }
        if (d.t.style.display !== 'block') d.t.style.display = 'block';
        if (!d._tw) {
          d._tw = d.t.offsetWidth || 68;
          d._th = d.t.offsetHeight || 18;
        }
        const tw = d._tw;
        const th = d._th;
        const mx = (p0[0] + p1[0]) * 0.5 + nx * (tw * 0.5 + 5) - tw * 0.5;
        const my = (p0[1] + p1[1]) * 0.5 + ny * (th * 0.5 + 4) - th * 0.5;
        const tBox = [mx - 3, my - 2, mx + tw + 3, my + th + 2];
        if (tBox[0] < 6 || tBox[2] > W - 6 || tBox[1] < 6 || tBox[3] > botBound || occupied.some((ob) => overArea(tBox, ob) > 0)) {
          d.t.style.display = 'none';
          return;
        }
        occupied.push(tBox);
        d.p.setAttribute(
          'd',
          `M${(p0[0] - nx * 3).toFixed(1)} ${(p0[1] - ny * 3).toFixed(1)} L${(p0[0] + nx * 3).toFixed(1)} ${(p0[1] + ny * 3).toFixed(1)} M${p0[0].toFixed(1)} ${p0[1].toFixed(1)} L${p1[0].toFixed(1)} ${p1[1].toFixed(1)} M${(p1[0] - nx * 3).toFixed(1)} ${(p1[1] - ny * 3).toFixed(1)} L${(p1[0] + nx * 3).toFixed(1)} ${(p1[1] + ny * 3).toFixed(1)}`,
        );
        d.p.style.display = 'block';
        d.t.style.left = `${Math.round(mx)}px`;
        d.t.style.top = `${Math.round(my)}px`;
      });
    }
  }

  function scheduleFrame() {
    if (rafId || !isStageActive()) return;
    rafId = requestAnimationFrame(frame);
  }

  // GLM-parity 3D hover/click tensor inspector for solo model & layer views
  const tipEl = mode !== 'play' ? document.createElement('div') : null;
  if (tipEl) {
    tipEl.id = 'tensor-tip';
    tipEl.hidden = true;
    host.append(tipEl);
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    const hitPt = new THREE.Vector3();
    const hitBoxes = data.blocks.map((b) => ({
      b,
      box: new THREE.Box3(
        new THREE.Vector3(b.x0, b.y0, b.z0),
        new THREE.Vector3(b.x1, b.y1, b.z1),
      ),
    }));
    let hoveredId = null;
    let lockedId = null;
    let downPos = null;

    const formatTensorMeta = (b) => {
      const isFoldedLayer = b.kind === 'layer' || b.id.startsWith('layer_stack');
      const roleText = isFoldedLayer
        ? '完整同构层容器'
        : b.id === 'kv_cache'
          ? '推理 KV 缓存'
          : b.kind === 'weight'
            ? '常驻权重张量'
            : '流动激活张量';
      const shapePart = (b.shapeText || '').split('→').pop() || '';
      const nums = shapePart
        .replace(/,/g, '')
        .match(/\d+/g)
        ?.map(Number)
        .filter((n) => Number.isFinite(n) && n > 0) || [];
      let sizeStr = '';
      if (isFoldedLayer) {
        const lCount = b.layerCount || 1;
        const kvKiB = Math.round(lCount * (spec.kvBytesPerTokenLayer / 1024));
        sizeStr = `内含 ${lCount} 个完整层（独立权重 + 合计 ${kvKiB} KiB/词 KV Cache）`;
      } else if (nums.length > 0) {
        const elems = nums.reduce((a, v) => a * v, 1);
        const isInt = b.id === 'token_ids' || b.id === 'topk_idx';
        const isFp32 = b.id === 'router_logits' || b.id === 'topk_prob';
        const bytes = elems * (isInt || isFp32 ? 4 : 2);
        const dtype = isInt
          ? 'INT32'
          : isFp32
            ? 'FP32 (Softmax 路由)'
            : b.id === 'W_router'
              ? 'BF16 (模型精度; 演示用 Float32)'
              : 'BF16';
        const fmtB =
          bytes >= 1024 ** 3
            ? `${(bytes / 1024 ** 3).toFixed(2)} GiB`
            : bytes >= 1024 ** 2
              ? `${(bytes / 1024 ** 2).toFixed(2)} MiB`
              : bytes >= 1024
                ? `${(bytes / 1024).toFixed(1)} KiB`
                : `${bytes} B`;
        const fmtE = elems >= 1e9 ? `${(elems / 1e9).toFixed(2)}B` : elems >= 1e6 ? `${(elems / 1e6).toFixed(2)}M` : elems >= 1e3 ? `${(elems / 1e3).toFixed(1)}K` : `${elems}`;
        sizeStr = `${fmtE} 元素 · ${dtype} ≈ ${fmtB}`;
      }
      const extra = b.elided || b.dimHint || '';
      return `<div class="tt-h"><b>${b.label}</b><span class="tt-role">${roleText}</span></div>` +
        `<div class="tt-shape">${b.shapeText || ''}</div>` +
        (sizeStr ? `<div class="tt-meta">${sizeStr}</div>` : '') +
        (extra ? `<div class="tt-note">${extra}</div>` : '');
    };

    const setInspectBlock = (b, ev = null) => {
      const nextId = b ? b.id : null;
      if (hoveredId && hoveredId !== nextId) {
        look.focus(hoveredId, null, 0);
      }
      hoveredId = nextId;
      if (!b) {
        tipEl.hidden = true;
        dirty = true;
        scheduleFrame();
        return;
      }
      look.focus(b.id, [[0, 0, 0], b.div], 0);
      tipEl.innerHTML = formatTensorMeta(b);
      tipEl.hidden = false;
      if (ev) {
        const r = host.getBoundingClientRect();
        const lx = ev.clientX - r.left + 14;
        const ly = ev.clientY - r.top + 14;
        const tw = tipEl.offsetWidth || 220;
        const th = tipEl.offsetHeight || 74;
        tipEl.style.left = `${Math.max(8, Math.min(W - tw - 8, lx))}px`;
        tipEl.style.top = `${Math.max(8, Math.min(H - th - 48, ly))}px`;
      }
      dirty = true;
      scheduleFrame();
    };

    const pickBlock = (ev) => {
      const r = renderer.domElement.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return null;
      pointerNdc.x = ((ev.clientX - r.left) / r.width) * 2 - 1;
      pointerNdc.y = -((ev.clientY - r.top) / r.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      let best = null;
      let bestDist = Infinity;
      for (const item of hitBoxes) {
        if (raycaster.ray.intersectBox(item.box, hitPt)) {
          const d = hitPt.distanceToSquared(camera.position);
          if (d < bestDist) {
            bestDist = d;
            best = item.b;
          }
        }
      }
      return best;
    };

    renderer.domElement.addEventListener('pointermove', (ev) => {
      if (lockedId) return;
      const b = pickBlock(ev);
      if ((b?.id || null) !== hoveredId) {
        setInspectBlock(b, ev);
      } else if (b && !tipEl.hidden) {
        const r = host.getBoundingClientRect();
        const tw = tipEl.offsetWidth || 220;
        const th = tipEl.offsetHeight || 74;
        tipEl.style.left = `${Math.max(8, Math.min(W - tw - 8, ev.clientX - r.left + 14))}px`;
        tipEl.style.top = `${Math.max(8, Math.min(H - th - 48, ev.clientY - r.top + 14))}px`;
      }
    }, { signal });
    renderer.domElement.addEventListener('pointerdown', (ev) => {
      downPos = [ev.clientX, ev.clientY];
    }, { signal });
    renderer.domElement.addEventListener('pointerup', (ev) => {
      if (!downPos) return;
      const dist = Math.hypot(ev.clientX - downPos[0], ev.clientY - downPos[1]);
      downPos = null;
      if (dist > 5) return;
      const b = pickBlock(ev);
      if (b && lockedId !== b.id) {
        lockedId = b.id;
        setInspectBlock(b, ev);
      } else {
        lockedId = null;
        setInspectBlock(null);
      }
    }, { signal });
    renderer.domElement.addEventListener('pointerleave', () => {
      if (!lockedId) setInspectBlock(null);
    }, { signal });
  }

  viewsEl.addEventListener('click', (ev) => {
    const btn = ev.target.closest('button');
    if (!btn) return;
    if (btn.dataset.variant && btn.dataset.variant !== variant && onVariantChange) {
      onVariantChange(btn.dataset.variant);
    } else if (btn.dataset.cam) {
      setCamPreset(btn.dataset.cam);
    }
  }, { signal });
  controls.addEventListener('start', () => {
    camAnim = null;
    userMovedCam = true;
  });
  controls.addEventListener('change', () => { dirty = true; scheduleFrame(); });
  const syncStageVisibility = () => {
    if (!isStageActive()) {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (camAnim) camAnim.lastNow = 0;
    } else {
      dirty = true;
      scheduleFrame();
    }
  };
  document.addEventListener('visibilitychange', syncStageVisibility, { signal });
  let io = null;
  if (typeof IntersectionObserver === 'function') {
    io = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (!entry) return;
        inViewport = entry.isIntersecting;
        syncStageVisibility();
      },
      { rootMargin: '240px 0px' },
    );
    io.observe(host);
  }

  const ro = new ResizeObserver(() => {
    const r = host.getBoundingClientRect();
    const nw = Math.max(260, Math.round(r.width));
    const nh = Math.max(220, Math.round(r.height));
    if (nw === W && nh === H) return;
    W = nw;
    H = nh;
    dockCache.clear();
    domCache.cw = 0;
    domCache.swRowRel = null;
    domCache.swColRel = null;
    domCache.valBoldRel = null;
    syncResponsiveClasses();
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(nextDpr);
    renderer.setSize(W, H, false);
    look.setResolution(nextDpr, H);
    view.resize(W, H);
    if (lastSegN > 0 && activeFocusBlocks.length) {
      fitSegmentCamera(activeFocusBlocks, true);
    } else {
      const box = data.groupBoxes[activeCamKey] || data.bounds;
      view.fit(box, DEFAULT_DIR, 0.9, [0, 0], false, activeCamKey === 'whole' ? 0.94 : 0.88);
    }
    dirty = true;
    scheduleFrame();
  });
  ro.observe(host);

  const resolvedInitialStep = parseQwenStageStep(initialStep);
  if (mode === 'play' && resolvedInitialStep > 0) {
    const initSeg = QWEN_SEGMENTS[resolvedInitialStep - 1];
    if (initSeg) {
      focusSegment(initSeg, 0, 0, true);
    } else {
      showWhole(true);
    }
  } else if (mode === 'play') {
    showWhole(true);
  } else {
    setCamPreset('whole', true);
  }

  function setTheme(nextTheme) {
    if (disposed) return;
    const normalized = nextTheme === 'basalt' ? 'basalt' : 'porcelain';
    if (normalized === currentTheme) return;
    currentTheme = normalized;
    applyThemeToScene(currentTheme);
    dirty = true;
    scheduleFrame();
  }

  const QWEN_UI_HIDE_IDS = ['title', 'legend', 'views', 'bar', 'tensor-tip', 'webgl-lost'];

  function frame() {
    rafId = 0;
    if (!isStageActive()) return;
    const camMoving = stepCamAnim(performance.now());
    const moved = controls.update();
    if (camMoving || moved || dirty) {
      // Strict 4-step Read -> Project/Solve -> Write -> WebGL Render phase (zero per-frame forced reflow)
      const uiSnapshot = view.snapshotUIRects(QWEN_UI_HIDE_IDS);
      view.frameLabels({
        hideIds: QWEN_UI_HIDE_IDS,
        preReadUI: uiSnapshot,
        round: true,
        postLayout: deoverlapElidedLabels,
      });
      renderComputationLens(uiSnapshot);
      renderer.render(scene, camera);
      dirty = false;
      if (!firstFrameFired) {
        firstFrameFired = true;
        if (onFirstFrame) onFirstFrame();
      }
    }
    if (camMoving || camAnim || moved || dirty) scheduleFrame();
  }
  scheduleFrame();

  return {
    variant,
    spec,
    focusSegment,
    showWhole,
    setCamPreset,
    setTheme,
    dispose() {
      if (disposed) return;
      disposed = true;
      camAnim = null;
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      ac.abort();
      io?.disconnect();
      io = null;
      ro.disconnect();
      controls.dispose();
      const textures = new Set();
      const collectMaterial = (mat) => {
        if (!mat) return;
        if (mat.map?.isTexture) textures.add(mat.map);
        if (mat.emissiveMap?.isTexture) textures.add(mat.emissiveMap);
        if (mat.uniforms) {
          for (const u of Object.values(mat.uniforms)) {
            if (u?.value?.isTexture) textures.add(u.value);
          }
        }
        mat.dispose?.();
      };
      const disposeMeshObj = (m) => {
        if (!m) return;
        if (!m.geometry?.userData?.sharedStackTemplate) m.geometry?.dispose?.();
        if (Array.isArray(m.material)) m.material.forEach(collectMaterial);
        else collectMaterial(m.material);
        m.dispose?.();
      };
      for (const m of batchMeshes) disposeMeshObj(m);
      disposeMeshObj(arrowBatch.mesh);
      hlUnitGeo.dispose?.();
      hlEdgeGeo.dispose?.();
      for (const mat of ownedHlMaterials) mat.dispose?.();
      for (const tex of textures) tex.dispose?.();
      look.dispose?.();
      scene.clear();
      renderer.renderLists?.dispose?.();
      renderer.dispose();
      try {
        renderer.forceContextLoss?.();
      } catch {}
      renderer.domElement.remove();
      host.innerHTML = '';
    },
  };
}
