// Native ShadowRoot 2D Architecture Sheet controller for GLM-5.3-Flash (`view=arch`, replaces arch.html).
import { buildGlmArchSheet } from './arch-sheet.js';

const PORCELAIN_TOKENS = {
  '--arch-surface': '#FCFBF9',
  '--arch-header-bg': '#F7F6F2',
  '--arch-sunken': '#EFECE6',
  '--arch-line': '#E2E0DA',
  '--arch-line-strong': '#CAC7BE',
  '--arch-ink': '#111315',
  '--arch-ink-2': '#4E555E',
  '--arch-muted': '#848C96',
  '--arch-arrow': '#4E555E',
  '--arch-neutral': '#46544f', '--arch-neutral-mid': '#aeb8b3', '--arch-neutral-soft': '#f2f4f2', '--arch-neutral-wash': '#f7f8f6', '--arch-neutral-ink': '#222c28',
  '--arch-embed': '#4d6778', '--arch-embed-mid': '#9cb0bd', '--arch-embed-soft': '#edf2f5', '--arch-embed-wash': '#f5f8fa', '--arch-embed-ink': '#253844',
  '--arch-resid': '#6f5e76', '--arch-resid-rail': '#8d7b94', '--arch-resid-mid': '#b6a8bc', '--arch-resid-soft': '#f2eef4', '--arch-resid-wash': '#f8f6f9', '--arch-resid-ink': '#3c3042',
  '--arch-norm': '#787262', '--arch-norm-mid': '#beb8a8', '--arch-norm-soft': '#f3f1ec', '--arch-norm-wash': '#f9f8f5', '--arch-norm-ink': '#3e3a30',
  '--arch-kda': '#356859', '--arch-kda-mid': '#8eb3a7', '--arch-kda-soft': '#e9f2ef', '--arch-kda-wash': '#f4f9f7', '--arch-kda-ink': '#1b3d33',
  '--arch-attn': '#495d7d', '--arch-attn-mid': '#9aaac2', '--arch-attn-soft': '#ecf0f6', '--arch-attn-wash': '#f5f7fa', '--arch-attn-ink': '#24334a',
  '--arch-dense': '#556e4e', '--arch-dense-mid': '#a1b69b', '--arch-dense-soft': '#edf2eb', '--arch-dense-wash': '#f6f9f5', '--arch-dense-ink': '#2b3c27',
  '--arch-router': '#8c5650', '--arch-router-mid': '#c49c97', '--arch-router-soft': '#f6eceb', '--arch-router-wash': '#fbf6f5', '--arch-router-ink': '#4d2925',
  '--arch-expert': '#7d6643', '--arch-expert-mid': '#bfa989', '--arch-expert-soft': '#f5f0e7', '--arch-expert-wash': '#faf8f3', '--arch-expert-ink': '#43341d',
  '--arch-mtp': '#6e6259', '--arch-mtp-mid': '#b5aaa1', '--arch-mtp-soft': '#f2efec', '--arch-mtp-wash': '#f8f6f5', '--arch-mtp-ink': '#3b332d',
  '--arch-cache': '#566370', '--arch-cache-mid': '#9aa5b1', '--arch-cache-soft': '#edf0f3', '--arch-cache-wash': '#f5f7f9', '--arch-cache-ink': '#29323b',
};

const BASALT_TOKENS = {
  '--arch-surface': '#111418',
  '--arch-header-bg': '#111418',
  '--arch-sunken': '#161A20',
  '--arch-line': '#232830',
  '--arch-line-strong': '#343C47',
  '--arch-ink': '#ECEFF3',
  '--arch-ink-2': '#9AA3AE',
  '--arch-muted': '#636C77',
  '--arch-arrow': '#9AA3AE',
  '--arch-neutral': '#93a39d', '--arch-neutral-mid': '#4e5d58', '--arch-neutral-soft': '#212a27', '--arch-neutral-wash': '#1b2220', '--arch-neutral-ink': '#dfe5e2',
  '--arch-embed': '#7da5be', '--arch-embed-mid': '#445f70', '--arch-embed-soft': '#1c2932', '--arch-embed-wash': '#162027', '--arch-embed-ink': '#cfe2ee',
  '--arch-resid': '#a893b2', '--arch-resid-rail': '#8e7899', '--arch-resid-mid': '#5a4b63', '--arch-resid-soft': '#27202c', '--arch-resid-wash': '#1f1a23', '--arch-resid-ink': '#e2d5e8',
  '--arch-norm': '#b2ab99', '--arch-norm-mid': '#5e594c', '--arch-norm-soft': '#282620', '--arch-norm-wash': '#201e1a', '--arch-norm-ink': '#e4e0d5',
  '--arch-kda': '#66b59d', '--arch-kda-mid': '#386b5c', '--arch-kda-soft': '#192d27', '--arch-kda-wash': '#14231f', '--arch-kda-ink': '#c6ebe0',
  '--arch-attn': '#849ec9', '--arch-attn-mid': '#445778', '--arch-attn-soft': '#1d2534', '--arch-attn-wash': '#171d29', '--arch-attn-ink': '#d4e1f5',
  '--arch-dense': '#8ab080', '--arch-dense-mid': '#476042', '--arch-dense-soft': '#1e291c', '--arch-dense-wash': '#172116', '--arch-dense-ink': '#d6e8d1',
  '--arch-router': '#c78b84', '--arch-router-mid': '#6e4540', '--arch-router-soft': '#2d1f1d', '--arch-router-wash': '#241918', '--arch-router-ink': '#f0d5d2',
  '--arch-expert': '#bfa477', '--arch-expert-mid': '#665539', '--arch-expert-soft': '#2a241a', '--arch-expert-wash': '#221d15', '--arch-expert-ink': '#ede0c8',
  '--arch-mtp': '#ab9e94', '--arch-mtp-mid': '#5c534c', '--arch-mtp-soft': '#272320', '--arch-mtp-wash': '#1f1c1a', '--arch-mtp-ink': '#e4dcd6',
  '--arch-cache': '#8d9fae', '--arch-cache-mid': '#4b5966', '--arch-cache-soft': '#1e252c', '--arch-cache-wash': '#181e24', '--arch-cache-ink': '#d7e1ea',
};

export function mountGlmArchView({ rootEl, themeEl, fullCfg, theme = 'porcelain', onNavigate, onReady }) {
  let currentTheme = theme === 'basalt' ? 'basalt' : 'porcelain';
  let disposed = false;
  const ac = new AbortController();
  const { signal } = ac;

  rootEl.innerHTML = `
    <div class="glm-arch-scroll">
      <div id="shell">
        <header class="arch-header">
          <div class="arch-top-row">
            <div class="arch-title-group">
              <h1>GLM-5.3-Flash 语言主干与 MTP 二维架构图谱</h1>
              <p id="arch-sub">正在根据官方 config.json 与真源规格构建向量图谱…</p>
            </div>
            <div class="arch-controls">
              <div id="views" aria-label="三维视图切换">
                <span>3D 视图：</span>
                <a href="#nav=model" data-nav-view="model">整个模型</a>
                <a href="#nav=layer&layer=0" data-nav-view="layer" data-nav-layer="0">L00</a>
                <a href="#nav=layer&layer=3" data-nav-view="layer" data-nav-layer="3">L03</a>
                <a href="#nav=layer&layer=4" data-nav-view="layer" data-nav-layer="4">L04</a>
              </div>
              <button type="button" class="zoom-btn active" data-zoom="fit">适应窗口</button>
              <button type="button" class="zoom-btn" data-zoom="actual">100%</button>
              <button type="button" class="zoom-btn" data-zoom="large">125%</button>
            </div>
          </div>
          <div class="arch-metrics" id="arch-metrics"></div>
          <div class="arch-bar-row">
            <div class="arch-legend" id="arch-legend"></div>
            <nav class="arch-jumps" aria-label="子图快速定位">
              <button type="button" class="jump-btn" data-jump="panel-a">(a) 主干</button>
              <button type="button" class="jump-btn" data-jump="panel-b">(b) 45层排布</button>
              <button type="button" class="jump-btn" data-jump="panel-c">(c) mHC残差</button>
              <button type="button" class="jump-btn" data-jump="panel-d">(d) MTP层</button>
              <button type="button" class="jump-btn" data-jump="panel-e">(e) KDA注意力</button>
              <button type="button" class="jump-btn" data-jump="panel-f">(f) 稀疏MLA+索引器</button>
              <button type="button" class="jump-btn" data-jump="panel-g">(g) 稠密与MoE</button>
            </nav>
          </div>
        </header>
        <div id="page"></div>
      </div>
    </div>
    <aside id="inspector" aria-live="polite">
      <div class="ins-main">
        <span class="ins-badge" id="ins-badge">图谱导览</span>
        <span class="ins-title" id="ins-title">悬停或点击图中任意模块查看精确形状、算式与源码锚点</span>
        <span class="ins-shape" id="ins-shape"></span>
        <span class="ins-detail" id="ins-detail">点击 (a) 主干中的子模块可直接定位至右侧展开子图</span>
      </div>
      <span class="ins-src" id="ins-src">modeling_glm5_next.py · vllm-glm5next</span>
    </aside>
  `;

  const $ = (sel) => rootEl.querySelector(sel);
  const $$ = (sel) => rootEl.querySelectorAll(sel);
  const page = $('#page');
  const subEl = $('#arch-sub');
  const metricsEl = $('#arch-metrics');
  const legendEl = $('#arch-legend');
  const inspector = $('#inspector');
  const insBadge = $('#ins-badge');
  const insTitle = $('#ins-title');
  const insShape = $('#ins-shape');
  const insDetail = $('#ins-detail');
  const insSrc = $('#ins-src');

  let nodeRegistry = new Map();
  let lockedBox = null;
  let flashTimer = 0;

  function renderForTheme(th) {
    const fallback = th === 'basalt' ? BASALT_TOKENS : PORCELAIN_TOKENS;
    const cs = themeEl ? getComputedStyle(themeEl) : null;
    const tok = (name) => cs?.getPropertyValue(name).trim() || fallback[name] || '';
    const sheet = buildGlmArchSheet(fullCfg, tok);
    nodeRegistry = sheet.nodeRegistry;
    if (subEl) subEl.textContent = sheet.subtitle;
    if (metricsEl) metricsEl.innerHTML = sheet.metricsHtml;
    if (legendEl) legendEl.innerHTML = sheet.legendHtml;
    if (page) page.innerHTML = sheet.svgHtml;
    lockedBox = null;
    inspector?.classList.remove('has-selection');
  }

  function showMeta(nid) {
    const m = nodeRegistry.get(nid);
    if (!m) return;
    inspector?.classList.add('has-selection');
    if (insBadge) insBadge.textContent = m.panel || '模块规格';
    if (insTitle) insTitle.textContent = m.title || '';
    if (insShape) insShape.textContent = m.shape || '';
    if (insDetail) insDetail.textContent = m.detail || '';
    if (insSrc) insSrc.textContent = m.src || 'official-config.json';
  }

  function flashPanel(panelId) {
    const g = rootEl.querySelector(`#${panelId}`);
    if (!g) return;
    g.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const frame = g.querySelector('.panel-frame');
    if (frame) {
      frame.classList.add('flash');
      clearTimeout(flashTimer);
      flashTimer = window.setTimeout(() => frame.classList.remove('flash'), 1400);
    }
  }

  page?.addEventListener(
    'mouseover',
    (e) => {
      if (lockedBox) return;
      const box = e.target.closest('.box[data-nid]');
      if (box) showMeta(box.dataset.nid);
    },
    { signal },
  );

  page?.addEventListener(
    'click',
    (e) => {
      const jumpEl = e.target.closest('[data-jump-target]');
      const box = e.target.closest('.box');
      if (box) {
        for (const b of page.querySelectorAll('.box.selected')) b.classList.remove('selected');
        if (lockedBox === box) {
          lockedBox = null;
          inspector?.classList.remove('has-selection');
        } else {
          lockedBox = box;
          box.classList.add('selected');
          if (box.dataset.nid) showMeta(box.dataset.nid);
        }
      }
      if (jumpEl) flashPanel(jumpEl.dataset.jumpTarget);
    },
    { signal },
  );

  for (const btn of $$('.jump-btn')) {
    btn.addEventListener(
      'click',
      () => {
        for (const b of $$('.jump-btn')) b.classList.remove('active');
        btn.classList.add('active');
        flashPanel(btn.dataset.jump);
      },
      { signal },
    );
  }

  $('#views')?.addEventListener(
    'click',
    (ev) => {
      const a = ev.target.closest('a[data-nav-view]');
      if (!a) return;
      ev.preventDefault();
      const targetView = a.dataset.navView;
      const layerParam = a.dataset.navLayer ? `&layer=${a.dataset.navLayer}` : '';
      onNavigate?.(`/model?model=glm-5-3-flash&view=${targetView}${layerParam}`);
    },
    { signal },
  );

  let userPickedZoom = false;
  function applyZoom(mode) {
    for (const b of $$('.zoom-btn')) b.classList.toggle('active', b.dataset.zoom === mode);
    page?.classList.remove('zoom-actual', 'zoom-large');
    if (mode === 'actual') page?.classList.add('zoom-actual');
    if (mode === 'large') page?.classList.add('zoom-large');
  }
  function autoZoomForViewport() {
    if (userPickedZoom || !page) return;
    applyZoom(page.clientWidth > 0 && page.clientWidth < 1260 ? 'actual' : 'fit');
  }
  for (const btn of $$('.zoom-btn')) {
    btn.addEventListener(
      'click',
      () => {
        userPickedZoom = true;
        applyZoom(btn.dataset.zoom);
      },
      { signal },
    );
  }

  renderForTheme(currentTheme);
  autoZoomForViewport();

  const ro = new ResizeObserver(() => {
    if (!disposed) autoZoomForViewport();
  });
  if (page) ro.observe(page);

  queueMicrotask(() => {
    if (!disposed) onReady?.();
  });

  return {
    setTheme(nextTheme) {
      if (disposed) return;
      const normalized = nextTheme === 'basalt' ? 'basalt' : 'porcelain';
      if (normalized === currentTheme) return;
      currentTheme = normalized;
      renderForTheme(currentTheme);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      clearTimeout(flashTimer);
      ac.abort();
      ro.disconnect();
      rootEl.innerHTML = '';
    },
  };
}
