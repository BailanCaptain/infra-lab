// Journal-grade 2D mineral-palette SVG architecture sheet for Qwen3-8B (Dense) and Qwen3-30B-A3B (MoE).
// Visual tokens, panel grammar, metric chips, zoom/jump controls and fixed bottom inspector mirror GLM-5.3-Flash arch.html 1:1.
import { mix } from '../glm-flow/flow-colors.js';
import { QWEN_MODELS, getQwenVariant } from './qwen-spec.js';

const fmt = (n) => Number(n).toLocaleString('en-US');
const esc = (s) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const FALLBACK_TOKENS = {
  '--arch-surface': '#FCFBF9',
  '--arch-header-bg': '#F7F6F2',
  '--arch-sunken': '#EFECE6',
  '--arch-line': '#E2E0DA',
  '--arch-line-strong': '#CAC7BE',
  '--arch-ink': '#111315',
  '--arch-ink-2': '#4E555E',
  '--arch-muted': '#848C96',
  '--arch-arrow': '#4E555E',
  '--arch-neutral': '#46544f',
  '--arch-neutral-mid': '#aeb8b3',
  '--arch-neutral-soft': '#f2f4f2',
  '--arch-neutral-wash': '#f7f8f6',
  '--arch-neutral-ink': '#222c28',
  '--arch-embed': '#4d6778',
  '--arch-embed-mid': '#9cb0bd',
  '--arch-embed-soft': '#edf2f5',
  '--arch-embed-wash': '#f5f8fa',
  '--arch-embed-ink': '#253844',
  '--arch-resid': '#6f5e76',
  '--arch-resid-rail': '#8d7b94',
  '--arch-resid-mid': '#b6a8bc',
  '--arch-resid-soft': '#f2eef4',
  '--arch-resid-wash': '#f8f6f9',
  '--arch-resid-ink': '#3c3042',
  '--arch-norm': '#787262',
  '--arch-norm-mid': '#beb8a8',
  '--arch-norm-soft': '#f3f1ec',
  '--arch-norm-wash': '#f9f8f5',
  '--arch-norm-ink': '#3e3a30',
  '--arch-attn': '#495d7d',
  '--arch-attn-mid': '#9aaac2',
  '--arch-attn-soft': '#ecf0f6',
  '--arch-attn-wash': '#f5f7fa',
  '--arch-attn-ink': '#24334a',
  '--arch-dense': '#556e4e',
  '--arch-dense-mid': '#a1b69b',
  '--arch-dense-soft': '#edf2eb',
  '--arch-dense-wash': '#f6f9f5',
  '--arch-dense-ink': '#2b3c27',
  '--arch-router': '#8c5650',
  '--arch-router-mid': '#c49c97',
  '--arch-router-soft': '#f6eceb',
  '--arch-router-wash': '#fbf6f5',
  '--arch-router-ink': '#4d2925',
  '--arch-expert': '#7d6643',
  '--arch-expert-mid': '#bfa989',
  '--arch-expert-soft': '#f5f0e7',
  '--arch-expert-wash': '#faf8f3',
  '--arch-expert-ink': '#43341d',
  '--arch-cache': '#566370',
  '--arch-cache-mid': '#9aa5b1',
  '--arch-cache-soft': '#edf0f3',
  '--arch-cache-wash': '#f5f7f9',
  '--arch-cache-ink': '#29323b',
};

const BASALT_FALLBACK_TOKENS = {
  '--arch-surface': '#111418',
  '--arch-header-bg': '#111418',
  '--arch-sunken': '#161A20',
  '--arch-line': '#232830',
  '--arch-line-strong': '#343C47',
  '--arch-ink': '#ECEFF3',
  '--arch-ink-2': '#9AA3AE',
  '--arch-muted': '#636C77',
  '--arch-arrow': '#9AA3AE',
  '--arch-neutral': '#93a39d',
  '--arch-neutral-mid': '#4e5d58',
  '--arch-neutral-soft': '#212a27',
  '--arch-neutral-wash': '#1b2220',
  '--arch-neutral-ink': '#dfe5e2',
  '--arch-embed': '#7da5be',
  '--arch-embed-mid': '#445f70',
  '--arch-embed-soft': '#1c2932',
  '--arch-embed-wash': '#162027',
  '--arch-embed-ink': '#cfe2ee',
  '--arch-resid': '#a893b2',
  '--arch-resid-rail': '#8e7899',
  '--arch-resid-mid': '#5a4b63',
  '--arch-resid-soft': '#27202c',
  '--arch-resid-wash': '#1f1a23',
  '--arch-resid-ink': '#e2d5e8',
  '--arch-norm': '#b2ab99',
  '--arch-norm-mid': '#5e594c',
  '--arch-norm-soft': '#282620',
  '--arch-norm-wash': '#201e1a',
  '--arch-norm-ink': '#e4e0d5',
  '--arch-attn': '#849ec9',
  '--arch-attn-mid': '#445778',
  '--arch-attn-soft': '#1d2534',
  '--arch-attn-wash': '#171d29',
  '--arch-attn-ink': '#d4e1f5',
  '--arch-dense': '#8ab080',
  '--arch-dense-mid': '#476042',
  '--arch-dense-soft': '#1e291c',
  '--arch-dense-wash': '#172116',
  '--arch-dense-ink': '#d6e8d1',
  '--arch-router': '#c78b84',
  '--arch-router-mid': '#6e4540',
  '--arch-router-soft': '#2d1f1d',
  '--arch-router-wash': '#241918',
  '--arch-router-ink': '#f0d5d2',
  '--arch-expert': '#bfa477',
  '--arch-expert-mid': '#665539',
  '--arch-expert-soft': '#2a241a',
  '--arch-expert-wash': '#221d15',
  '--arch-expert-ink': '#ede0c8',
  '--arch-cache': '#8d9fae',
  '--arch-cache-mid': '#4b5966',
  '--arch-cache-soft': '#1e252c',
  '--arch-cache-wash': '#181e24',
  '--arch-cache-ink': '#d7e1ea',
};

function readPaletteTokens(host, theme = 'porcelain') {
  const isBasalt = theme === 'basalt';
  const defaults = isBasalt ? BASALT_FALLBACK_TOKENS : FALLBACK_TOKENS;
  const themeOwner = host?.closest?.('[data-theme]');
  const useComputed = !themeOwner || themeOwner.dataset.theme === theme;
  const rs = useComputed && host && typeof getComputedStyle === 'function' ? getComputedStyle(host) : null;
  const tok = (name) => {
    const val = rs ? rs.getPropertyValue(name).trim() : '';
    if (val && (!isBasalt || val.toLowerCase() !== (FALLBACK_TOKENS[name] || '').toLowerCase())) return val;
    return defaults[name] || FALLBACK_TOKENS[name] || '';
  };
  const T = {
    surface: tok('--arch-surface'),
    headerBg: tok('--arch-header-bg'),
    sunken: tok('--arch-sunken'),
    line: tok('--arch-line'),
    lineStrong: tok('--arch-line-strong'),
    ink: tok('--arch-ink'),
    ink2: tok('--arch-ink-2'),
    muted: tok('--arch-muted'),
    arrow: tok('--arch-arrow'),
  };
  const FAMILIES = ['neutral', 'embed', 'resid', 'norm', 'attn', 'dense', 'router', 'expert', 'cache'];
  const ARCH = Object.fromEntries(
    FAMILIES.map((k) => [
      k,
      {
        strong: tok(`--arch-${k}`),
        mid: tok(`--arch-${k}-mid`),
        soft: tok(`--arch-${k}-soft`),
        wash: tok(`--arch-${k}-wash`),
        ink: tok(`--arch-${k}-ink`),
        ...(k === 'resid' ? { rail: tok('--arch-resid-rail') } : {}),
      },
    ])
  );
  return { T, ARCH };
}

function computeAccounting(spec) {
  const V = spec.vocab;
  const H = spec.hidden;
  const N = spec.numLayers;
  const nH = spec.numHeads;
  const nKV = spec.numKvHeads;
  const dH = spec.headDim;
  const qDim = spec.qDim;
  const kvDim = spec.kvDim;
  const I = spec.intermediate;
  const isMoe = spec.ffnKind === 'moe';
  const E = spec.numExperts;
  const K = spec.topK;

  const embedParams = V * H;
  const lmHeadParams = spec.tieWordEmbeddings ? 0 : V * H;
  const normsPerLayer = 2 * H + 2 * dH; // input_ln + post_attn_ln + q_norm + k_norm
  const attnPerLayer = H * qDim + 2 * H * kvDim + qDim * H; // attention_bias = false
  const routerPerLayer = isMoe ? H * E : 0;
  const oneExpertParams = 3 * H * I;
  const ffnPerLayerTotal = isMoe ? routerPerLayer + E * oneExpertParams : oneExpertParams;
  const ffnPerLayerActive = isMoe ? routerPerLayer + K * oneExpertParams : oneExpertParams;
  const perLayerTotal = normsPerLayer + attnPerLayer + ffnPerLayerTotal;
  const perLayerActive = normsPerLayer + attnPerLayer + ffnPerLayerActive;

  const totalParams = embedParams + lmHeadParams + H + N * perLayerTotal;
  const activeParams = embedParams + lmHeadParams + H + N * perLayerActive;
  const nonEmbedTotal = totalParams - embedParams - lmHeadParams;
  const nonEmbedActive = activeParams - embedParams - lmHeadParams;
  const routedTotalParams = isMoe ? N * E * oneExpertParams : 0;
  const routedSharePct = isMoe ? ((routedTotalParams / totalParams) * 100).toFixed(1) : '0.0';
  const ffnShareLayerPct = ((ffnPerLayerTotal / perLayerTotal) * 100).toFixed(1);
  const attnShareLayerPct = ((attnPerLayer / perLayerTotal) * 100).toFixed(1);
  const kvKiBPerLayer = spec.kvBytesPerTokenLayer / 1024;
  const kv32kGiB = ((spec.kvKiBPerTokenTotal * 32768) / (1024 * 1024)).toFixed(2);
  const kv40kGiB = ((spec.kvKiBPerTokenTotal * 40960) / (1024 * 1024)).toFixed(2);

  return {
    V, H, N, nH, nKV, dH, qDim, kvDim, I, isMoe, E, K,
    embedParams, lmHeadParams, normsPerLayer, attnPerLayer, routerPerLayer,
    oneExpertParams, ffnPerLayerTotal, ffnPerLayerActive, perLayerTotal, perLayerActive,
    totalParams, activeParams, nonEmbedTotal, nonEmbedActive,
    routedTotalParams, routedSharePct, ffnShareLayerPct, attnShareLayerPct,
    kvKiBPerLayer, kv32kGiB, kv40kGiB,
    nativeCtx: 32768,
    maxPosEmbeddings: 40960,
    eps: '1e-6',
  };
}

function createDrawingContext(T, ARCH) {
  const nodeRegistry = new Map();
  let nodeSeq = 0;

  const plateTone = (comp) => {
    const c = ARCH[comp] || ARCH.neutral;
    return {
      fill: c.wash,
      stroke: mix(c.mid, T.line, 0.35),
      label: c.ink,
    };
  };

  function registerMeta(meta, comp = null) {
    if (!meta) return '';
    const id = `qn${++nodeSeq}`;
    nodeRegistry.set(id, { ...meta, comp: meta.comp || comp || '' });
    return ` data-nid="${id}"`;
  }

  function topBandPath(x, y, w, rx, h) {
    const r = Math.min(rx, h);
    return `M${x.toFixed(1)} ${(y + h).toFixed(1)} L${x.toFixed(1)} ${(y + r).toFixed(1)} Q${x.toFixed(1)} ${y.toFixed(1)} ${(x + r).toFixed(1)} ${y.toFixed(1)} L${(x + w - r).toFixed(1)} ${y.toFixed(1)} Q${(x + w).toFixed(1)} ${y.toFixed(1)} ${(x + w).toFixed(1)} ${(y + r).toFixed(1)} L${(x + w).toFixed(1)} ${(y + h).toFixed(1)} Z`;
  }

  function smoothOrtho(pts, r = 6) {
    if (pts.length < 2) return '';
    if (pts.length === 2) return `M${pts[0][0]} ${pts[0][1]} L${pts[1][0]} ${pts[1][1]}`;
    let d = `M${pts[0][0]} ${pts[0][1]}`;
    for (let i = 1; i < pts.length - 1; i++) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[i + 1];
      const dx1 = x1 - x0, dy1 = y1 - y0, L1 = Math.hypot(dx1, dy1) || 1;
      const dx2 = x2 - x1, dy2 = y2 - y1, L2 = Math.hypot(dx2, dy2) || 1;
      const rc = Math.min(r, L1 * 0.45, L2 * 0.45);
      const ax = x1 - (dx1 / L1) * rc, ay = y1 - (dy1 / L1) * rc;
      const bx = x1 + (dx2 / L2) * rc, by = y1 + (dy2 / L2) * rc;
      d += ` L${ax.toFixed(1)} ${ay.toFixed(1)} Q${x1.toFixed(1)} ${y1.toFixed(1)} ${bx.toFixed(1)} ${by.toFixed(1)}`;
    }
    const last = pts[pts.length - 1];
    d += ` L${last[0]} ${last[1]}`;
    return d;
  }

  function drawArrow(pts, { w = 1.35, dash = '', head = true, label = '', lx = null, ly = null } = {}) {
    const stroke = T.arrow;
    const d = smoothOrtho(pts, 6);
    let out = `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
    if (head && pts.length >= 2) {
      const [a, b] = pts.slice(-2);
      const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
      const ux = dx / L, uy = dy / L;
      const len = 6.2, half = 2.8, notch = 1.3;
      const p1x = b[0] - ux * len - uy * half, p1y = b[1] - uy * len + ux * half;
      const p2x = b[0] - ux * (len - notch), p2y = b[1] - uy * (len - notch);
      const p3x = b[0] - ux * len + uy * half, p3y = b[1] - uy * len - ux * half;
      out += `<path d="M${b[0].toFixed(1)} ${b[1].toFixed(1)} L${p1x.toFixed(1)} ${p1y.toFixed(1)} L${p2x.toFixed(1)} ${p2y.toFixed(1)} L${p3x.toFixed(1)} ${p3y.toFixed(1)} Z" fill="${stroke}"/>`;
    }
    if (label) {
      const mx = lx !== null ? lx : (pts[0][0] + pts[pts.length - 1][0]) / 2;
      const my = ly !== null ? ly : (pts[0][1] + pts[pts.length - 1][1]) / 2;
      const approxW = [...label].reduce((acc, ch) => acc + (ch.charCodeAt(0) > 127 ? 10.0 : 5.7), 0) + 10;
      out += `<rect x="${(mx - approxW / 2).toFixed(1)}" y="${(my - 9.8).toFixed(1)}" width="${approxW.toFixed(1)}" height="14.2" rx="3.5" fill="${T.surface}" fill-opacity="0.96" stroke="${T.line}" stroke-width="0.8"/>`;
      out += `<text x="${mx.toFixed(1)}" y="${my.toFixed(1)}" font-size="9.8" font-weight="600" fill="${T.ink2}" text-anchor="middle" class="mono">${esc(label)}</text>`;
    }
    return out;
  }

  function drawBox({
    x, y, w, h,
    title, sub = '',
    comp = null,
    kind = 'op',
    stack = false,
    jump = '',
    badge = '',
    meta = null,
  }) {
    const rx = kind === 'io' ? h / 2 : 6;
    const c = comp && ARCH[comp] ? ARCH[comp] : null;
    const nidAttr = registerMeta(meta || { title, shape: sub, detail: '', src: '', panel: '' }, comp);
    const jumpAttr = jump ? ` data-jump-target="${jump}"` : '';
    const g = [];

    if (kind === 'cache') {
      const cc = ARCH.cache;
      g.push(`<g class="box" data-comp="${comp || 'cache'}" data-kind="cache"${nidAttr}${jumpAttr}>`);
      g.push(`<title>${esc(title)}${sub ? ' · ' + esc(sub) : ''}</title>`);
      g.push(`<rect class="card-ring" x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="${cc.soft}" stroke="${cc.strong}" stroke-width="1.2" stroke-dasharray="4 2.5"/>`);
      if (sub) {
        g.push(`<text x="${(x + w / 2).toFixed(1)}" y="${(y + h / 2 - 3.8).toFixed(1)}" font-size="11.3" font-weight="700" fill="${cc.ink}" text-anchor="middle">${esc(title)}</text>`);
        g.push(`<text x="${(x + w / 2).toFixed(1)}" y="${(y + h / 2 + 11.2).toFixed(1)}" font-size="9.9" font-weight="600" fill="${cc.ink}" text-anchor="middle" class="mono">${esc(sub)}</text>`);
      } else {
        g.push(`<text x="${(x + w / 2).toFixed(1)}" y="${(y + h / 2 + 4).toFixed(1)}" font-size="11.3" font-weight="700" fill="${cc.ink}" text-anchor="middle">${esc(title)}</text>`);
      }
      g.push('</g>');
      return g.join('');
    }

    g.push(`<g class="box" data-comp="${comp || ''}" data-kind="${kind === 'weight' ? 'weight' : 'data'}"${nidAttr}${jumpAttr}>`);
    g.push(`<title>${esc(title)}${sub ? ' · ' + esc(sub) : ''}${meta?.src ? ' · ' + esc(meta.src) : ''}</title>`);

    if (stack && c) {
      g.push(`<rect x="${x + 4.8}" y="${y - 4.8}" width="${w}" height="${h}" rx="${rx}" fill="${T.surface}" stroke="${c.mid}" stroke-width="0.95"/>`);
      g.push(`<rect x="${x + 2.4}" y="${y - 2.4}" width="${w}" height="${h}" rx="${rx}" fill="${c.wash}" stroke="${c.mid}" stroke-width="0.95"/>`);
    }

    if (kind === 'weight') {
      const pal = ARCH[comp && ARCH[comp] ? comp : 'neutral'];
      g.push(`<rect class="card-ring" x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${pal.soft}" stroke="${pal.mid}" stroke-width="1.25" data-role="wt"/>`);
      if (sub) {
        const subFont = sub.length > 34 && w < 280 ? 9.3 : sub.length > 24 && w < 220 ? 9.5 : 10.0;
        g.push(`<text x="${(x + w / 2).toFixed(1)}" y="${(y + h / 2 - 3.6).toFixed(1)}" font-size="11.4" font-weight="700" fill="${T.ink}" text-anchor="middle">${esc(title)}</text>`);
        g.push(`<text x="${(x + w / 2).toFixed(1)}" y="${(y + h / 2 + 10.8).toFixed(1)}" font-size="${subFont}" font-weight="600" fill="${pal.ink}" text-anchor="middle" class="mono">${esc(sub)}</text>`);
      } else {
        g.push(`<text x="${(x + w / 2).toFixed(1)}" y="${(y + h / 2 + 4.2).toFixed(1)}" font-size="11.6" font-weight="700" fill="${T.ink}" text-anchor="middle">${esc(title)}</text>`);
      }
    } else if (kind === 'kernel') {
      const pal = ARCH[comp && ARCH[comp] ? comp : 'neutral'];
      g.push(`<rect class="card-ring" x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${pal.soft}" stroke="${pal.strong}" stroke-width="1.55" data-role="op"/>`);
      if (sub) {
        const kFont = w < 220 ? 9.5 : 10.1;
        g.push(`<text x="${(x + w / 2).toFixed(1)}" y="${(y + h / 2 - 4.2).toFixed(1)}" font-size="11.6" font-weight="750" fill="${pal.ink}" text-anchor="middle">${esc(title)}</text>`);
        g.push(`<text x="${(x + w / 2).toFixed(1)}" y="${(y + h / 2 + 11.2).toFixed(1)}" font-size="${kFont}" font-weight="600" fill="${T.ink}" text-anchor="middle" class="mono">${esc(sub)}</text>`);
      } else {
        g.push(`<text x="${(x + w / 2).toFixed(1)}" y="${(y + h / 2 + 4.4).toFixed(1)}" font-size="11.8" font-weight="750" fill="${pal.ink}" text-anchor="middle">${esc(title)}</text>`);
      }
    } else if (kind === 'io') {
      g.push(`<rect class="card-ring" x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${T.headerBg}" stroke="${T.lineStrong}" stroke-width="1.15" data-role="res"/>`);
      if (sub) {
        g.push(`<text x="${(x + w / 2).toFixed(1)}" y="${(y + h / 2 - 3.4).toFixed(1)}" font-size="11.3" font-weight="700" fill="${T.ink}" text-anchor="middle">${esc(title)}</text>`);
        g.push(`<text x="${(x + w / 2).toFixed(1)}" y="${(y + h / 2 + 10.8).toFixed(1)}" font-size="10.0" font-weight="500" fill="${T.ink2}" text-anchor="middle" class="mono">${esc(sub)}</text>`);
      } else {
        g.push(`<text x="${(x + w / 2).toFixed(1)}" y="${(y + h / 2 + 4.2).toFixed(1)}" font-size="11.5" font-weight="700" fill="${T.ink}" text-anchor="middle">${esc(title)}</text>`);
      }
    } else {
      g.push(`<rect class="card-ring" x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${T.surface}" stroke="${T.lineStrong}" stroke-width="1.15" data-role="op"/>`);
      if (sub) {
        g.push(`<text x="${(x + w / 2).toFixed(1)}" y="${(y + h / 2 - 3.4).toFixed(1)}" font-size="11.3" font-weight="650" fill="${T.ink}" text-anchor="middle">${esc(title)}</text>`);
        g.push(`<text x="${(x + w / 2).toFixed(1)}" y="${(y + h / 2 + 10.8).toFixed(1)}" font-size="10.0" font-weight="500" fill="${T.ink2}" text-anchor="middle" class="mono">${esc(sub)}</text>`);
      } else {
        g.push(`<text x="${(x + w / 2).toFixed(1)}" y="${(y + h / 2 + 4.2).toFixed(1)}" font-size="11.5" font-weight="650" fill="${T.ink}" text-anchor="middle">${esc(title)}</text>`);
      }
    }

    if (badge) {
      const bw = [...badge].reduce((a, ch) => a + (ch.charCodeAt(0) > 127 ? 9.4 : 5.5), 0) + 10;
      const bx = x + w - bw - 5, by = y + 4;
      g.push(`<rect x="${bx.toFixed(1)}" y="${by}" width="${bw.toFixed(1)}" height="14" rx="4" fill="${T.surface}" stroke="${T.lineStrong}" stroke-width="0.95"/>`);
      g.push(`<text x="${(bx + bw / 2).toFixed(1)}" y="${by + 10.1}" font-size="9.1" font-weight="700" fill="${T.ink2}" text-anchor="middle">${esc(badge)}</text>`);
    }

    g.push('</g>');
    return g.join('');
  }

  function drawCircleOp(cx, cy, r, sym, meta = null, comp = 'resid') {
    const nid = registerMeta(meta, comp);
    return `<g class="box" data-comp="${comp}" data-kind="op"${nid}><title>${esc(meta?.title || sym)}</title><circle class="card-ring" cx="${cx}" cy="${cy}" r="${r}" fill="${T.surface}" stroke="${T.ink2}" stroke-width="1.4"/><text x="${cx}" y="${cy + 4.4}" font-size="12.5" font-weight="750" fill="${T.ink}" text-anchor="middle">${esc(sym)}</text></g>`;
  }

  function drawSubPlate(x, y, w, h, label, tone = null, { rightLabel = '', labelX = null, anchor = 'start' } = {}) {
    const fill = tone ? tone.fill : T.headerBg;
    const stroke = tone ? tone.stroke : T.lineStrong;
    const labelColor = tone ? tone.label : T.muted;
    const tx = labelX !== null ? labelX : x + 12;
    let out = `<g class="sub-plate"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="1.05" stroke-dasharray="4 3"/>`;
    if (label) {
      out += `<text x="${tx.toFixed(1)}" y="${y + 16}" font-size="10.4" font-weight="700" fill="${labelColor}" text-anchor="${anchor}">${esc(label)}</text>`;
    }
    if (rightLabel) {
      out += `<text x="${(x + w - 12).toFixed(1)}" y="${y + 16}" font-size="10.1" font-weight="600" fill="${labelColor}" text-anchor="end">${esc(rightLabel)}</text>`;
    }
    out += '</g>';
    return out;
  }

  function drawPanelFrame(id, letter, ox, oy, w, h, title, subtitle) {
    const headPath = topBandPath(ox + 0.6, oy + 0.6, w - 1.2, 11.5, 53.4);
    return [
      `<g id="${id}">`,
      `<rect class="panel-frame" x="${ox}" y="${oy}" width="${w}" height="${h}" rx="12" fill="${T.surface}" stroke="${T.line}" stroke-width="1.2"/>`,
      `<path d="${headPath}" fill="${T.headerBg}"/>`,
      `<line x1="${ox}" y1="${oy + 54}" x2="${ox + w}" y2="${oy + 54}" stroke="${T.line}" stroke-width="1"/>`,
      `<rect x="${ox + 16}" y="${oy + 15}" width="24" height="24" rx="5.5" fill="${T.ink}"/>`,
      `<text x="${ox + 28}" y="${oy + 31.3}" font-size="13" font-weight="750" fill="${T.surface}" text-anchor="middle" class="mono">${esc(letter)}</text>`,
      `<text x="${ox + 48}" y="${oy + 27}" font-size="14.6" font-weight="750" fill="${T.ink}">${esc(title)}</text>`,
      `<text x="${ox + 48}" y="${oy + 44}" font-size="11.3" font-weight="500" fill="${T.muted}">${subtitle}</text>`,
      '</g>',
    ].join('');
  }

  const hi = (s) => `<tspan fill="${T.ink2}" font-weight="650" class="mono">${esc(s)}</tspan>`;

  return {
    nodeRegistry,
    plateTone,
    registerMeta,
    drawArrow,
    drawBox,
    drawCircleOp,
    drawSubPlate,
    drawPanelFrame,
    hi,
  };
}

// ============================================================================
// PANEL (a): Whole-Model Forward Backbone (ox=20, oy=16, w=484, h=796)
// ============================================================================
function buildPanelA(ox, oy, spec, acc, T, ARCH, ctx) {
  const { drawPanelFrame, drawBox, drawArrow, drawCircleOp, registerMeta, hi } = ctx;
  const { V, H, N, nKV, isMoe, embedParams } = acc;
  const w = 484, h = 796;
  const srcMod = isMoe ? 'modeling_qwen3_moe.py' : 'modeling_qwen3.py';
  const modelCls = isMoe ? 'Qwen3MoeModel' : 'Qwen3Model';
  const layerCls = isMoe ? 'Qwen3MoeDecoderLayer' : 'Qwen3DecoderLayer';
  const attnCls = isMoe ? 'Qwen3MoeAttention' : 'Qwen3Attention';

  const g = [
    drawPanelFrame(
      'panel-a', 'a', ox, oy, w, h,
      '全模型前向主干 (Whole-Model Forward)',
      `分词 → 词表嵌入 → ${hi('1 路残差')} × ${hi(N + ' 同构层')} → 末层归一化 → 独立输出头`
    ),
  ];

  const bx = ox + 22, bw = 336, cx = bx + bw / 2;
  const busX = ox + 424;

  // 1. Input tokens
  g.push(drawBox({
    x: bx, y: oy + 66, w: bw, h: 38,
    title: '输入文本与分词 (Tokenizer)',
    sub: `切分为 T 个 token ID [T] · 词表 ${fmt(V)}`,
    kind: 'io',
    meta: {
      panel: '(a)',
      title: '输入分词',
      shape: 'input_ids [B, T]',
      detail: `按 Qwen3 BPE 词表切分为离散编号，词表规模 vocab_size = ${fmt(V)}`,
      src: `${srcMod} · tokenizer_config.json`,
    },
  }));
  g.push(drawArrow([[cx, oy + 104], [cx, oy + 116]]));

  // 2. embed_tokens (first .box[data-comp="embed"] — preserves tie_word_embeddings=false detail contract)
  g.push(drawBox({
    x: bx, y: oy + 116, w: bw, h: 42,
    title: '词表嵌入 embed_tokens',
    sub: `查表 → [T, ${H}] · W [${V}, ${H}]`,
    comp: 'embed', kind: 'weight',
    meta: {
      panel: '(a)',
      title: 'embed_tokens 词表查表',
      shape: `[T] → [T, ${H}] · weight [${V}, ${H}]`,
      detail: `按 token ID 直接查行得 ${H} 维向量（约 ${(embedParams / 1e9).toFixed(2)}B 参数）；tie_word_embeddings=false，与输出头 lm_head 不共享权重`,
      src: `${srcMod} · config.json`,
    },
  }));
  g.push(drawArrow([[cx, oy + 158], [cx, oy + 170]]));

  // 3. Single-stream residual entry
  g.push(drawBox({
    x: bx, y: oy + 170, w: bw, h: 38,
    title: '单路残差流入口 X₀ (1-Stream Residual)',
    sub: `[T, ${H}] · 恒等直通（对比 GLM 4 路 mHC）`,
    comp: 'resid', kind: 'io',
    meta: {
      panel: '(a)',
      title: '单路标准残差主干初始化',
      shape: `X₀ [T, ${H}]`,
      detail: `Qwen3 采用标准单路 Pre-Norm 残差流贯通全部 ${N} 层（无 mHC 4 路流形扩展与 Sinkhorn 混合开销）`,
      src: `${srcMod}:${modelCls}.forward`,
    },
  }));

  // Single-lane mauve-gray residual bus along the right side of panel (a)
  const busTop = oy + 189, busBot = oy + 634;
  g.push(drawArrow([[bx + bw, busTop], [busX - 2, busTop]]));
  g.push(`<line x1="${busX}" y1="${busTop}" x2="${busX}" y2="${busBot}" stroke="${ARCH.resid.rail}" stroke-width="2.8" stroke-linecap="round" data-comp="resid" data-role="res"/>`);
  g.push(`<text x="${busX}" y="${busTop - 22}" font-size="10.2" font-weight="700" fill="${T.ink2}" text-anchor="middle">1 路残差流</text>`);
  g.push(`<text x="${busX}" y="${busTop - 9}" font-size="9.4" font-weight="600" fill="${T.muted}" text-anchor="middle" class="mono">[T, ${H}]</text>`);

  // 4. xN Homogeneous Decoder Layer Plate
  const py = oy + 220, ph = 376, px = ox + 14, pw = 366;
  g.push(`<rect x="${px}" y="${py}" width="${pw}" height="${ph}" rx="9" fill="${T.headerBg}" stroke="${T.lineStrong}" stroke-width="1.25"/>`);
  g.push(`<text x="${px + 14}" y="${py + 21}" font-size="13" font-weight="750" fill="${T.ink}">× ${N} 层同构解码器 (L00–L${N - 1})</text>`);
  const bJumpNid = registerMeta({
    panel: '(a) → (b)',
    title: `${N} 层全同构排布总览`,
    shape: `${N} × (GQA ${spec.gqaRatio}:1 + ${isMoe ? '128选8 MoE' : '稠密 SwiGLU'})`,
    detail: `点击定位至 (b) 查看 ${N} 层同构排布矩阵、KV Cache 显存核算与 GLM-5.3-Flash 结构对照`,
    src: 'config.json:num_hidden_layers',
  }, 'neutral');
  g.push(`<g class="box" data-jump-target="panel-b"${bJumpNid}><rect class="card-ring" x="${px + pw - 106}" y="${py + 7}" width="94" height="19" rx="5" fill="${T.surface}" stroke="${T.lineStrong}" stroke-width="1"/><text x="${px + pw - 59}" y="${py + 20}" font-size="10.1" font-weight="650" fill="${T.ink2}" text-anchor="middle">层排布见 (b)</text></g>`);

  const ix = bx + 6, iw = bw - 12, icx = ix + iw / 2;

  // Attention half
  const yNorm1 = py + 32;
  g.push(`<circle cx="${busX}" cy="${yNorm1 + 21}" r="3.4" fill="${ARCH.resid.rail}"/>`);
  g.push(drawArrow([[busX - 3, yNorm1 + 21], [ix + iw, yNorm1 + 21]]));
  g.push(drawBox({
    x: ix, y: yNorm1, w: iw, h: 42,
    title: 'RMSNorm 1 (input_layernorm)',
    sub: `γ₁ [${H}] · 输出 x_attn [T, ${H}]`,
    comp: 'norm', kind: 'weight',
    meta: {
      panel: '(a)',
      title: 'input_layernorm (Pre-RMSNorm ①)',
      shape: `[T, ${H}] → [T, ${H}] · γ₁ [${H}]`,
      detail: `FP32 均方根归一化 (rms_norm_eps = ${acc.eps}) 乘可学习缩放向量 γ₁，残差主干保持原值旁路直通`,
      src: `${srcMod}:${layerCls}.forward`,
    },
  }));
  g.push(drawArrow([[icx, yNorm1 + 42], [icx, yNorm1 + 54]]));

  const yAttn = yNorm1 + 54;
  g.push(drawBox({
    x: ix, y: yAttn, w: iw, h: 46,
    title: `GQA ${spec.gqaRatio}:1 注意力 + 逐头 QK-Norm + RoPE`,
    sub: `32Q : ${nKV}KV (d_h=128) · ${spec.kvBytesPerTokenLayer} B/tok/层 · 见 (c)`,
    comp: 'attn', kind: 'weight', jump: 'panel-c', badge: '图 c',
    meta: {
      panel: '(a) → (c)',
      title: `GQA ${spec.gqaRatio}:1 分组注意力子层`,
      shape: `[T, ${H}] → [T, ${H}] · Q[32,128], K/V[${nKV},128]`,
      detail: `每 ${spec.gqaRatio} 个 Q 头共享 1 个 KV 头；RoPE (θ=1M) 前对 Q/K 逐头做 128 维 RMSNorm，V 不参与 QK-Norm/RoPE`,
      src: `${srcMod}:${attnCls}`,
    },
  }));
  g.push(drawArrow([[icx, yAttn + 46], [icx, yAttn + 58]]));

  const yAdd1 = yAttn + 58;
  g.push(drawBox({
    x: ix, y: yAdd1, w: iw, h: 38,
    title: '残差相加 ① (注意力出口)',
    sub: `res₁ = x + attn_out → 写回单路 [T, ${H}]`,
    comp: 'resid', kind: 'op',
    meta: {
      panel: '(a)',
      title: '注意力段残差相加',
      shape: `[T, ${H}] + [T, ${H}] → res₁ [T, ${H}]`,
      detail: `输出投影 W_o [4096→${H}] 映射回隐藏维后与旁路残差逐元素相加`,
      src: `${srcMod}:${layerCls}.forward`,
    },
  }));
  g.push(drawArrow([[ix + iw, yAdd1 + 19], [busX - 11, yAdd1 + 19]]));
  g.push(drawCircleOp(busX, yAdd1 + 19, 10, '⊕', {
    panel: '(a)',
    title: '单路残差相加 ①',
    shape: `res₁ = x + attn_out [T, ${H}]`,
    detail: `标准单路逐元素加法写回主干（无额外投影参数）`,
    src: `${srcMod}:Qwen3DecoderLayer.forward`,
  }));

  // Divider between Attention half and FFN half
  const yDiv = yAdd1 + 50;
  g.push(`<line x1="${ix}" y1="${yDiv}" x2="${ix + iw}" y2="${yDiv}" stroke="${T.lineStrong}" stroke-width="1" stroke-dasharray="3.5 3"/>`);

  // FFN half
  const yNorm2 = yDiv + 12;
  g.push(`<circle cx="${busX}" cy="${yNorm2 + 21}" r="3.4" fill="${ARCH.resid.rail}"/>`);
  g.push(drawArrow([[busX - 3, yNorm2 + 21], [ix + iw, yNorm2 + 21]]));
  g.push(drawBox({
    x: ix, y: yNorm2, w: iw, h: 42,
    title: 'RMSNorm 2 (post_attention_layernorm)',
    sub: `γ₂ [${H}] · 输出 x_ffn [T, ${H}]`,
    comp: 'norm', kind: 'weight',
    meta: {
      panel: '(a)',
      title: 'post_attention_layernorm (Pre-RMSNorm ②)',
      shape: `[T, ${H}] → [T, ${H}] · γ₂ [${H}]`,
      detail: `前馈子层入口 RMSNorm 归一化，res₁ 保持原值沿右侧主干旁路向下`,
      src: `${srcMod}:${layerCls}.forward`,
    },
  }));
  g.push(drawArrow([[icx, yNorm2 + 42], [icx, yNorm2 + 54]]));

  const yFfn = yNorm2 + 54;
  g.push(drawBox({
    x: ix, y: yFfn, w: iw, h: 46,
    title: isMoe ? '128 选 8 稀疏 MoE 前馈' : '稠密 SwiGLU 前馈 (MLP)',
    sub: isMoe
      ? `FP32 Softmax 重归一 (Σw=1) · I_moe=768 · 0 共享 · 见 (d)`
      : `4,096 → 12,288 → 4,096 · 全层同构 · 见 (d)`,
    comp: isMoe ? 'expert' : 'dense', kind: 'weight', jump: 'panel-d', badge: '图 d',
    meta: {
      panel: '(a) → (d)',
      title: isMoe ? '128 选 8 稀疏混合专家前馈' : '稠密 SwiGLU 前馈网络',
      shape: isMoe ? `[T, ${H}] → 8×[T, 768] → [T, ${H}]` : `[T, ${H}] → [T, 12288] → [T, ${H}]`,
      detail: isMoe
        ? '每层 128 专家经 FP32 Softmax 选 Top-8 并重归一（Σw=1.0），无共享专家，全部 48 层均启用 MoE'
        : '标准 3 矩阵 SwiGLU 门控前馈（gate/up/down），无激活截断，单层 1.51 亿参数全激活',
      src: isMoe ? 'modeling_qwen3_moe.py:Qwen3MoeSparseMoeBlock' : 'modeling_qwen3.py:Qwen3MLP',
    },
  }));
  g.push(drawArrow([[icx, yFfn + 46], [icx, yFfn + 58]]));

  const yAdd2 = yFfn + 58;
  g.push(drawBox({
    x: ix, y: yAdd2, w: iw, h: 38,
    title: '残差相加 ② (本层输出)',
    sub: `x_out = res₁ + ffn_out → 下一层 [T, ${H}]`,
    comp: 'resid', kind: 'op',
    meta: {
      panel: '(a)',
      title: '前馈段残差相加',
      shape: `[T, ${H}] + [T, ${H}] → x_out [T, ${H}]`,
      detail: `写回后的单路隐藏状态直接进入下一同构层，重复 ${N} 层（L00–L${N - 1}）`,
      src: `${srcMod}:${layerCls}.forward`,
    },
  }));
  g.push(drawArrow([[ix + iw, yAdd2 + 19], [busX - 11, yAdd2 + 19]]));
  g.push(drawCircleOp(busX, yAdd2 + 19, 10, '⊕', {
    panel: '(a)',
    title: '单路残差相加 ②',
    shape: `x_out = res₁ + ffn_out [T, ${H}]`,
    detail: `完成本层计算并输出同形状张量至下一解码层`,
    src: `${srcMod}:Qwen3DecoderLayer.forward`,
  }));

  // 5. Post-backbone output stack
  const yFinalNorm = oy + 613;
  g.push(drawArrow([[busX, busBot], [bx + bw, busBot]]));
  g.push(drawBox({
    x: bx, y: yFinalNorm, w: bw, h: 42,
    title: '最终归一化 model.norm',
    sub: `RMSNorm γ [${H}] → last_hidden [T, ${H}]`,
    comp: 'norm', kind: 'weight',
    meta: {
      panel: '(a)',
      title: '主模型最终 RMSNorm',
      shape: `[T, ${H}] → [T, ${H}] · γ [${H}]`,
      detail: `经过全部 ${N} 层同构堆叠后对最终隐藏状态做 RMSNorm 统一尺度`,
      src: `${srcMod}:Qwen3Model.norm`,
    },
  }));
  g.push(drawArrow([[cx, yFinalNorm + 42], [cx, yFinalNorm + 56]]));

  const yLmHead = yFinalNorm + 56;
  g.push(drawBox({
    x: bx, y: yLmHead, w: bw, h: 44,
    title: '输出投影层 lm_head (独立权重)',
    sub: `${H} → ${fmt(V)} · W [${V}, ${H}] (不共享)`,
    comp: 'embed', kind: 'weight',
    meta: {
      panel: '(a)',
      title: 'lm_head 词表线性投影',
      shape: `[1, ${H}] → [1, ${V}] · weight [${V}, ${H}]`,
      detail: `tie_word_embeddings=false，与 embed_tokens 独立存储（约 ${(embedParams / 1e9).toFixed(2)}B 参数）；解码仅取末词向量打分`,
      src: `${srcMod}:Qwen3ForCausalLM.lm_head`,
    },
  }));
  g.push(drawArrow([[cx, yLmHead + 44], [cx, yLmHead + 58]]));

  const yPick = yLmHead + 58;
  g.push(drawBox({
    x: bx, y: yPick, w: bw, h: 40,
    title: '词表 Logits 与采样选词',
    sub: `[1, ${fmt(V)}] → Softmax · Argmax / 采样 → 下一 token`,
    comp: 'embed', kind: 'op',
    meta: {
      panel: '(a)',
      title: '下一个 token 采样与增量 Decode',
      shape: `[1, ${V}] → next_token_id`,
      detail: `Softmax 归一化为词表概率后选出下一词；增量 Decode 仅输入 1 个新词并复用全部 ${N} 层 KV Cache`,
      src: 'generation_config.json',
    },
  }));

  return { svg: g.join(''), w, h };
}

// ============================================================================
// PANEL (b): Homogeneous Layer Matrix + KV Cache + 3-Model Spec Ledger
// (ox=20, oy=830, w=484, h=546)
// ============================================================================
function buildPanelB(ox, oy, spec, acc, T, ARCH, ctx) {
  const { drawPanelFrame, registerMeta, hi } = ctx;
  const { H, N, nKV, isMoe, kvKiBPerLayer, kv32kGiB, kv40kGiB } = acc;
  const w = 484, h = 546;

  const g = [
    drawPanelFrame(
      'panel-b', 'b', ox, oy, w, h,
      `${N} 层全同构排布与 KV Cache 核算`,
      `全部 ${hi(N + ' 层')}拓扑完全一致 · 每层 ${hi('GQA ' + spec.gqaRatio + ':1')} + ${hi(isMoe ? '128选8 MoE' : '稠密 SwiGLU')} · 零异构层`
    ),
  ];

  // Periodic 4-row matrix (9x4 for 36 layers, 12x4 for 48 layers — matching GLM's Panel b tile grammar!)
  const cols = N / 4;
  const gx0 = isMoe ? ox + 58 : ox + 64;
  const cw = isMoe ? 30.5 : 40.5;
  const ch = 31;
  const gapX = isMoe ? 3.5 : 4.2;
  const gapY = 5;
  const gy0 = oy + 68;

  for (let r = 0; r < 4; r++) {
    const ry = gy0 + r * (ch + gapY) + ch / 2 + 3.5;
    g.push(`<text x="${gx0 - 6}" y="${ry}" font-size="9.5" font-weight="700" fill="${ARCH.attn.ink}" text-anchor="end" class="mono">+${r} GQA</text>`);
  }

  const attnTileTop = mix(ARCH.attn.soft, ARCH.attn.mid, 0.36);
  const ffnPal = isMoe ? ARCH.expert : ARCH.dense;
  const ffnTileBot = mix(ffnPal.soft, ffnPal.mid, isMoe ? 0.32 : 0.38);

  for (let i = 0; i < N; i++) {
    const col = Math.floor(i / 4), row = i % 4;
    const cx = gx0 + col * (cw + gapX), cy = gy0 + row * (ch + gapY);
    const label = String(i).padStart(2, '0');
    const desc = `L${label}：GQA ${spec.gqaRatio}:1 (32Q:${nKV}KV) + QK-Norm + RoPE + ${isMoe ? '128选8 稀疏 MoE (I_moe=768)' : '稠密 SwiGLU (I=12,288)'}`;
    const nid = registerMeta({
      panel: '(b)',
      title: `第 L${label} 层（全同构解码层）`,
      shape: `1 路残差 [T, ${H}] · KV ${spec.kvBytesPerTokenLayer} B/tok`,
      detail: `${desc} · 单层参数 ${(acc.perLayerTotal / 1e6).toFixed(1)}M（激活 ${(acc.perLayerActive / 1e6).toFixed(1)}M）`,
      src: 'config.json:num_hidden_layers',
    }, 'attn');
    g.push(`<g class="box" data-comp="attn"${nid}>`);
    g.push(`<title>${esc(desc)}</title>`);
    g.push(`<rect x="${cx.toFixed(1)}" y="${cy}" width="${cw}" height="${(ch * 0.56).toFixed(1)}" rx="3.5" fill="${attnTileTop}"/>`);
    g.push(`<rect x="${cx.toFixed(1)}" y="${(cy + ch * 0.52).toFixed(1)}" width="${cw}" height="${(ch * 0.48).toFixed(1)}" rx="3" fill="${ffnTileBot}"/>`);
    g.push(`<line x1="${(cx + 1).toFixed(1)}" y1="${(cy + ch * 0.54).toFixed(1)}" x2="${(cx + cw - 1).toFixed(1)}" y2="${(cy + ch * 0.54).toFixed(1)}" stroke="${T.surface}" stroke-width="0.9"/>`);
    g.push(`<rect class="card-ring" x="${cx.toFixed(1)}" y="${cy}" width="${cw}" height="${ch}" rx="4" fill="none" stroke="${ARCH.attn.mid}" stroke-width="1"/>`);
    g.push(`<text x="${(cx + cw / 2).toFixed(1)}" y="${cy + 13.2}" font-size="9.4" font-weight="750" fill="${T.ink}" text-anchor="middle" class="mono">${label}</text>`);
    g.push(`<text x="${(cx + cw / 2).toFixed(1)}" y="${cy + 26.5}" font-size="8.1" font-weight="650" fill="${ffnPal.ink}" text-anchor="middle">${isMoe ? '专' : '稠'}</text>`);
    g.push('</g>');
  }

  // Symmetric 2 x 2 archetype summary chips
  const sy = oy + 220;
  const chips = isMoe
    ? [
        [`L00–L47：GQA 8:1 + 128选8 MoE × 48`, ARCH.expert],
        [`decoder_sparse_step = 1 · 0 稠密层`, ARCH.router],
        [`全层逐头 QK-Norm + RoPE (θ = 1M)`, ARCH.attn],
        [`1 路标准残差 · 无 mHC · 无 MTP`, ARCH.resid],
      ]
    : [
        [`L00–L35：GQA 4:1 + 稠密 SwiGLU × 36`, ARCH.dense],
        [`全部 36 层同构 · 100% 权重激活`, ARCH.attn],
        [`全层逐头 QK-Norm + RoPE (θ = 1M)`, ARCH.norm],
        [`1 路标准残差 · 无 mHC · 无 MTP`, ARCH.resid],
      ];
  const chipW = (w - 32 - 8) / 2;
  chips.forEach(([txt, pal], idx) => {
    const cx = ox + 16 + (idx % 2) * (chipW + 8);
    const cy0 = sy + Math.floor(idx / 2) * 25;
    g.push(`<rect x="${cx}" y="${cy0}" width="${chipW}" height="21" rx="4.5" fill="${T.headerBg}" stroke="${T.line}" stroke-width="1"/>`);
    g.push(`<rect x="${cx + 7}" y="${cy0 + 5}" width="10" height="11" rx="2" fill="${pal.soft}" stroke="${pal.mid}" stroke-width="1"/>`);
    g.push(`<text x="${cx + 22}" y="${cy0 + 14.3}" font-size="10.0" font-weight="650" fill="${T.ink}">${esc(txt)}</text>`);
  });

  // KV Cache footprint box (ARCH.cache wash — exact GLM Panel b aesthetic)
  const cy = oy + 278;
  const cc = ARCH.cache;
  g.push(`<rect x="${ox + 16}" y="${cy}" width="${w - 32}" height="104" rx="8" fill="${cc.wash}" stroke="${cc.mid}" stroke-width="1.1"/>`);
  g.push(`<text x="${ox + 28}" y="${cy + 20}" font-size="11.2" font-weight="750" fill="${cc.ink}">推理 KV Cache 显存核算 (BF16 · GQA ${spec.gqaRatio}:1)</text>`);
  g.push(`<text x="${ox + 28}" y="${cy + 42}" font-size="10.4" font-weight="650" fill="${T.ink}">· 单层每词：<tspan font-weight="500" fill="${T.ink2}">2 × ${nKV} KV 头 × 128 × 2B = </tspan><tspan font-weight="700" fill="${ARCH.attn.ink}" class="mono">${fmt(spec.kvBytesPerTokenLayer)} B (${kvKiBPerLayer} KiB)</tspan></text>`);
  g.push(`<text x="${ox + 28}" y="${cy + 64}" font-size="10.4" font-weight="650" fill="${T.ink}">· 全模型 (${N} 层)：<tspan font-weight="700" fill="${ARCH.attn.ink}" class="mono">${spec.kvKiBPerTokenTotal} KiB/tok</tspan><tspan font-weight="500" fill="${T.ink2}">（较 32KV MHA 压缩 ${spec.gqaRatio}×）</tspan></text>`);
  g.push(`<text x="${ox + 28}" y="${cy + 86}" font-size="10.3" font-weight="650" fill="${T.ink}">· 单并发上下文：<tspan font-weight="500" fill="${T.ink2}">原生 32K ≈ </tspan><tspan font-weight="700" fill="${cc.ink}" class="mono">${kv32kGiB} GiB</tspan><tspan font-weight="500" fill="${T.ink2}"> · 配置上限 40K ≈ </tspan><tspan font-weight="700" fill="${cc.ink}" class="mono">${kv40kGiB} GiB</tspan></text>`);

  // Cross-architecture quick comparison card (Qwen3-8B vs Qwen3-30B-A3B vs GLM-5.3-Flash)
  const ty = oy + 394, th = 136;
  g.push(`<rect x="${ox + 16}" y="${ty}" width="${w - 32}" height="${th}" rx="8" fill="${T.headerBg}" stroke="${T.line}" stroke-width="1.1"/>`);
  g.push(`<text x="${ox + 28}" y="${ty + 21}" font-size="11.1" font-weight="750" fill="${T.ink}">站内三模型架构速览 (点击顶部按钮可实时切换)</text>`);
  g.push(`<line x1="${ox + 28}" y1="${ty + 30}" x2="${ox + w - 28}" y2="${ty + 30}" stroke="${T.line}" stroke-width="1"/>`);

  const colX = [ox + 28, ox + 130, ox + 240, ox + 356];
  const headers = ['模型', '残差 / 层数', '注意力', '前馈 / KV'];
  headers.forEach((hd, i) => {
    g.push(`<text x="${colX[i]}" y="${ty + 46}" font-size="9.5" font-weight="700" fill="${T.muted}">${hd}</text>`);
  });

  const rows = [
    { key: '8b', vals: ['Qwen3-8B', '1路 · 36同构', 'GQA 4:1 + QK-N', '稠密 · 144 KiB'] },
    { key: '30b-a3b', vals: ['Qwen3-30B-A3B', '1路 · 48同构', 'GQA 8:1 + QK-N', '128选8 · 96 KiB'] },
    { key: 'glm', vals: ['GLM-5.3-Flash', '4路mHC · 45+1', '34 KDA+11 MLA', '288选8+1 · 压缩'] },
  ];
  rows.forEach((row, idx) => {
    const ry = ty + 68 + idx * 24;
    const active = row.key === spec.variant;
    if (active) {
      g.push(`<rect x="${ox + 22}" y="${ry - 14}" width="${w - 44}" height="21" rx="4" fill="${T.surface}" stroke="${ARCH.attn.mid}" stroke-width="1"/>`);
    }
    row.vals.forEach((v, ci) => {
      g.push(`<text x="${colX[ci]}" y="${ry}" font-size="9.6" font-weight="${active || ci === 0 ? '700' : '500'}" fill="${active ? T.ink : T.ink2}"${ci >= 2 ? ' class="mono"' : ''}>${esc(v)}</text>`);
    });
  });

  return { svg: g.join(''), w, h };
}

// ============================================================================
// PANEL (c): GQA Attention + Per-Head QK-Norm + RoPE + KV Cache
// (ox=520, oy=16, w=980, h=742)
// ============================================================================
function buildPanelC(ox, oy, spec, acc, T, ARCH, ctx) {
  const { drawPanelFrame, drawSubPlate, drawBox, drawArrow, plateTone, hi } = ctx;
  const { H, N, nH, nKV, dH, qDim, kvDim, isMoe, attnPerLayer, kvKiBPerLayer } = acc;
  const w = 980, h = 742;
  const attnTone = plateTone('attn');
  const srcMod = isMoe ? 'modeling_qwen3_moe.py' : 'modeling_qwen3.py';
  const modelCls = isMoe ? 'Qwen3MoeModel' : 'Qwen3Model';
  const layerCls = isMoe ? 'Qwen3MoeDecoderLayer' : 'Qwen3DecoderLayer';
  const attnCls = isMoe ? 'Qwen3MoeAttention' : 'Qwen3Attention';

  const g = [
    drawPanelFrame(
      'panel-c', 'c', ox, oy, w, h,
      `GQA ${spec.gqaRatio}:1 分组注意力与逐头 QK-Norm (${N} 层全同构)`,
      `${hi(nH + ' Q 头 : ' + nKV + ' KV 头')} (d_h = ${hi(dH)}) · RoPE (θ = ${hi('1M')}) 前对 Q/K 逐头 QK-Norm · KV ${hi(kvKiBPerLayer + ' KiB/tok/层')}`
    ),
  ];

  // Top input capsule
  const inX = ox + 22, inW = w - 44;
  g.push(drawBox({
    x: inX, y: oy + 66, w: inW, h: 38,
    title: 'RMSNorm 1 输出 x_attn',
    sub: `[T, ${H}]`,
    comp: 'norm', kind: 'io',
    meta: {
      panel: '(c)',
      title: 'GQA 注意力子层输入 x_attn',
      shape: `[T, ${H}]`,
      detail: `来自 input_layernorm 的归一化隐藏向量，并行扇出至 Q、K、V 三个无偏置线性投影（attention_bias=false）`,
      src: `${srcMod}:${isMoe ? 'Qwen3MoeAttention' : 'Qwen3Attention'}.forward`,
    },
  }));

  // Two grouped sub-plates (y = oy + 120 .. oy + 448)
  const zy = oy + 120, zh = 328;
  const z1x = ox + 22, z1w = 276, z1cx = z1x + z1w / 2;
  const z2x = ox + 312, z2w = 646;
  const kx = z2x + 14, kw = 300, kcx = kx + kw / 2;
  const vx = z2x + 332, vw = 300, vcx = vx + vw / 2;

  g.push(drawSubPlate(z1x, zy, z1w, zh, `Query 支路 (${nH} 头)`, attnTone, { rightLabel: 'QK-Norm + RoPE' }));
  g.push(drawSubPlate(z2x, zy, z2w, zh, `Key / Value 分组通路 (${nKV} 头 · GQA ${spec.gqaRatio}:1)`, attnTone, { labelX: (kcx + vcx) / 2, anchor: 'middle', rightLabel: 'V 原值直通' }));

  const r1y = zy + 28, bh = 50;
  const r2y = zy + 102;
  const r3y = zy + 174;
  const r4y = zy + 248;

  // ---- Zone 1: Query branch ----
  g.push(drawArrow([[z1cx, oy + 104], [z1cx, r1y]]));
  g.push(drawBox({
    x: z1x + 12, y: r1y, w: z1w - 24, h: bh,
    title: `Q 投影 W_q (${nH} 头)`,
    sub: `${H}→${qDim} [${qDim},${H}] → [T,${nH},${dH}]`,
    comp: 'attn', kind: 'weight',
    meta: {
      panel: '(c)',
      title: 'self_attn.q_proj',
      shape: `[T, ${H}] → [T, ${nH}, ${dH}] · weight [${qDim}, ${H}]`,
      detail: `保留全部 ${nH} 个查询头（每头 ${dH} 维，无 bias），${isMoe ? '注意 30B-A3B 的 H=2048 而 Q 总宽仍为 4096（头维不随 H 缩小）' : '8B 中 Q 总宽 4096 与 H=4096 相等'}`,
      src: `${srcMod}:${isMoe ? 'Qwen3MoeAttention' : 'Qwen3Attention'}.q_proj`,
    },
  }));
  g.push(drawArrow([[z1cx, r1y + bh], [z1cx, r2y]]));
  g.push(drawBox({
    x: z1x + 12, y: r2y, w: z1w - 24, h: bh,
    title: '逐头 q_norm (RMSNorm)',
    sub: `γ_q [${dH}] · 32 头按 128 维独立归一`,
    comp: 'norm', kind: 'weight',
    meta: {
      panel: '(c)',
      title: 'self_attn.q_norm (Qwen3 标志设计)',
      shape: `[T, ${nH}, ${dH}] · γ_q [${dH}]`,
      detail: `在 RoPE 旋转之前对每个 Q 头的 ${dH} 维向量单独做 RMSNorm（共享长度 ${dH} 的 γ_q），稳定深层注意力 logits 尺度`,
      src: `${srcMod}:${isMoe ? 'Qwen3MoeAttention' : 'Qwen3Attention'}.q_norm`,
    },
  }));
  g.push(drawArrow([[z1cx, r2y + bh], [z1cx, r3y]]));
  g.push(drawBox({
    x: z1x + 12, y: r3y, w: z1w - 24, h: bh,
    title: 'RoPE 旋转位置编码 (Q)',
    sub: `64 对二维旋转 · θ = 1,000,000 → Q'`,
    comp: 'attn', kind: 'op',
    meta: {
      panel: '(c)',
      title: 'apply_rotary_pos_emb (Query)',
      shape: `Q' [T, ${nH}, ${dH}] · θ = 1,000,000`,
      detail: `将每头 ${dH} 维配成 64 对按 θ_k = pos · (10⁶)^(-2k/128) 旋转，原生训练窗口 32K、配置 max_position_embeddings = 40,960（可借 YaRN 扩至 131K；对比 GLM 全文本 NoPE）`,
      src: `${srcMod}:apply_rotary_pos_emb`,
    },
  }));

  // ---- Zone 2 Left Lane: Key branch ----
  g.push(drawArrow([[kcx, oy + 104], [kcx, r1y]]));
  g.push(drawBox({
    x: kx, y: r1y, w: kw, h: bh,
    title: `K 投影 W_k (${nKV} 头)`,
    sub: `${H}→${kvDim} [${kvDim},${H}] → [T,${nKV},${dH}]`,
    comp: 'attn', kind: 'weight',
    meta: {
      panel: '(c)',
      title: 'self_attn.k_proj (GQA 分组压缩)',
      shape: `[T, ${H}] → [T, ${nKV}, ${dH}] · weight [${kvDim}, ${H}]`,
      detail: `仅投出 ${nKV} 个 Key 头（GQA ${spec.gqaRatio}:1），KV Cache 较 32 头 MHA 直接压缩至 1/${spec.gqaRatio}`,
      src: `${srcMod}:${isMoe ? 'Qwen3MoeAttention' : 'Qwen3Attention'}.k_proj`,
    },
  }));
  g.push(drawArrow([[kcx, r1y + bh], [kcx, r2y]]));
  g.push(drawBox({
    x: kx, y: r2y, w: kw, h: bh,
    title: '逐头 k_norm (RMSNorm)',
    sub: `γ_k [${dH}] · ${nKV} 头按 128 维独立归一`,
    comp: 'norm', kind: 'weight',
    meta: {
      panel: '(c)',
      title: 'self_attn.k_norm (Qwen3 标志设计)',
      shape: `[T, ${nKV}, ${dH}] · γ_k [${dH}]`,
      detail: `与 q_norm 成对执行：在 RoPE 与写入 KV Cache 前完成逐头归一化，避免深层注意力尖锐溢出`,
      src: `${srcMod}:${isMoe ? 'Qwen3MoeAttention' : 'Qwen3Attention'}.k_norm`,
    },
  }));
  g.push(drawArrow([[kcx, r2y + bh], [kcx, r3y]]));
  g.push(drawBox({
    x: kx, y: r3y, w: kw, h: bh,
    title: 'RoPE 旋转位置编码 (K)',
    sub: `64 对二维旋转 · θ = 1,000,000 → K'`,
    comp: 'attn', kind: 'op',
    meta: {
      panel: '(c)',
      title: 'apply_rotary_pos_emb (Key)',
      shape: `K' [T, ${nKV}, ${dH}]`,
      detail: `写入 KV Cache 的是已旋转的 K'，增量 Decode 时历史位置无需重算 RoPE`,
      src: `${srcMod}:apply_rotary_pos_emb`,
    },
  }));

  // ---- Zone 2 Right Lane: Value branch (explicit bypass of QK-Norm & RoPE) ----
  g.push(drawArrow([[vcx, oy + 104], [vcx, r1y]]));
  g.push(drawBox({
    x: vx, y: r1y, w: vw, h: bh,
    title: `V 投影 W_v (${nKV} 头)`,
    sub: `${H}→${kvDim} [${kvDim},${H}] → [T,${nKV},${dH}]`,
    comp: 'attn', kind: 'weight',
    meta: {
      panel: '(c)',
      title: 'self_attn.v_proj',
      shape: `[T, ${H}] → [T, ${nKV}, ${dH}] · weight [${kvDim}, ${H}]`,
      detail: `投出 ${nKV} 个 Value 头（每头 ${dH} 维），直接旁路写入 KV Cache`,
      src: `${srcMod}:${isMoe ? 'Qwen3MoeAttention' : 'Qwen3Attention'}.v_proj`,
    },
  }));
  const vByY = r2y + 30;
  g.push(drawArrow([[vcx, r1y + bh], [vcx, vByY]], { dash: '3.5 2.5' }));
  g.push(drawBox({
    x: vx, y: vByY, w: vw, h: 58,
    title: 'V 支路原值直通（跳过 QK-Norm 与 RoPE）',
    sub: `仅 Q/K 做逐头归一与位置旋转 · V 保留语义幅值`,
    comp: 'attn', kind: 'op',
    meta: {
      panel: '(c)',
      title: 'Value 支路旁路规则',
      shape: `V [T, ${nKV}, ${dH}] (不变)`,
      detail: `QK-Norm 控制注意力打分 Q·Kᵀ 尺度，RoPE 编码相对位置；Value 承载内容向量，因此严格不做 QK-Norm 与 RoPE`,
      src: `${srcMod}:${isMoe ? 'Qwen3MoeAttention' : 'Qwen3Attention'}.forward`,
    },
  }));
  g.push(drawArrow([[vcx, vByY + 58], [vcx, r4y]], { dash: '3.5 2.5' }));

  // ---- Zone 2 Bottom: Persistent KV Cache ----
  g.push(drawArrow([[kcx, r3y + bh], [kcx, r4y]], { dash: '3.5 2.5' }));
  g.push(drawBox({
    x: kx, y: r4y, w: z2w - 28, h: 62,
    title: `本层常驻 KV Cache (BF16 · PagedAttention 分块存储)`,
    sub: `K', V [T_kv, ${nKV}, ${dH}] · ${fmt(spec.kvBytesPerTokenLayer)} B/tok/层 (${kvKiBPerLayer} KiB) · 较 MHA 压缩 ${spec.gqaRatio}×`,
    comp: 'attn', kind: 'cache',
    meta: {
      panel: '(c)',
      title: '单层推理 KV Cache',
      shape: `2 × ${nKV} × ${dH} × 2B = ${spec.kvBytesPerTokenLayer} B/tok/层 · ${N} 层共 ${spec.kvKiBPerTokenTotal} KiB/tok`,
      detail: `Prefill 写入整句 K'/V；Decode 每步追加 1 词并通读全部 S 个历史槽位（每历史词 ${fmt(spec.kvBytesPerTokenLayer)} B/层，32K 时单层读 ${isMoe ? '64' : '128'} MiB，全模型 32K 单并发约 ${acc.kv32kGiB} GiB）`,
      src: 'vLLM PagedAttention · config.json',
    },
  }));

  // ---- Bottom Merge: Featured Kernel (GQA Scaled Dot-Product Attention) ----
  const attY = oy + 468, attH = 56;
  const kvMidX = (kcx + vcx) / 2;
  g.push(drawArrow([[z1cx, r3y + bh], [z1cx, attY]], { label: `Q' [T,${nH},${dH}]`, lx: z1cx, ly: oy + 402 }));
  g.push(drawArrow([[kvMidX, r4y + 62], [kvMidX, attY]], { label: `${spec.gqaRatio}Q:1KV 分组共读 (g=⌊h/${spec.gqaRatio}⌋)`, lx: kvMidX, ly: oy + 455 }));

  g.push(drawBox({
    x: inX, y: attY, w: inW, h: attH,
    title: `GQA ${spec.gqaRatio}:1 分组缩放点积注意力：Softmax(Q' · K'ᵀ / √${dH} + CausalMask) · V`,
    sub: `每 ${spec.gqaRatio} 个 Q 头共读 1 组 K'/V 头 · 上三角置 −∞ → attn_o [T, ${nH}, ${dH}] → 拼接 [T, ${qDim}]`,
    comp: 'attn', kind: 'kernel',
    meta: {
      panel: '(c)',
      title: 'Grouped-Query Scaled Dot-Product Attention 核心',
      shape: `[T, ${nH}, ${dH}] → Concat [T, ${qDim}]`,
      detail: `缩放因子 1/√128，因果掩码屏蔽 j > i 未来位置，逐行 Softmax 后按权重聚合对应组 V 头并拼接 32 头（FlashAttention / 昇腾 FIA / PagedAttention 融合执行，不在 HBM 中复制展开 KV）`,
      src: `${srcMod}:sdpa_attention_forward`,
    },
  }));

  // Bottom Left (w=644): o_proj + attn_out + accounting ribbon; Bottom Right (w=278): Mechanism summary card
  const woY = oy + 544, woH = 50, outCenter = ox + 22 + 322;
  g.push(drawArrow([[outCenter, attY + attH], [outCenter, woY]]));
  g.push(drawBox({
    x: ox + 22, y: woY, w: 644, h: woH,
    title: `输出投影 o_proj (${nH} 头合回 ${H} 维)`,
    sub: `${qDim} → ${H} · W_o [${H}, ${qDim}] (attention_bias = false)`,
    comp: 'attn', kind: 'weight',
    meta: {
      panel: '(c)',
      title: 'self_attn.o_proj',
      shape: `[T, ${qDim}] → [T, ${H}] · weight [${H}, ${qDim}]`,
      detail: `跨头线性融合 32 个注意力头并映射回隐藏宽度 ${H}`,
      src: `${srcMod}:${isMoe ? 'Qwen3MoeAttention' : 'Qwen3Attention'}.o_proj`,
    },
  }));

  const outY = oy + 614;
  g.push(drawArrow([[outCenter, woY + woH], [outCenter, outY]]));
  g.push(drawBox({
    x: ox + 22, y: outY, w: 644, h: 42,
    title: '注意力子层输出 attn_out',
    sub: `[T, ${H}] → 单路残差相加 ① (res₁ = x + attn_out)`,
    comp: 'attn', kind: 'io',
    meta: {
      panel: '(c)',
      title: 'GQA 注意力输出',
      shape: `[T, ${H}]`,
      detail: `直接加回单路残差主干形成 res₁，随后进入前馈半层 RMSNorm 2`,
      src: `${srcMod}:${layerCls}.forward`,
    },
  }));

  const ribY = oy + 672;
  g.push(`<rect x="${ox + 22}" y="${ribY}" width="644" height="52" rx="7" fill="${T.headerBg}" stroke="${T.line}" stroke-width="1"/>`);
  g.push(`<text x="${ox + 36}" y="${ribY + 21}" font-size="10.4" font-weight="700" fill="${T.ink}">单层注意力参数与带宽账本</text>`);
  g.push(`<text x="${ox + 36}" y="${ribY + 40}" font-size="9.7" font-weight="500" fill="${T.ink2}">q/k/v/o 权重合计 <tspan class="mono" font-weight="700" fill="${ARCH.attn.ink}">${(attnPerLayer / 1e6).toFixed(1)}M</tspan>（占单层 ${acc.attnShareLayerPct}%）· Decode 每历史词 KV <tspan class="mono" font-weight="700" fill="${ARCH.cache.ink}">${fmt(spec.kvBytesPerTokenLayer)} B/层 × S</tspan> · 原生 32K / 上限 40,960</text>`);

  const ncx = ox + 680, ncw = 278, nch = 180;
  g.push(`<rect x="${ncx}" y="${woY}" width="${ncw}" height="${nch}" rx="8" fill="${T.headerBg}" stroke="${T.line}" stroke-width="1.1"/>`);
  g.push(`<text x="${ncx + 14}" y="${woY + 24}" font-size="11.2" font-weight="750" fill="${T.ink}">Qwen3 注意力关键机制</text>`);
  g.push(`<line x1="${ncx + 14}" y1="${woY + 34}" x2="${ncx + ncw - 14}" y2="${woY + 34}" stroke="${T.line}" stroke-width="1"/>`);
  g.push(`<text x="${ncx + 14}" y="${woY + 56}" font-size="10.3" font-weight="650" fill="${T.ink}">· 逐头 QK-Norm (去 QKV Bias)</text>`);
  g.push(`<text x="${ncx + 22}" y="${woY + 73}" font-size="9.8" font-weight="500" fill="${T.ink2}">替代 Qwen2.5 偏置，防深层注意力熵塌缩</text>`);
  g.push(`<text x="${ncx + 14}" y="${woY + 98}" font-size="10.3" font-weight="650" fill="${T.ink}">· RoPE 长程基频 θ = 1,000,000</text>`);
  g.push(`<text x="${ncx + 22}" y="${woY + 115}" font-size="9.8" font-weight="500" fill="${T.ink2}">64 对二维旋转编码相对距离，V 不旋转</text>`);
  g.push(`<text x="${ncx + 14}" y="${woY + 140}" font-size="10.3" font-weight="650" fill="${T.ink}">· GQA ${spec.gqaRatio}:1 显存收益</text>`);
  g.push(`<text x="${ncx + 22}" y="${woY + 157}" font-size="9.8" font-weight="500" fill="${T.ink2}">KV 压至 ${nKV} 头，全模型仅 ${spec.kvKiBPerTokenTotal} KiB/tok</text>`);

  return { svg: g.join(''), w, h };
}

// ============================================================================
// PANEL (d) Variant 1: Qwen3-8B Dense SwiGLU FFN (ox=520, oy=776, w=980, h=600)
// ============================================================================
function buildPanelDDense(ox, oy, spec, acc, T, ARCH, ctx) {
  const { drawPanelFrame, drawSubPlate, drawBox, drawArrow, plateTone, hi } = ctx;
  const { H, N, I, ffnPerLayerTotal, attnPerLayer, perLayerTotal, embedParams, totalParams } = acc;
  const w = 980, h = 600;
  const denseTone = plateTone('dense');
  const g = [
    drawPanelFrame(
      'panel-d', 'd', ox, oy, w, h,
      `稠密 SwiGLU 前馈网络 (${N} 层全同构 · 无路由专家)`,
      `d = ${hi(fmt(H))} → I = ${hi(fmt(I))} (3× 扩张) → ${hi(fmt(H))} · 单层 ${hi((ffnPerLayerTotal / 1e8).toFixed(2) + ' 亿')}参数全激活 · 无激活限幅`
    ),
  ];

  // Left Sub-Plate (d-1): SwiGLU Dataflow
  const dx = ox + 18, dw = 562, dcx = dx + dw / 2;
  const py = oy + 66, ph = 516;
  g.push(drawSubPlate(dx, py, dw, ph, `(d-1) SwiGLU 门控前馈数据流 · 全部 ${N} 层 (L00–L${N - 1})`, denseTone));

  g.push(drawBox({
    x: dx + 16, y: py + 28, w: dw - 32, h: 38,
    title: 'RMSNorm 2 输出 x_ffn',
    sub: `[T, ${H}]`,
    comp: 'norm', kind: 'io',
    meta: {
      panel: '(d-1)',
      title: '稠密 MLP 输入 x_ffn',
      shape: `[T, ${H}]`,
      detail: `全部 ${N} 层均使用所有 token 共享权重的稠密 SwiGLU MLP，无路由开销`,
      src: 'modeling_qwen3.py:Qwen3MLP.forward',
    },
  }));

  const bw = 248, gx1 = dx + 16, gx2 = dx + dw - 16 - bw;
  const gc1 = gx1 + bw / 2, gc2 = gx2 + bw / 2;
  const r1 = py + 92;
  g.push(drawArrow([[dcx - 60, py + 66], [dcx - 60, py + 79], [gc1, py + 79], [gc1, r1]]));
  g.push(drawArrow([[dcx + 60, py + 66], [dcx + 60, py + 79], [gc2, py + 79], [gc2, r1]]));

  g.push(drawBox({
    x: gx1, y: r1, w: bw, h: 50,
    title: '门控升维 gate_proj',
    sub: `${H}→${I} · W_gate [${I}, ${H}]`,
    comp: 'dense', kind: 'weight',
    meta: {
      panel: '(d-1)',
      title: 'mlp.gate_proj',
      shape: `[T, ${H}] → [T, ${I}] · weight [${I}, ${H}]`,
      detail: `门控支路线性升维 3× 至 ${fmt(I)} 维（无 bias）`,
      src: 'modeling_qwen3.py:Qwen3MLP.gate_proj',
    },
  }));
  g.push(drawBox({
    x: gx2, y: r1, w: bw, h: 50,
    title: '内容升维 up_proj',
    sub: `${H}→${I} · W_up [${I}, ${H}]`,
    comp: 'dense', kind: 'weight',
    meta: {
      panel: '(d-1)',
      title: 'mlp.up_proj',
      shape: `[T, ${H}] → [T, ${I}] · weight [${I}, ${H}]`,
      detail: `内容支路线性升维 3× 至 ${fmt(I)} 维（生产推理常与 gate_proj 融合为 gate_up_proj）`,
      src: 'modeling_qwen3.py:Qwen3MLP.up_proj',
    },
  }));

  const r2 = py + 164;
  g.push(drawArrow([[gc1, r1 + 50], [gc1, r2]]));
  g.push(drawBox({
    x: gx1, y: r2, w: bw, h: 42,
    title: 'SiLU 非线性激活',
    sub: `SiLU(z) = z · σ(z) → [T, ${I}]`,
    comp: 'dense', kind: 'op',
    meta: {
      panel: '(d-1)',
      title: 'SiLU 门控激活 (hidden_act="silu")',
      shape: `[T, ${I}]`,
      detail: `标准平滑门控激活，不设 GLM 的 ±10 限幅截断`,
      src: 'config.json:hidden_act',
    },
  }));

  const r3 = py + 230;
  g.push(drawArrow([[gc1, r2 + 42], [gc1, r3]]));
  g.push(drawArrow([[gc2, r1 + 50], [gc2, r3]], { label: `up [T,${I}]`, lx: gc2, ly: r2 + 21 }));
  g.push(drawBox({
    x: dx + 16, y: r3, w: dw - 32, h: 52,
    title: 'SwiGLU 逐元素门控乘积：h = SiLU(gate) ⊙ up',
    sub: `[T, ${fmt(I)}] · 3× 扩张比 · 无截断（对比 GLM 限幅 gate≤10, up±10）`,
    comp: 'dense', kind: 'kernel',
    meta: {
      panel: '(d-1)',
      title: 'SwiGLU 门控融合核心',
      shape: `[T, ${I}]`,
      detail: `逐元素相乘得到门控特征 h，vLLM 中通常以 fused_silu_and_mul 单核完成`,
      src: 'modeling_qwen3.py:Qwen3MLP.forward',
    },
  }));

  const r4 = py + 308;
  g.push(drawArrow([[dcx, r3 + 52], [dcx, r4]]));
  g.push(drawBox({
    x: dx + 16, y: r4, w: dw - 32, h: 50,
    title: '降维投影 down_proj',
    sub: `${fmt(I)} → ${fmt(H)} · W_down [${H}, ${I}]`,
    comp: 'dense', kind: 'weight',
    meta: {
      panel: '(d-1)',
      title: 'mlp.down_proj',
      shape: `[T, ${I}] → [T, ${H}] · weight [${H}, ${I}]`,
      detail: `从 ${fmt(I)} 维线性压回隐藏宽度 ${fmt(H)}，输出前馈残差增量`,
      src: 'modeling_qwen3.py:Qwen3MLP.down_proj',
    },
  }));

  const r5 = py + 384;
  g.push(drawArrow([[dcx, r4 + 50], [dcx, r5]]));
  g.push(drawBox({
    x: dx + 16, y: r5, w: dw - 32, h: 40,
    title: '稠密前馈输出 ffn_out',
    sub: `[T, ${H}] → 单路残差相加 ② (x_out = res₁ + ffn_out)`,
    comp: 'dense', kind: 'io',
    meta: {
      panel: '(d-1)',
      title: '稠密前馈子层输出',
      shape: `[T, ${H}]`,
      detail: `直接加回 res₁ 完成本层计算，传递至下一同构层`,
      src: 'modeling_qwen3.py:Qwen3DecoderLayer.forward',
    },
  }));

  const rf = py + 444;
  g.push(`<rect x="${dx + 16}" y="${rf}" width="${dw - 32}" height="56" rx="7" fill="${T.surface}" stroke="${T.line}" stroke-width="1"/>`);
  g.push(`<text x="${dx + 28}" y="${rf + 22}" font-size="10.2" font-weight="700" fill="${T.ink}" class="mono">FFN(x) = (SiLU(x · W_gateᵀ) ⊙ (x · W_upᵀ)) · W_downᵀ</text>`);
  g.push(`<text x="${dx + 28}" y="${rf + 42}" font-size="9.9" font-weight="500" fill="${T.ink2}">单层前馈权重 = 3 × ${fmt(H)} × ${fmt(I)} = <tspan class="mono" font-weight="700" fill="${ARCH.dense.ink}">${(ffnPerLayerTotal / 1e6).toFixed(1)}M</tspan>（占单层 ${acc.ffnShareLayerPct}%）</text>`);

  // Right Sub-Plate (d-2): Ledger & Dense vs MoE Engineering Notes
  const rx = ox + 594, rw = 368;
  g.push(drawSubPlate(rx, py, rw, ph, '(d-2) 参数账本与 Dense 推理特性', null));

  const c1y = py + 28;
  g.push(`<rect x="${rx + 12}" y="${c1y}" width="${rw - 24}" height="154" rx="8" fill="${T.surface}" stroke="${T.line}" stroke-width="1.1"/>`);
  g.push(`<text x="${rx + 26}" y="${c1y + 24}" font-size="11.1" font-weight="750" fill="${T.ink}">Qwen3-8B 全模型参数账本</text>`);
  g.push(`<line x1="${rx + 26}" y1="${c1y + 34}" x2="${rx + rw - 26}" y2="${c1y + 34}" stroke="${T.line}" stroke-width="1"/>`);
  g.push(`<text x="${rx + 26}" y="${c1y + 56}" font-size="10.1" font-weight="650" fill="${T.ink}">· 词表头尾 (embed + lm_head)</text>`);
  g.push(`<text x="${rx + rw - 26}" y="${c1y + 56}" font-size="10.1" font-weight="700" fill="${ARCH.embed.ink}" text-anchor="end" class="mono">${((2 * embedParams) / 1e9).toFixed(2)}B (15.2%)</text>`);
  g.push(`<text x="${rx + 26}" y="${c1y + 80}" font-size="10.1" font-weight="650" fill="${T.ink}">· 注意力层 (q/k/v/o × ${N})</text>`);
  g.push(`<text x="${rx + rw - 26}" y="${c1y + 80}" font-size="10.1" font-weight="700" fill="${ARCH.attn.ink}" text-anchor="end" class="mono">${((N * attnPerLayer) / 1e9).toFixed(2)}B (18.4%)</text>`);
  g.push(`<text x="${rx + 26}" y="${c1y + 104}" font-size="10.1" font-weight="650" fill="${T.ink}">· 稠密前馈 (SwiGLU × ${N})</text>`);
  g.push(`<text x="${rx + rw - 26}" y="${c1y + 104}" font-size="10.1" font-weight="700" fill="${ARCH.dense.ink}" text-anchor="end" class="mono">${((N * ffnPerLayerTotal) / 1e9).toFixed(2)}B (66.4%)</text>`);
  g.push(`<line x1="${rx + 26}" y1="${c1y + 118}" x2="${rx + rw - 26}" y2="${c1y + 118}" stroke="${T.line}" stroke-width="1" stroke-dasharray="3 2.5"/>`);
  g.push(`<text x="${rx + 26}" y="${c1y + 138}" font-size="10.2" font-weight="750" fill="${T.ink}">合计：${(totalParams / 1e9).toFixed(2)}B · 单层 ${(perLayerTotal / 1e6).toFixed(1)}M · 100% 激活</text>`);

  const c2y = py + 196;
  g.push(`<rect x="${rx + 12}" y="${c2y}" width="${rw - 24}" height="148" rx="8" fill="${T.surface}" stroke="${T.line}" stroke-width="1.1"/>`);
  g.push(`<text x="${rx + 26}" y="${c2y + 24}" font-size="11.1" font-weight="750" fill="${T.ink}">Decode 显存带宽与 Roofline 特性</text>`);
  g.push(`<line x1="${rx + 26}" y1="${c2y + 34}" x2="${rx + rw - 26}" y2="${c2y + 34}" stroke="${T.line}" stroke-width="1"/>`);
  g.push(`<text x="${rx + 26}" y="${c2y + 56}" font-size="10.0" font-weight="650" fill="${T.ink}">· BF16 权重 ≈ 15.3 GiB（不含查表 embed ≈ 14.10 GiB）</text>`);
  g.push(`<text x="${rx + 34}" y="${c2y + 73}" font-size="9.7" font-weight="500" fill="${T.ink2}">Batch=1 每生成一个 token 需扫描全部线性层权重</text>`);
  g.push(`<text x="${rx + 26}" y="${c2y + 98}" font-size="10.0" font-weight="650" fill="${T.ink}">· FFN 主导 78% 单层矩阵搬运</text>`);
  g.push(`<text x="${rx + 34}" y="${c2y + 115}" font-size="9.7" font-weight="500" fill="${T.ink2}">增大并发 Batch 或采用 W8A8/INT4 可显著提效</text>`);
  g.push(`<text x="${rx + 26}" y="${c2y + 136}" font-size="9.5" font-weight="500" fill="${T.muted}" class="mono">modeling_qwen3.py · vllm/model_executor/models/qwen3.py</text>`);

  const c3y = py + 358;
  g.push(`<rect x="${rx + 12}" y="${c3y}" width="${rw - 24}" height="142" rx="8" fill="${ARCH.expert.wash}" stroke="${ARCH.expert.mid}" stroke-width="1.1"/>`);
  g.push(`<text x="${rx + 26}" y="${c3y + 24}" font-size="11.1" font-weight="750" fill="${ARCH.expert.ink}">与稀疏 MoE 对照 (Qwen3-30B-A3B)</text>`);
  g.push(`<line x1="${rx + 26}" y1="${c3y + 34}" x2="${rx + rw - 26}" y2="${c3y + 34}" stroke="${ARCH.expert.mid}" stroke-width="0.9"/>`);
  g.push(`<text x="${rx + 26}" y="${c3y + 58}" font-size="10.0" font-weight="500" fill="${T.ink2}">Qwen3-8B 保留最标准的单路稠密基座形态，适合</text>`);
  g.push(`<text x="${rx + 26}" y="${c3y + 76}" font-size="10.0" font-weight="500" fill="${T.ink2}">建立 Pre-Norm / GQA / QK-Norm / SwiGLU 直觉。</text>`);
  g.push(`<text x="${rx + 26}" y="${c3y + 102}" font-size="10.0" font-weight="650" fill="${T.ink}">点击顶部「Qwen3-30B-A3B (MoE)」按钮：</text>`);
  g.push(`<text x="${rx + 26}" y="${c3y + 120}" font-size="9.8" font-weight="500" fill="${T.ink2}">查看 128 选 8 重归一如何将 30.5B 压至 3.35B 激活</text>`);

  return { svg: g.join(''), w, h };
}

// ============================================================================
// PANEL (d) Variant 2: Qwen3-30B-A3B 128-choose-8 Sparse MoE (ox=520, oy=776, w=980, h=600)
// ============================================================================
function buildPanelDMoe(ox, oy, spec, acc, T, ARCH, ctx) {
  const { drawPanelFrame, drawSubPlate, drawBox, drawArrow, plateTone, hi } = ctx;
  const { H, N, I, E, K, routedSharePct, ffnPerLayerTotal, ffnPerLayerActive, oneExpertParams, totalParams, activeParams } = acc;
  const w = 980, h = 600;
  const moeTone = plateTone('expert');

  const g = [
    drawPanelFrame(
      'panel-d', 'd', ox, oy, w, h,
      `细粒度稀疏 MoE 前馈网络 (${N} 层全同构 · ${E} 选 ${K} 重归一)`,
      `FP32 Softmax 路由 · Top-${hi(K)} 重归一 (${hi('Σw = 1.0')}) · 专家宽 I_moe = ${hi(I)} · ${hi('0 共享专家')} · 路由专家占总参 ${hi(routedSharePct + '%')}`
    ),
  ];

  // Left-Center Sub-Plate (d-1): 128-choose-8 Sparse MoE Dataflow (mirrors GLM Panel g-2!)
  const mx = ox + 18, mw = 636;
  const py = oy + 66, ph = 516;
  g.push(drawSubPlate(mx, py, mw, ph, `(d-1) ${E} 选 ${K} 稀疏路由与激活专家数据流 · 全部 ${N} 层 (L00–L${N - 1})`, moeTone));

  g.push(drawBox({
    x: mx + 14, y: py + 26, w: mw - 28, h: 36,
    title: 'RMSNorm 2 输出 x_ffn',
    sub: `[T, ${H}]`,
    comp: 'norm', kind: 'io',
    meta: {
      panel: '(d-1)',
      title: 'MoE 子层输入 x_ffn',
      shape: `[T, ${H}]`,
      detail: `同时进入 FP32 路由器打分与选中的 ${K} 个路由专家（num_shared_experts = 0，无常驻共享分支）`,
      src: 'modeling_qwen3_moe.py:Qwen3MoeSparseMoeBlock.forward',
    },
  }));

  const rx0 = mx + 14, rw0 = 192, rc0 = rx0 + rw0 / 2;
  const rx1 = mx + 292, rw1 = 330, rc1 = rx1 + rw1 / 2;

  const mr1 = py + 86;
  const mr2 = py + 158;
  const mr3 = py + 234;
  const mr4 = py + 306;
  const mr5 = py + 382;
  const mrOut = py + 448;

  // Lane 1: Router (FP32 Softmax + Top-8 Renormalization)
  g.push(drawArrow([[rc0, py + 62], [rc0, mr1]]));
  g.push(drawBox({
    x: rx0, y: mr1, w: rw0, h: 50,
    title: '路由投影 W_router (模型精度)',
    sub: `[${E}, ${H}] → logits [T, ${E}]`,
    comp: 'router', kind: 'weight',
    meta: {
      panel: '(d-1)',
      title: 'mlp.gate (Qwen3MoeRouter · ReplicatedLinear)',
      shape: `[T, ${H}] → router_logits [T, ${E}] (模型精度投影 → FP32 Softmax)`,
      detail: `ReplicatedLinear 线性投影输出 ${E} 个专家打分（无偏置，后续转 FP32 做 Softmax 选路；训练期带 router_aux_loss_coef = 0.001；本页 3D 演示使用 Float32 模拟）`,
      src: 'modeling_qwen3_moe.py:Qwen3MoeSparseMoeBlock.gate',
    },
  }));
  g.push(drawArrow([[rc0, mr1 + 50], [rc0, mr2]]));
  g.push(drawBox({
    x: rx0, y: mr2, w: rw0, h: 54,
    title: `Softmax Top-${K} 重归一`,
    sub: `norm_topk_prob=true · Σw=1.0`,
    comp: 'router', kind: 'kernel',
    meta: {
      panel: '(d-1)',
      title: 'FP32 Softmax 选路与概率重归一',
      shape: `topk_idx [T, ${K}] · topk_w [T, ${K}] (Σw = 1.0)`,
      detail: `先对 ${E} 维 logits 做 FP32 Softmax，取 Top-${K} 后除以该 ${K} 项之和使权重和严格等于 1.0（对比 GLM Sigmoid + e_bias × 2.5）`,
      src: 'modeling_qwen3_moe.py · config.json:norm_topk_prob',
    },
  }));

  // Lane 2: 128 Routed Experts (8 active per token, stacked cards)
  g.push(drawArrow([[rc1, py + 62], [rc1, mr2 - 4.8]], { label: 'x_ffn 分发', lx: rc1, ly: py + 114 }));
  g.push(drawArrow([[rx0 + rw0, mr2 + 26], [rx1, mr2 + 26]], { dash: '3.5 2.5', label: `topk_idx[${K}]`, lx: (rx0 + rw0 + rx1) / 2, ly: mr2 + 13 }));

  g.push(drawBox({
    x: rx1, y: mr2, w: rw1, h: 52,
    title: `${K} 个选中专家 gate | up`,
    sub: `W_gu [${E}, ${2 * I}, ${H}] · I_moe = ${I}`,
    comp: 'expert', kind: 'weight', stack: true,
    meta: {
      panel: '(d-1)',
      title: `mlp.experts gate_proj / up_proj (${E} 专家池)`,
      shape: `[T, ${K}, ${2 * I}] · pool [${E}, ${2 * I}, ${H}]`,
      detail: `全池 ${E} 个专家，每 token 仅命中并计算 ${K} 个专家的 gate [${I}] 与 up [${I}]（单专家参数 ${(oneExpertParams / 1e6).toFixed(2)}M）`,
      src: 'modeling_qwen3_moe.py:Qwen3MoeMLP',
    },
  }));
  g.push(drawArrow([[rc1, mr2 + 52], [rc1, mr3]]));
  g.push(drawBox({
    x: rx1, y: mr3, w: rw1, h: 48,
    title: 'SwiGLU 门控激活 (各选中专家)',
    sub: `SiLU(gate) ⊙ up → [T, ${K}, ${I}]`,
    comp: 'expert', kind: 'op',
    meta: {
      panel: '(d-1)',
      title: '路由专家 SwiGLU 激活',
      shape: `[T, ${K}, ${I}]`,
      detail: `每个选中专家独立计算 SiLU(gate) ⊙ up（无激活截断）`,
      src: 'modeling_qwen3_moe.py:Qwen3MoeMLP.forward',
    },
  }));
  g.push(drawArrow([[rc1, mr3 + 48], [rc1, mr4 - 4.8]]));
  g.push(drawArrow([[rc0, mr2 + 54], [rc0, mr4 + 26], [rx1, mr4 + 26]], { dash: '3.5 2.5', label: `topk_w [T,${K}] (Σw=1)`, lx: rc0, ly: mr3 + 24 }));
  g.push(drawBox({
    x: rx1, y: mr4, w: rw1, h: 52,
    title: '各专家 down_proj × 路由权重',
    sub: `W_dn [${E}, ${H}, ${I}] · 按 w_k 加权`,
    comp: 'expert', kind: 'weight', stack: true,
    meta: {
      panel: '(d-1)',
      title: 'mlp.experts down_proj 与加权缩放',
      shape: `[T, ${K}, ${H}] · pool [${E}, ${H}, ${I}]`,
      detail: `每个选中专家从 ${I} 维压回 ${H} 维，并乘对应重归一路由权重 topk_w`,
      src: 'modeling_qwen3_moe.py:Qwen3MoeMLP.down_proj',
    },
  }));

  g.push(drawArrow([[rc1, mr4 + 52], [rc1, mr5]]));
  g.push(drawBox({
    x: rx1, y: mr5, w: rw1, h: 42,
    title: `${K} 份专家输出归约相加 (0 共享专家)`,
    sub: `Σ_{k=1..${K}} w_k · E_k(x) → [T, ${H}]`,
    comp: 'expert', kind: 'op',
    meta: {
      panel: '(d-1)',
      title: '路由专家输出汇总',
      shape: `ffn_out [T, ${H}]`,
      detail: `将命中的 ${K} 个专家加权输出相加即得完整前馈输出（无 shared_experts 旁路相加）`,
      src: 'modeling_qwen3_moe.py:Qwen3MoeSparseMoeBlock.forward',
    },
  }));

  g.push(drawArrow([[rc1, mr5 + 42], [rc1, mrOut]]));
  g.push(drawBox({
    x: mx + 14, y: mrOut, w: mw - 28, h: 42,
    title: 'MoE 前馈输出 ffn_out',
    sub: `[T, ${H}] → 单路残差相加 ② (x_out = res₁ + ffn_out)`,
    comp: 'expert', kind: 'io',
    meta: {
      panel: '(d-1)',
      title: 'MoE 前馈子层输出',
      shape: `[T, ${H}]`,
      detail: `加回单路残差主干 res₁，完成本层计算并送入下一全 MoE 同构层`,
      src: 'modeling_qwen3_moe.py:Qwen3MoeDecoderLayer.forward',
    },
  }));

  // Right Sub-Plate (d-2): Qwen3 MoE vs GLM-5.3-Flash MoE Spec Ledger
  const rx = ox + 668, rw = 294;
  g.push(drawSubPlate(rx, py, rw, ph, '(d-2) Qwen3 MoE 与 GLM 对照', null));

  const c1y = py + 28;
  g.push(`<rect x="${rx + 12}" y="${c1y}" width="${rw - 24}" height="148" rx="8" fill="${T.surface}" stroke="${T.line}" stroke-width="1.1"/>`);
  g.push(`<text x="${rx + 24}" y="${c1y + 24}" font-size="11.0" font-weight="750" fill="${T.ink}">路由与权重归一机制</text>`);
  g.push(`<line x1="${rx + 24}" y1="${c1y + 34}" x2="${rx + rw - 24}" y2="${c1y + 34}" stroke="${T.line}" stroke-width="1"/>`);
  g.push(`<text x="${rx + 24}" y="${c1y + 56}" font-size="9.9" font-weight="650" fill="${ARCH.router.ink}">· Qwen3-30B-A3B</text>`);
  g.push(`<text x="${rx + 32}" y="${c1y + 73}" font-size="9.6" font-weight="500" fill="${T.ink2}">FP32 Softmax → Top-${K} 重归一 (Σw=1)</text>`);
  g.push(`<text x="${rx + 32}" y="${c1y + 89}" font-size="9.4" font-weight="500" fill="${T.muted}" class="mono">aux_loss = 0.001 · norm_topk_prob=true</text>`);
  g.push(`<text x="${rx + 24}" y="${c1y + 114}" font-size="9.9" font-weight="650" fill="${T.ink}">· 对比 GLM-5.3-Flash</text>`);
  g.push(`<text x="${rx + 32}" y="${c1y + 131}" font-size="9.6" font-weight="500" fill="${T.ink2}">Sigmoid + e_bias 选路 · 归一后 ×2.5</text>`);

  const c2y = py + 190;
  g.push(`<rect x="${rx + 12}" y="${c2y}" width="${rw - 24}" height="148" rx="8" fill="${T.surface}" stroke="${T.line}" stroke-width="1.1"/>`);
  g.push(`<text x="${rx + 24}" y="${c2y + 24}" font-size="11.0" font-weight="750" fill="${T.ink}">纯路由全稀疏覆盖 (0 共享)</text>`);
  g.push(`<line x1="${rx + 24}" y1="${c2y + 34}" x2="${rx + rw - 24}" y2="${c2y + 34}" stroke="${T.line}" stroke-width="1"/>`);
  g.push(`<text x="${rx + 24}" y="${c2y + 56}" font-size="9.9" font-weight="650" fill="${T.ink}">· 无常驻共享专家</text>`);
  g.push(`<text x="${rx + 32}" y="${c2y + 73}" font-size="9.6" font-weight="500" fill="${T.ink2}">num_shared_experts = 0（对比 GLM +1）</text>`);
  g.push(`<text x="${rx + 24}" y="${c2y + 98}" font-size="9.9" font-weight="650" fill="${T.ink}">· 全部 ${N} 层均为稀疏 MoE</text>`);
  g.push(`<text x="${rx + 32}" y="${c2y + 115}" font-size="9.6" font-weight="500" fill="${T.ink2}">decoder_sparse_step=1 · mlp_only=[]</text>`);
  g.push(`<text x="${rx + 32}" y="${c2y + 132}" font-size="9.5" font-weight="500" fill="${T.muted}">对比 GLM 前 3 层稠密 + 后 42 层 MoE</text>`);

  const c3y = py + 352;
  g.push(`<rect x="${rx + 12}" y="${c3y}" width="${rw - 24}" height="148" rx="8" fill="${ARCH.expert.wash}" stroke="${ARCH.expert.mid}" stroke-width="1.1"/>`);
  g.push(`<text x="${rx + 24}" y="${c3y + 24}" font-size="11.0" font-weight="750" fill="${ARCH.expert.ink}">稀疏参数活化账本</text>`);
  g.push(`<line x1="${rx + 24}" y1="${c3y + 34}" x2="${rx + rw - 24}" y2="${c3y + 34}" stroke="${ARCH.expert.mid}" stroke-width="0.9"/>`);
  g.push(`<text x="${rx + 24}" y="${c3y + 58}" font-size="9.9" font-weight="650" fill="${T.ink}">· 单层 MoE 权重池：${(ffnPerLayerTotal / 1e6).toFixed(1)}M</text>`);
  g.push(`<text x="${rx + 32}" y="${c3y + 76}" font-size="9.6" font-weight="500" fill="${T.ink2}">每词仅激活 ${K}/${E} (6.25%) ≈ <tspan class="mono" font-weight="700" fill="${ARCH.expert.ink}">${(ffnPerLayerActive / 1e6).toFixed(1)}M</tspan></text>`);
  g.push(`<text x="${rx + 24}" y="${c3y + 104}" font-size="9.9" font-weight="650" fill="${T.ink}">· 全模型：${(totalParams / 1e9).toFixed(1)}B → 仅激活 ${(activeParams / 1e9).toFixed(2)}B</text>`);
  g.push(`<text x="${rx + 32}" y="${c3y + 122}" font-size="9.6" font-weight="500" fill="${T.ink2}">以 3B 级算力获得 30B 级知识容量</text>`);

  return { svg: g.join(''), w, h };
}

function buildMetrics(spec, acc) {
  const { V, H, N, nKV, I, isMoe, E, K, totalParams, activeParams, nonEmbedTotal, nonEmbedActive, routedSharePct, kvKiBPerLayer, nativeCtx, maxPosEmbeddings } = acc;
  const ctxRangeText = `原生 ${Math.round(nativeCtx / 1024)}K / 上限 ${Math.round(maxPosEmbeddings / 1024)}K`;
  if (isMoe) {
    return [
      {
        k: `总参数量 (L00–L${N - 1} + 词表头尾)`,
        v: `${(totalParams / 1e9).toFixed(1)}B (${Math.round(totalParams / 1e8)} 亿)`,
        s: `路由专家占 ${routedSharePct}% · 模型卡标称 30.5B`,
      },
      {
        k: '每 token 激活参数',
        v: `${(activeParams / 1e9).toFixed(2)}B (不含词表头尾 ${(nonEmbedActive / 1e9).toFixed(2)}B)`,
        s: `每层 ${E} 选 ${K} + 0 共享 · 模型卡标称 3.3B`,
      },
      {
        k: '同构层数与残差结构',
        v: `${N} 层全 MoE · 1 路标准残差`,
        s: `decoder_sparse_step = 1 · 无 mHC / 无 MTP`,
      },
      {
        k: '隐藏宽度与注意力分组',
        v: `d = ${fmt(H)} · GQA 8:1 (32Q:${nKV}KV)`,
        s: `头维 128 · 逐头 QK-Norm · RoPE θ = 1M`,
      },
      {
        k: '稀疏路由与专家宽度',
        v: `FP32 Softmax Top-${K} 重归一`,
        s: `Σw = 1.0 · I_moe = ${I} · 0 共享专家`,
      },
      {
        k: '词表规模与 KV Cache (BF16)',
        v: `V = ${fmt(V)} · ${spec.kvKiBPerTokenTotal} KiB/tok`,
        s: `${kvKiBPerLayer} KiB/tok/层 · ${ctxRangeText} · 权重不绑定`,
      },
    ];
  }
  return [
    {
      k: `总参数量 (L00–L${N - 1} + 词表头尾)`,
      v: `${(totalParams / 1e9).toFixed(2)}B (${Math.round(totalParams / 1e8)} 亿)`,
      s: `不含词表头尾 ${(nonEmbedTotal / 1e9).toFixed(2)}B · 模型卡标称 8.2B`,
    },
    {
      k: '每 token 激活参数',
      v: `${(activeParams / 1e9).toFixed(2)}B (100% 全激活)`,
      s: `单层 ${(acc.perLayerTotal / 1e6).toFixed(1)}M（注意力 ${(acc.attnPerLayer / 1e6).toFixed(1)}M + 前馈 ${(acc.ffnPerLayerTotal / 1e6).toFixed(1)}M）`,
    },
    {
      k: '同构层数与残差结构',
      v: `${N} 层全同构 · 1 路标准残差`,
      s: `Pre-RMSNorm (ε = ${acc.eps}) · 无 mHC / 无 MTP`,
    },
    {
      k: '隐藏宽度与注意力分组',
      v: `d = ${fmt(H)} · GQA 4:1 (32Q:${nKV}KV)`,
      s: `头维 128 · 逐头 QK-Norm · RoPE θ = 1M`,
    },
    {
      k: '前馈架构与中间维度',
      v: `稠密 SwiGLU · I = ${fmt(I)}`,
      s: `3× 扩张比 · 无路由 / 无激活限幅`,
    },
    {
      k: '词表规模与 KV Cache (BF16)',
      v: `V = ${fmt(V)} · ${spec.kvKiBPerTokenTotal} KiB/tok`,
      s: `${kvKiBPerLayer} KiB/tok/层 · ${ctxRangeText} · 权重不绑定`,
    },
  ];
}

function stepForMeta(m) {
  if (!m) return 0;
  const t = `${m.title || ''} ${m.src || ''} ${m.panel || ''}`;
  if (/输入分词|Tokenizer/.test(t)) return 1;
  if (/embed_tokens|单路标准残差主干初始化|单路残差流入口/.test(t)) return 2;
  if (/input_layernorm|RMSNorm 1|x_attn|GQA 注意力子层输入/.test(t)) return 3;
  if (/q_proj|k_proj|v_proj|Q 投影|K 投影|V 投影|V 支路|Value 支路旁路规则|分组注意力子层/.test(t)) return 4;
  if (/q_norm|k_norm/.test(t)) return 5;
  if (/apply_rotary_pos_emb|RoPE/.test(t)) return 6;
  if (/KV Cache|kv_cache/.test(t)) return 7;
  if (/因果掩码|打分|QKᵀ/.test(t)) return 8;
  if (/Scaled Dot-Product|分组缩放点积注意力/.test(t)) return 9;
  if (/o_proj|GQA 注意力输出|注意力子层输出|注意力段残差相加|残差相加 ①/.test(t)) return 10;
  if (/post_attention_layernorm|RMSNorm 2|x_ffn|MLP 输入|MoE 子层输入/.test(t)) return 11;
  if (/gate_proj|up_proj|down_proj|SiLU|SwiGLU|W_router|Qwen3MoeRouter|Softmax 选路|Softmax Top-|选中专家|专家输出归约|路由专家|稠密前馈|MoE 前馈|稀疏混合专家|ffn_out/.test(t)) return 12;
  if (/前馈段残差相加|残差相加 ②/.test(t)) return 13;
  if (/全同构|第 L\d+ 层/.test(t)) return 14;
  if (/model\.norm|lm_head|最终 RMSNorm|最终归一化|输出投影层/.test(t)) return 15;
  if (/采样|Decode|logits|Logits/.test(t)) return 16;
  return 0;
}

export function renderQwenArch(host, { variant: rawVariant = '8b', theme: rawTheme = 'porcelain', siteMode = false, onVariantChange, onNavigate } = {}) {
  const variant = getQwenVariant(rawVariant);
  const spec = QWEN_MODELS[variant];
  const acc = computeAccounting(spec);
  const { isMoe, N } = acc;
  let currentTheme = rawTheme === 'basalt' ? 'basalt' : 'porcelain';

  const legendKeys = isMoe
    ? [
        ['attn', 'GQA 注意力与 RoPE'],
        ['expert', 'MoE 路由专家'],
        ['router', 'FP32 Softmax 路由'],
        ['resid', '单路残差流'],
        ['norm', 'RMSNorm / QK-Norm'],
        ['embed', '词表头尾'],
      ]
    : [
        ['attn', 'GQA 注意力与 RoPE'],
        ['dense', '稠密 SwiGLU 前馈'],
        ['resid', '单路残差流'],
        ['norm', 'RMSNorm / QK-Norm'],
        ['embed', '词表头尾'],
      ];

  const metricsHtml = buildMetrics(spec, acc)
    .map(
      (m) =>
        `<div class="metric-chip"><span class="k">${esc(m.k)}</span><span class="v">${esc(m.v)}</span><span class="s">${esc(m.s)}</span></div>`
    )
    .join('');

  const W = 1520, H = 1392;
  const srcAnchor = isMoe ? 'modeling_qwen3_moe.py · vLLM Qwen3MoE' : 'modeling_qwen3.py · vLLM Qwen3';
  const subText = isMoe
    ? `源自官方 config.json 与 modeling_qwen3_moe.py · 权重标 PyTorch [out, in]（算式 x·Wᵀ 对应 3D 右乘 [in, out]）· ${N} 层全稀疏 MoE`
    : `源自官方 config.json 与 modeling_qwen3.py · 权重标 PyTorch [out, in]（算式 x·Wᵀ 对应 3D 右乘 [in, out]）· ${N} 层全同构稠密`;

  function buildThemedSvgAndLegend(themeName) {
    const { T, ARCH } = readPaletteTokens(host, themeName);
    const ctx = createDrawingContext(T, ARCH);
    const legendHtml =
      legendKeys
        .map(([k, label]) => {
          const c = ARCH[k];
          return `<span class="lg-item"><span class="lg-card" style="--lg-mid:${c.mid};--lg-soft:${c.soft}"></span>${esc(label)}</span>`;
        })
        .join('') +
      '<span class="lg-item"><span class="lg-pill"></span>无参算子</span>' +
      '<span class="lg-item"><span class="lg-cache"></span>KV Cache 缓存</span>';
    const pA = buildPanelA(20, 16, spec, acc, T, ARCH, ctx);
    const pB = buildPanelB(20, 16 + 796 + 18, spec, acc, T, ARCH, ctx);
    const pC = buildPanelC(520, 16, spec, acc, T, ARCH, ctx);
    const pD = isMoe
      ? buildPanelDMoe(520, 16 + 742 + 18, spec, acc, T, ARCH, ctx)
      : buildPanelDDense(520, 16 + 742 + 18, spec, acc, T, ARCH, ctx);
    const svgHtml = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(spec.name)} 二维架构图谱">${pA.svg}${pB.svg}${pC.svg}${pD.svg}</svg>`;
    return { ctx, legendHtml, svgHtml };
  }

  let { ctx, legendHtml, svgHtml } = buildThemedSvgAndLegend(currentTheme);

  const variantSwitchHtml = siteMode
    ? ''
    : `        <div class="arch-variant-group" role="group" aria-label="Qwen3 变体切换">
          <button type="button" class="var-btn ${variant === '8b' ? 'active' : ''}" data-variant="8b">Qwen3-8B (Dense)</button>
          <button type="button" class="var-btn ${variant === '30b-a3b' ? 'active' : ''}" data-variant="30b-a3b">Qwen3-30B-A3B (MoE)</button>
        </div>
        <span class="arch-ctrl-sep" aria-hidden="true"></span>`;

  host.innerHTML = `
<div id="shell">
  <header class="arch-header">
    <div class="arch-top-row">
      <div class="arch-title-group">
        <h1>${esc(spec.name)} ${isMoe ? '稀疏 MoE 对照' : '标准稠密基座'}二维架构图谱</h1>
        <p id="arch-sub">${esc(subText)}</p>
      </div>
      <div class="arch-controls">
${variantSwitchHtml}
        <button type="button" class="zoom-btn active" data-zoom="fit">适应窗口</button>
        <button type="button" class="zoom-btn" data-zoom="actual">100%</button>
        <button type="button" class="zoom-btn" data-zoom="large">125%</button>
      </div>
    </div>
    <div class="arch-metrics" id="arch-metrics">${metricsHtml}</div>
    <div class="arch-bar-row">
      <div class="arch-legend" id="arch-legend">${legendHtml}</div>
      <nav class="arch-jumps" aria-label="子图快速定位">
        <button type="button" class="jump-btn" data-jump="panel-a">(a) 主干</button>
        <button type="button" class="jump-btn" data-jump="panel-b">(b) ${N}层与缓存</button>
        <button type="button" class="jump-btn" data-jump="panel-c">(c) GQA与QK-Norm</button>
        <button type="button" class="jump-btn" data-jump="panel-d">${isMoe ? '(d) 128选8稀疏MoE' : '(d) 稠密SwiGLU'}</button>
      </nav>
    </div>
  </header>
  <div id="page" class="qwen-arch-canvas">
    ${svgHtml}
  </div>
</div>
<aside id="inspector" class="qwen-arch-inspect" aria-live="polite">
  <div class="ins-main">
    <span class="ins-badge" id="ins-badge">图谱导览</span>
    <span class="ins-title" id="ins-title">悬停或点击图中任意模块查看精确形状、算式与源码锚点</span>
    <span class="ins-shape" id="ins-shape"></span>
    <span class="ins-detail" id="ins-detail">点击 (a) 主干中的子模块可直接定位至右侧展开子图</span>
  </div>
  <div class="ins-actions">
    <button type="button" class="jump-btn ins-jump" id="ins-jump" hidden>▶ 在 3D 计算演示中观看此步</button>
    <span class="ins-src" id="ins-src">${esc(srcAnchor)}</span>
  </div>
</aside>`;

  const ac = new AbortController();
  const { signal } = ac;
  const flashTimers = new Set();
  const page = host.querySelector('#page');
  const legendEl = host.querySelector('#arch-legend');
  const inspector = host.querySelector('#inspector');
  const insBadge = host.querySelector('#ins-badge');
  const insTitle = host.querySelector('#ins-title');
  const insShape = host.querySelector('#ins-shape');
  const insDetail = host.querySelector('#ins-detail');
  const insSrc = host.querySelector('#ins-src');
  const insJump = host.querySelector('#ins-jump');
  let activeJumpStep = 0;

  function showMeta(nid) {
    const m = ctx.nodeRegistry.get(nid);
    if (!m) return;
    inspector.classList.add('has-selection');
    insBadge.textContent = m.panel || '模块规格';
    insTitle.textContent = m.title || '';
    insShape.textContent = m.shape || '';
    insDetail.textContent = m.detail || '';
    insSrc.textContent = m.src || 'config.json';
    const step = m.step || stepForMeta(m);
    activeJumpStep = step;
    if (insJump) {
      if (step > 0 && typeof onNavigate === 'function') {
        insJump.hidden = false;
        insJump.textContent = `▶ 在 3D 计算演示中观看第 ${String(step).padStart(2, '0')} 步`;
      } else {
        insJump.hidden = true;
      }
    }
  }

  if (insJump) {
    insJump.addEventListener('click', () => {
      if (activeJumpStep > 0 && typeof onNavigate === 'function') {
        onNavigate(`/model?model=qwen3-8b&variant=${variant}&view=play&step=${activeJumpStep}`);
      }
    }, { signal });
  }

  function flashPanel(panelId) {
    const g = host.querySelector(`#${panelId}`);
    if (!g) return;
    g.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const frame = g.querySelector('.panel-frame');
    if (frame) {
      frame.classList.add('flash');
      const tid = setTimeout(() => {
        flashTimers.delete(tid);
        frame.classList.remove('flash');
      }, 1400);
      flashTimers.add(tid);
    }
  }

  let lockedNid = null;
  page.addEventListener('mouseover', (e) => {
    if (lockedNid) return;
    const box = e.target.closest('.box[data-nid]');
    if (box) showMeta(box.dataset.nid);
  }, { signal });

  page.addEventListener('click', (e) => {
    const jumpEl = e.target.closest('[data-jump-target]');
    const box = e.target.closest('.box');
    if (box) {
      for (const b of page.querySelectorAll('.box.selected')) b.classList.remove('selected');
      if (lockedNid && lockedNid === box.dataset.nid) {
        lockedNid = null;
        activeJumpStep = 0;
        if (insJump) insJump.hidden = true;
        inspector.classList.remove('has-selection');
      } else {
        lockedNid = box.dataset.nid || null;
        box.classList.add('selected');
        if (box.dataset.nid) showMeta(box.dataset.nid);
      }
    }
    if (jumpEl) flashPanel(jumpEl.dataset.jumpTarget);
  }, { signal });

  for (const btn of host.querySelectorAll('.jump-btn[data-jump]')) {
    btn.addEventListener('click', () => {
      for (const b of host.querySelectorAll('.jump-btn[data-jump]')) b.classList.remove('active');
      btn.classList.add('active');
      flashPanel(btn.dataset.jump);
    }, { signal });
  }

  for (const btn of host.querySelectorAll('button[data-variant]')) {
    btn.addEventListener('click', () => {
      const next = btn.dataset.variant;
      if (next && next !== variant && onVariantChange) onVariantChange(next);
    }, { signal });
  }

  let userPickedZoom = false;
  function applyZoom(mode) {
    for (const b of host.querySelectorAll('.zoom-btn')) {
      b.classList.toggle('active', b.dataset.zoom === mode);
    }
    page.classList.remove('zoom-actual', 'zoom-large');
    if (mode === 'actual') page.classList.add('zoom-actual');
    if (mode === 'large') page.classList.add('zoom-large');
  }

  function autoZoomForViewport() {
    if (userPickedZoom) return;
    applyZoom(page.clientWidth > 0 && page.clientWidth < 1260 ? 'actual' : 'fit');
  }

  for (const btn of host.querySelectorAll('.zoom-btn')) {
    btn.addEventListener('click', () => {
      userPickedZoom = true;
      applyZoom(btn.dataset.zoom);
    }, { signal });
  }

  autoZoomForViewport();
  window.addEventListener('resize', autoZoomForViewport, { signal });

  const handle = {
    svg: page.querySelector('svg'),
    nodes: ctx.nodeRegistry.size,
    setTheme(nextTheme) {
      const normalized = nextTheme === 'basalt' ? 'basalt' : 'porcelain';
      if (normalized === currentTheme) return;
      currentTheme = normalized;
      const rebuilt = buildThemedSvgAndLegend(currentTheme);
      ctx = rebuilt.ctx;
      if (legendEl) legendEl.innerHTML = rebuilt.legendHtml;
      page.innerHTML = rebuilt.svgHtml;
      handle.svg = page.querySelector('svg');
      handle.nodes = ctx.nodeRegistry.size;
      if (lockedNid) {
        const sel = page.querySelector(`.box[data-nid="${lockedNid}"]`);
        if (sel) sel.classList.add('selected');
        showMeta(lockedNid);
      }
    },
    dispose() {
      ac.abort();
      for (const tid of flashTimers) clearTimeout(tid);
      flashTimers.clear();
    },
  };
  return handle;
}
