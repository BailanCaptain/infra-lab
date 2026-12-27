// Native Vite-bundled Open ShadowRoot entry for GLM-5.3-Flash (play / model / layer / arch).
import { loadPalette } from './flow-colors.js';
import { ARCH_CSS, BASALT_CSS, CHAPTER_CSS, SHARED_THEME_CSS, STAGE_CSS } from './styles.js';
import { layerSpec } from './truth-spec.js';

let fullCfgPromise = null;
const resolvePublicUrl = (baseUrl, relPath) => {
  const origin = typeof window !== 'undefined' ? window.location.href : import.meta.url;
  const root = new URL(baseUrl || './', origin);
  return new URL(relPath.replace(/^\/+/, ''), root);
};

async function loadFullConfig(baseUrl, preloadedConfig) {
  if (!fullCfgPromise) {
    const fetchFresh = () => {
      const url = resolvePublicUrl(baseUrl, 'experiences/glm-flow/reference/official-config.json');
      return fetch(url).then((res) => {
        if (!res.ok) throw new Error(`Failed to fetch GLM official-config.json (${res.status})`);
        return res.json();
      });
    };
    const source = preloadedConfig ? Promise.resolve(preloadedConfig).catch(fetchFresh) : fetchFresh();
    fullCfgPromise = source.catch((err) => {
      fullCfgPromise = null;
      throw err;
    });
  }
  return fullCfgPromise;
}

const nn = (n) => String(n).padStart(2, '0');
const SITE_STEP_ALIAS = { mix_ffn: 'mix_attn', collapse_ffn: 'collapse_attn', write_ffn: 'write_attn' };

function buildChapterMarkup(cfg, built, { CHAPTER, PARTS }) {
  const box = (t, row, n, comp) =>
    `<div class="box" data-row="${row}" data-n="${n}" data-comp="${comp}">${t}</div>`;
  const pair = (a, b) => `<div class="pair">${a}${b}</div>`;
  const arr = '<span class="arr" aria-hidden="true">→</span>';
  const mrow = (cls, lab, ...bs) => `<div class="mrow ${cls}"><span class="mlab">${lab}</span>${bs.join(arr)}</div>`;
  const mapHtml =
    `<div id="map"><div class="mh"><b>ARCHITECTURE MAP · 本章地图</b><span>40 段实算 · 点击直达</span></div>` +
    mrow('mrow-in', '输入', box('词→编号', 'col:text', 3, 'embed'), box('查词表', 'col:embed', 4, 'embed'), box('复制成 4 路', 'col:expand', 5, 'resid')) +
    `<div class="mlayer"><div class="top"><b>每一层 × ${cfg.num_hidden_layers}</b><div class="kinds">${[
      [8, 'KDA+稠密 ×3'],
      [26, 'MLA+MoE ×11'],
      [20, 'KDA+MoE ×31'],
    ]
      .map(([n, t]) => `<span class="kind" data-n="${n}">${t}</span>`)
      .join('')}</div></div>` +
    mrow('mrow-layer', '上半层', box('合成 1 路', 'mhc', 9, 'resid'), box('RMSNorm', 'norm', 10, 'norm'), pair(box('KDA', 'attn-kda', 11, 'kda'), box('MLA', 'attn-attn', 28, 'attn')), box('写回 4 路', 'write', 16, 'resid')) +
    mrow('mrow-layer', '下半层', box('合成 1 路', 'mhc2', 17, 'resid'), box('RMSNorm', 'norm2', 17, 'norm'), pair(box('稠密', 'ffn-dense', 18, 'dense'), box('MoE', 'ffn-expert', 22, 'expert')), box('写回 4 路', 'write2', 19, 'resid')) +
    `</div>` +
    mrow('mrow-out', '输出', box('4 路取平均', 'col:hc_head', 34, 'resid'), box('RMSNorm', 'col:norm', 34, 'norm'), box('输出头', 'col:lm_head', 36, 'embed'), box('选词', 'col:pick', 37, 'embed')) +
    `</div>`;

  let html =
    `<div class="kicker">GLM-5.3-Flash · 计算演示</div><h1>${CHAPTER.sub}</h1>` +
    `<p class="sub">右边一直是同一个模型：GLM-5.3-Flash 的 45 层，每个张量按真实大小画。左边一段一段讲，每段都能在右边播放。</p>` +
    `<p class="note">同一句话从查词表开始，使用各层独立的教学权重，按公式连续经过全部 45 层，再计算完整词表概率与选词。重复层快放，数值计算不跳层；教学权重未经训练，输出不是 GLM 的真实预测。</p>` +
    mapHtml;

  for (const [no, name, segs] of PARTS) {
    html += `<div class="part"><span>${no}</span>${name}</div>`;
    for (const [n] of segs) {
      const s = built.get(n);
      if (!s) continue;
      html +=
        `<section class="seg" id="s${n}" data-n="${n}"><div class="hd"><span class="n">${nn(s.displayNumber)}</span><span class="t">${s.title}</span></div>` +
        `<div class="flow">${s.flow.map((f) => `<span>${f}</span>`).join('<em>→</em>')}</div>` +
        s.text.map((p) => `<p>${p}</p>`).join('') +
        (s.panel ? `<div class="panel2d" data-panel="${s.panel}"></div>` : '') +
        (s.beats.length > 10 ? `<div class="beats-meta"><span>分拍步骤（共 ${s.beats.length} 拍）</span><span>点击任意拍可直接定位</span></div>` : '') +
        `<ol class="beats${s.beats.length > 10 ? ' many' : ''}">${s.beats.map((b, i) => `<li data-i="${i}">${b.say}</li>`).join('')}</ol>` +
        `<div class="go"><button type="button" class="btn primary" data-play="${n}">▶ 播放这一段</button><button type="button" class="btn" data-show="${n}">看算完的样子</button>${n === 38 ? '<button type="button" class="btn" data-cycle="38">▶ 快进一轮</button>' : ''}</div>` +
        (s.more ? `<details><summary>依据（官方代码）</summary>${s.more}</details>` : '') +
        `</section>`;
    }
  }
  return html;
}

function mountPlayView({
  host,
  rootEl,
  cfg,
  getTheme,
  params,
  baseUrl,
  onReady,
  segmentsMod,
  archDrawMod,
  stageModelPromise,
  preloadedChain,
}) {
  const { CHAPTER, PARTS, SEGMENTS, durationOf } = segmentsMod;
  const { makeArch } = archDrawMod;
  const ac = new AbortController();
  const { signal } = ac;
  const built = new Map(SEGMENTS.map((s) => [s.n, s]));
  const P = loadPalette();
  const ARCH = makeArch(cfg, P, { BLUE: '#E04F26', LINE: '#56635d', INK: '#1b2421', GREY: '#5c6963', frame: false, titleSize: 14.5 });
  const SPECS = new Map();
  const specOf = (l) => {
    if (!SPECS.has(l)) SPECS.set(l, layerSpec(cfg, 6, l));
    return SPECS.get(l);
  };
  const panelKeyOf = (s) => (s?.panel === 'mhc' && s.rows?.some((r) => r === 'mhc2' || r === 'write2') ? 'mhc_ffn' : s?.panel);
  const stepsOfBeat = (b) => {
    const op = b.op;
    const s = SEGMENTS.find((x) => x.beats.includes(b));
    const SPEC0 = specOf(s?.layer || 0);
    const outs = [...[op.words || []].flat(), ...(op.heads || []).map(([, o]) => o)];
    for (const key of ['dot', 'norm', 'conv', 'fg', 'beta', 'kda', 'gn', 'write', 'mix', 'coef', 'ew']) {
      if (op[key]) outs.push((key === 'dot' && b.dot ? b.dot : s[key]).out);
    }
    if (op.route) outs.push('topk_i', 'topk_w');
    if (op.expert && op.expert !== 'select') outs.push(s.expert.stages[op.expert].out);
    if (op.merge) outs.push(s.merge[op.merge].out);
    if (op.lesson) outs.push(...op.lesson.writes);
    const st = op.tour ? SPEC0.steps.filter((x) => x.half === op.tour) : SPEC0.steps.filter((x) => x.writes.some((w) => outs.includes(w)));
    const pKey = panelKeyOf(s);
    return st.map((x) => (pKey === 'mhc_ffn' ? x.id : SITE_STEP_ALIAS[x.id] || x.id));
  };
  const panelSvg = (key) => {
    const p = ARCH.titled(key, 4, 4);
    const k = 0.84;
    return `<svg viewBox="0 0 ${p.w + 8} ${p.h + 8}" width="${Math.round((p.w + 8) * k)}" role="img">${p.svg}</svg>`;
  };

  rootEl.innerHTML = '<div id="app"><div id="left"><div id="scroll"></div></div><div id="right"><div id="stage"></div><div id="bar"></div></div></div>';
  const $ = (sel) => rootEl.querySelector(sel);
  const $$ = (sel) => rootEl.querySelectorAll(sel);
  const scroll = $('#scroll');
  const bar = $('#bar');
  const stageEl = $('#stage');

  scroll.innerHTML = buildChapterMarkup(cfg, built, { CHAPTER, PARTS });

  bar.innerHTML =
    `<div class="r"><button type="button" class="btn primary" id="play">▶ 播放</button><button type="button" class="btn" id="again" title="从头播放">↺</button><div class="now" id="now"></div><span id="time"></span></div>` +
    `<div id="prog"><i></i></div><div class="say" id="say"></div>` +
    `<div class="r"><span class="k">速度</span>${[0.5, 1, 2].map((v) => `<button type="button" class="btn speed${v === 1 ? ' on' : ''}" data-v="${v}">${v}×</button>`).join('')}<button type="button" class="btn on" id="follow" style="margin-left:8px">镜头跟随</button><span style="flex:1"></span><button type="button" class="btn" id="whole">看整个模型</button><button type="button" class="btn" id="skip">跳过</button><button type="button" class="btn primary" id="next">继续 →</button></div>`;

  const progFill = $('#prog i');
  const progEl = $('#prog');
  const timeEl = $('#time');
  const nowEl = $('#now');
  const playBtn = $('#play');
  const sayEl = $('#say');
  const followBtn = $('#follow');

  let disposed = false;
  let ready = false;
  let cur = null;
  let curSpeed = 1;
  let state = { t: 0, dur: 1, beat: 0, playing: false };
  let queued = null;
  let lastStep = null;
  let painted = '';
  let paintedSeg = null;
  let lastProgW = '';
  let lastTimeTxt = '';
  let stageCtrl = null;
  let slabNotice = null;
  let lastDispatchedCmd = null;
  const order = SEGMENTS.map((s) => s.n);
  const send = (cmd) => {
    if (cmd && (cmd.cmd === 'play' || cmd.cmd === 'go' || cmd.cmd === 'seek')) {
      lastDispatchedCmd = cmd;
    }
    stageCtrl?.sendCommand(cmd);
  };

  function fillPanel(n) {
    for (const el of $$('.panel2d')) if (+el.closest('.seg').dataset.n !== n) el.innerHTML = '';
    const s = built.get(n);
    const el = $(`#s${n} .panel2d`);
    if (!s || !el || el.firstChild) return;
    el.innerHTML = panelSvg(panelKeyOf(s));
    const mine = new Set(s.beats.flatMap(stepsOfBeat));
    for (const g of el.querySelectorAll('.box')) {
      g.classList.remove('box');
      g.classList.add('box2');
      g.classList.toggle(g.dataset.step ? 'seg2' : 'io', !g.dataset.step || mine.has(g.dataset.step));
    }
  }

  function paint() {
    const s = cur && built.get(cur);
    const f = s ? Math.min(1, state.t / state.dur) : 0;
    const pw = `${(f * 100).toFixed(2)}%`;
    if (pw !== lastProgW) { lastProgW = pw; progFill.style.width = pw; }
    const tt = s ? `${state.t.toFixed(1)} / ${state.dur.toFixed(0)} 秒` : '';
    if (tt !== lastTimeTxt) { lastTimeTxt = tt; timeEl.textContent = tt; }
    const key = [cur, state.beat, state.playing, state.t >= state.dur, state.t > 0, state.dur, slabNotice?.kind || '', slabNotice?.text || ''].join();
    if (key === painted) return;
    painted = key;
    nowEl.innerHTML = s
      ? `<i>${nn(s.displayNumber)}</i>${s.title}`
      : '<span style="color:var(--muted);font-weight:400">选一段，或按「继续」从第一段开始</span>';
    playBtn.textContent = state.playing ? '⏸ 暂停' : s && state.t < state.dur && state.t > 0 ? '▶ 继续播' : '▶ 播放';
    if (slabNotice?.kind === 'error') {
      sayEl.innerHTML = `<span style="color:var(--signal,#E04F26);font-weight:600">${slabNotice.text}</span> <button type="button" class="btn" id="glm-slab-retry" style="height:22px;padding:0 8px;margin-left:6px">重试载入数值数据</button>`;
      $('#glm-slab-retry')?.addEventListener('click', () => {
        slabNotice = null;
        painted = '';
        paint();
        if (lastDispatchedCmd) send(lastDispatchedCmd);
        else if (cur) send({ cmd: 'play', n: cur, restart: false });
      }, { once: true, signal });
    } else if (slabNotice?.kind === 'loading') {
      sayEl.textContent = slabNotice.text;
    } else {
      sayEl.textContent =
        s
          ? (state.playing || state.t < state.dur ? s.beats[state.beat]?.say : '算完了：结果都留在原处。按 ▶ 再看一遍，或「继续」下一段') || ''
          : '';
    }
    if (paintedSeg !== cur) {
      if (paintedSeg !== null) {
        const prevEl = $(`#s${paintedSeg}`);
        if (prevEl) for (const li of prevEl.querySelectorAll('.beats li.done, .beats li.now')) li.classList.remove('done', 'now');
      }
      progEl.querySelectorAll('u').forEach((u) => u.remove());
      if (s) {
        let a = 0;
        for (const b of s.beats.slice(0, -1)) {
          a += b.dur;
          const u = document.createElement('u');
          u.style.left = `${(a / state.dur) * 100}%`;
          progEl.append(u);
        }
      }
      paintedSeg = cur;
    }
    if (s) {
      const curEl = $(`#s${cur}`);
      if (curEl) {
        for (const li of curEl.querySelectorAll('.beats li')) {
          const i = +li.dataset.i;
          const done = i < state.beat || state.t >= state.dur;
          const now = state.playing && i === state.beat;
          li.classList.toggle('done', done);
          li.classList.toggle('now', now);
          if (now) {
            const ol = li.parentElement;
            if (ol.scrollHeight > ol.clientHeight) ol.scrollTop = Math.max(0, li.offsetTop - ol.clientHeight / 2 + 14);
          }
        }
      }
    }
    for (const g of $$('.panel2d .box2.now')) g.classList.remove('now');
    if (s && state.t < state.dur) {
      const now = new Set(stepsOfBeat(s.beats[state.beat] || s.beats[0]));
      let first = null;
      for (const g of $$(`#s${s.n} .panel2d .box2[data-step]`)) {
        if (now.has(g.dataset.step)) {
          g.classList.add('now');
          first = first || g;
        }
      }
      if (first && first.dataset.step !== lastStep) {
        lastStep = first.dataset.step;
        const boxEl = first.closest('.panel2d');
        const r = first.getBoundingClientRect();
        const b = boxEl.getBoundingClientRect();
        if (r.left < b.left || r.right > b.right) {
          boxEl.scrollTo({ left: boxEl.scrollLeft + r.left - b.left - (b.width - r.width) / 2, behavior: 'smooth' });
        }
      }
    }
  }

  function notifyState(seg) {
    host.dispatchEvent(new CustomEvent('experience:state', { detail: { viewId: 'play', segment: seg } }));
  }

  function select(n, { play = false, scrollTo = true } = {}) {
    if (!built.has(n)) {
      if (scrollTo) {
        const r0 = $(`#s${n}`);
        if (r0) scroll.scrollTo({ top: Math.max(0, r0.offsetTop - scroll.clientHeight / 2), behavior: 'smooth' });
      }
      return;
    }
    const seg = built.get(n);
    const d = durationOf(seg);
    cur = n;
    state = play ? { t: 0, dur: d, beat: 0, playing: true } : { t: d, dur: d, beat: seg.beats.length - 1, playing: false };
    for (const el of $$('.seg')) el.classList.toggle('cur', +el.dataset.n === n);
    for (const el of $$('#map .box')) el.classList.toggle('cur', seg.rows.includes(el.dataset.row));
    for (const el of $$('#map .kind')) el.classList.toggle('cur', +el.dataset.n === n);
    fillPanel(n);
    const s0 = $(`#s${n}`);
    if (s0) {
      if (scrollTo) {
        scroll.scrollTo({ top: Math.max(0, s0.offsetTop - 10), behavior: 'smooth' });
      } else {
        const vTop = scroll.scrollTop;
        const vBot = vTop + scroll.clientHeight;
        const cTop = s0.offsetTop;
        const cBot = cTop + s0.offsetHeight;
        if (cTop < vTop + 8 || cBot > vBot - 14) {
          scroll.scrollTo({
            top: Math.max(0, cBot - cTop > scroll.clientHeight - 24 ? cTop - 10 : Math.min(cTop - 10, cBot - scroll.clientHeight + 18)),
            behavior: 'smooth',
          });
        }
      }
    }
    notifyState(cur);
    if (!ready) {
      queued = { n, play, restart: play };
      paint();
      return;
    }
    send({ cmd: play ? 'play' : 'go', n, restart: play });
    paint();
  }

  function seekOrQueue(n, t, { play = false } = {}) {
    const s = built.get(n);
    if (!s) return;
    let acc = 0;
    let bi = 0;
    for (let i = 0; i < s.beats.length; i++) {
      if (t < acc + s.beats[i].dur || i === s.beats.length - 1) {
        bi = i;
        break;
      }
      acc += s.beats[i].dur;
    }
    state = { t: Math.max(0, Math.min(state.dur, t)), dur: state.dur, beat: bi, playing: play };
    if (!ready) {
      queued = { n, play, restart: false, t: state.t };
      paint();
      return;
    }
    send({ cmd: 'seek', n, t: state.t });
    if (play) send({ cmd: 'play', n });
    paint();
  }

  function handlePlayerEvent(m = {}) {
    if (disposed) return;
    if (m.ev === 'ready') {
      ready = true;
      if (curSpeed !== 1) send({ cmd: 'speed', v: curSpeed });
      if (!followBtn.classList.contains('on')) send({ cmd: 'follow', on: false });
      if (queued) {
        if (queued.t !== undefined) send({ cmd: 'seek', n: queued.n, t: queued.t });
        if (queued.play) send({ cmd: 'play', n: queued.n, restart: queued.restart });
        else if (queued.t === undefined) send({ cmd: 'go', n: queued.n });
        queued = null;
      }
    }
    if (m.ev === 'tick' && m.n === cur) {
      slabNotice = null;
      state = { t: m.t, dur: m.dur, beat: m.beat, playing: m.playing };
      paint();
    }
    if (m.ev === 'slab-loading') {
      const slabNames = { ends: '首尾词表与输出头', l00: '第 0 层 KDA+稠密', l03: '第 3 层 MLA+MoE', l04: '第 4 层 KDA+MoE' };
      slabNotice = { kind: 'loading', text: `正在按需载入 ${slabNames[m.slab] || m.slab} 数值分片…` };
      paint();
    }
    if (m.ev === 'slab-ready') {
      slabNotice = null;
      paint();
    }
    if (m.ev === 'slab-error') {
      state.playing = false;
      slabNotice = { kind: 'error', text: `数值分片载入失败（${m.message || '网络异常'}）` };
      paint();
    }
    if (m.ev === 'end' && m.n === cur) {
      state.playing = false;
      paint();
    }
    if (m.ev === 'follow') followBtn.classList.toggle('on', m.on);
  }

  scroll.addEventListener(
    'click',
    (e) => {
      const b = e.target.closest('[data-play],[data-show],[data-cycle],.seg .hd,.beats li,#map .box,#map .kind,.row');
      if (!b) return;
      if (b.dataset.cycle) {
        select(38, { scrollTo: false });
        const s38 = built.get(38);
        seekOrQueue(38, durationOf(s38) - s38.beats.at(-1).dur, { play: true });
        return;
      }
      if (b.dataset.play) return select(+b.dataset.play, { play: true, scrollTo: false });
      if (b.dataset.show) return select(+b.dataset.show, { scrollTo: false });
      if (b.matches('.beats li')) {
        const n = +b.closest('.seg').dataset.n;
        const s = built.get(n);
        if (cur !== n) select(n, { scrollTo: false });
        const t = s.beats.slice(0, +b.dataset.i).reduce((a, x) => a + x.dur, 0);
        seekOrQueue(n, t);
        return;
      }
      if (b.matches('#map .box, #map .kind')) return select(+b.dataset.n, { play: true });
      if (b.matches('.row')) return select(+b.dataset.n);
      select(+b.closest('.seg').dataset.n, { play: true, scrollTo: false });
    },
    { signal },
  );

  playBtn.addEventListener(
    'click',
    () => {
      if (!cur) return select(order[0], { play: true });
      if (!ready) {
        state.playing = !state.playing;
        queued = { n: cur, play: state.playing, t: state.t };
        paint();
        return;
      }
      if (state.playing) {
        slabNotice = null;
        state.playing = false;
        send({ cmd: 'pause' });
        paint();
      } else {
        send({ cmd: 'play', n: cur });
      }
    },
    { signal },
  );
  $('#again')?.addEventListener('click', () => { if (cur) seekOrQueue(cur, 0, { play: true }); }, { signal });
  const seekAtClientX = (clientX, opts) => {
    if (!cur) return;
    const r = progEl.getBoundingClientRect();
    seekOrQueue(cur, Math.max(0, Math.min(1, (clientX - r.left) / Math.max(1, r.width))) * state.dur, opts);
  };
  let scrubbing = false;
  let scrubWasPlaying = false;
  let suppressProgClick = false;
  progEl.addEventListener('click', (e) => { if (suppressProgClick) { suppressProgClick = false; return; } seekAtClientX(e.clientX); }, { signal });
  progEl.addEventListener('pointerdown', (e) => { if (!cur) return; scrubbing = true; scrubWasPlaying = state.playing; suppressProgClick = true; progEl.setPointerCapture?.(e.pointerId); seekAtClientX(e.clientX); }, { signal });
  progEl.addEventListener('pointermove', (e) => { if (scrubbing) seekAtClientX(e.clientX); }, { signal });
  const endScrub = (e) => { if (!scrubbing) return; scrubbing = false; seekAtClientX(e.clientX, { play: scrubWasPlaying }); window.setTimeout(() => { suppressProgClick = false; }, 0); };
  progEl.addEventListener('pointerup', endScrub, { signal });
  progEl.addEventListener('pointercancel', () => { scrubbing = false; scrubWasPlaying = false; suppressProgClick = false; }, { signal });

  for (const b of bar.querySelectorAll('.speed')) {
    b.addEventListener('click', () => {
      curSpeed = +b.dataset.v;
      for (const x of bar.querySelectorAll('.speed')) x.classList.toggle('on', x === b);
      if (ready) send({ cmd: 'speed', v: curSpeed });
    }, { signal });
  }
  followBtn.addEventListener('click', (e) => {
    const on = !e.currentTarget.classList.contains('on');
    e.currentTarget.classList.toggle('on', on);
    if (ready) send({ cmd: 'follow', on });
  }, { signal });
  $('#whole')?.addEventListener('click', () => {
    cur = null;
    queued = null;
    state = { t: 0, dur: 1, beat: 0, playing: false };
    for (const el of $$('.seg.cur, #map .cur')) el.classList.remove('cur');
    fillPanel(-1);
    notifyState(null);
    if (ready) send({ cmd: 'whole' });
    paint();
  }, { signal });
  const nextOf = (n) => order[order.indexOf(n) + 1];
  $('#next')?.addEventListener('click', () => {
    const n = cur ? nextOf(cur) : order[0];
    if (n) select(n, { play: true });
    else sayEl.textContent = '本章 40 段结束。可以从地图回看任意组件，或重播第 40 段回顾下一轮。';
  }, { signal });
  $('#skip')?.addEventListener('click', () => {
    const n = cur ? nextOf(cur) : order[0];
    if (n) select(n);
    else sayEl.textContent = '本章结束：40 段均可回看。';
  }, { signal });
  window.addEventListener('keydown', (e) => {
    if (disposed || !host.isConnected) return;
    const target = e.composedPath?.()[0] || e.target;
    if (target instanceof HTMLElement && target.closest('input, textarea, select')) return;
    if (e.code === 'Space') {
      e.preventDefault();
      playBtn.click();
    }
  }, { signal });

  const entry = Number(params.get('segment'));
  const initialSegment = built.has(entry) ? entry : null;
  if (initialSegment !== null) select(initialSegment, { play: true });
  paint();

  const demoBaseUrl = resolvePublicUrl(baseUrl, 'experiences/glm-flow/master/demo/continuous/');
  (stageModelPromise || import('./stage-model.js')).then(({ mountGlmModelStage }) => {
    if (disposed) return;
    stageCtrl = mountGlmModelStage({
      stageEl,
      cfg,
      embed: true,
      theme: getTheme(),
      demoBaseUrl,
      initialSegment,
      preloadedChain,
      onPlayerEvent: handlePlayerEvent,
      onFirstFrame: onReady,
    });
  });

  return {
    setSegment(nextSeg) {
      if (disposed) return false;
      if (nextSeg === null || nextSeg === undefined) {
        if (cur === null) return true;
        $('#whole')?.click();
        return true;
      }
      if (!built.has(nextSeg)) return true;
      if (cur === nextSeg) return true;
      select(nextSeg, { play: true, scrollTo: true });
      return true;
    },
    setTheme(nextTheme) {
      stageCtrl?.setTheme(nextTheme);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      ac.abort();
      stageCtrl?.dispose();
      stageCtrl = null;
      rootEl.innerHTML = '';
    },
  };
}

export async function mountGlmExperience(host, opts = {}) {
  const params = opts.params instanceof URLSearchParams ? opts.params : new URLSearchParams();
  const rawView = opts.viewId;
  const viewId = ['play', 'model', 'layer', 'arch'].includes(rawView) ? rawView : 'play';
  let currentTheme = opts.theme === 'basalt' ? 'basalt' : 'porcelain';

  const mountAc = new AbortController();
  let disposed = false;
  let readyFired = false;
  let activeCtrl = null;
  let bootSeq = 0;

  const notifyReady = () => {
    if (disposed || readyFired) return;
    readyFired = true;
    opts.onReady?.();
  };

  // Overlap official-config.json with the initial view's ESM module imports to collapse serial hops.
  // Attach no-op `.catch(() => {})` observers immediately so early unmounts/config failures never trigger unhandled rejections.
  const quietPreload = (p) => {
    p.catch(() => {});
    return p;
  };
  const initialPlayModulesPromise =
    viewId === 'play'
      ? quietPreload(Promise.all([import('./segments.js'), import('./arch-draw.js'), import('./stage-model.js')]))
      : null;
  const initialModelModPromise = viewId === 'model' ? quietPreload(import('./stage-model.js')) : null;
  const initialLayerModPromise = viewId === 'layer' ? quietPreload(import('./stage-layer.js')) : null;
  const initialArchModPromise = viewId === 'arch' ? quietPreload(import('./arch-view.js')) : null;

  const fullCfg = await loadFullConfig(opts.baseUrl, opts.preloaded?.glmConfig);
  if (disposed || !host.isConnected) {
    return { setTheme() {}, dispose() {} };
  }
  const cfg = fullCfg.text_config;

  const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
  const styleEl = document.createElement('style');
  styleEl.textContent = SHARED_THEME_CSS + STAGE_CSS + CHAPTER_CSS + ARCH_CSS + BASALT_CSS;
  const glmRoot = document.createElement('div');
  glmRoot.className = 'glm-root';
  glmRoot.dataset.site = 'true';
  glmRoot.dataset.theme = currentTheme;
  glmRoot.dataset.view = viewId;
  glmRoot.style.colorScheme = currentTheme === 'basalt' ? 'dark' : 'light';
  if (params.get('inline') === '1') glmRoot.dataset.inline = '';
  shadow.append(styleEl, glmRoot);

  function unmountActive() {
    bootSeq += 1;
    if (activeCtrl) {
      activeCtrl.dispose();
      activeCtrl = null;
    }
  }

  function bootModel(state, modPromise = null) {
    unmountActive();
    const seq = bootSeq;
    glmRoot.innerHTML = '<div id="stage"></div>';
    const stageEl = glmRoot.querySelector('#stage');
    (modPromise || import('./stage-model.js')).then(({ mountGlmModelStage }) => {
      if (disposed || seq !== bootSeq || !stageEl) return;
      activeCtrl = mountGlmModelStage({
        stageEl,
        cfg,
        embed: false,
        subView: state.subView,
        vocab: state.vocab,
        layerIdx: state.layerIdx,
        theme: currentTheme,
        onSubViewChange: (next) => bootModel(next),
        onNavigate: opts.onNavigate,
        onFirstFrame: notifyReady,
      });
    });
  }

  let activeLayerIdx = null;
  let queuedSegment = undefined;
  let queuedLayer = undefined;

  function bootPlay() {
    unmountActive();
    const seq = bootSeq;
    (
      initialPlayModulesPromise ||
      Promise.all([import('./segments.js'), import('./arch-draw.js'), import('./stage-model.js')])
    ).then(([segmentsMod, archDrawMod, stageModelMod]) => {
      if (disposed || seq !== bootSeq) return;
      activeCtrl = mountPlayView({
        host,
        rootEl: glmRoot,
        cfg,
        getTheme: () => currentTheme,
        params,
        baseUrl: opts.baseUrl,
        onReady: notifyReady,
        segmentsMod,
        archDrawMod,
        stageModelPromise: Promise.resolve(stageModelMod),
        preloadedChain: opts.preloaded?.glmChain,
      });
      if (queuedSegment !== undefined) {
        const seg = queuedSegment;
        queuedSegment = undefined;
        activeCtrl?.setSegment?.(seg);
      }
    });
  }

  function bootLayer(state, modPromise = null) {
    unmountActive();
    activeLayerIdx = state.layerIdx;
    const seq = bootSeq;
    glmRoot.innerHTML = '<div id="stage"></div>';
    const stageEl = glmRoot.querySelector('#stage');
    (modPromise || import('./stage-layer.js')).then(({ mountGlmLayerStage }) => {
      if (disposed || seq !== bootSeq || !stageEl) return;
      activeCtrl = mountGlmLayerStage({
        stageEl,
        cfg,
        layerIdx: state.layerIdx,
        subView: state.subView,
        theme: currentTheme,
        onSubViewChange: (next) => {
          host.dispatchEvent(new CustomEvent('experience:state', { detail: { viewId: 'layer', layer: next.layerIdx } }));
          bootLayer(next);
        },
        onNavigate: opts.onNavigate,
        onFirstFrame: notifyReady,
      });
      if (queuedLayer !== undefined && queuedLayer !== activeLayerIdx) {
        const target = queuedLayer;
        queuedLayer = undefined;
        bootLayer({ layerIdx: target, subView: 'layer' });
      }
    });
  }

  function bootArch() {
    unmountActive();
    const seq = bootSeq;
    (initialArchModPromise || import('./arch-view.js')).then(({ mountGlmArchView }) => {
      if (disposed || seq !== bootSeq) return;
      activeCtrl = mountGlmArchView({
        rootEl: glmRoot,
        themeEl: glmRoot,
        fullCfg,
        theme: currentTheme,
        onNavigate: opts.onNavigate,
        onReady: notifyReady,
      });
    });
  }

  if (viewId === 'arch') {
    bootArch();
  } else if (viewId === 'model') {
    const rawLayer = params.get('layer');
    bootModel(
      {
        subView: params.get('subview') || 'whole',
        vocab: params.get('vocab') || 'elide',
        layerIdx: rawLayer !== null && /^\d+$/.test(rawLayer) ? Number(rawLayer) : 3,
      },
      initialModelModPromise,
    );
  } else if (viewId === 'layer') {
    const rawLayer = params.get('layer');
    bootLayer(
      {
        layerIdx: rawLayer !== null && /^\d+$/.test(rawLayer) ? Number(rawLayer) : 0,
        subView: params.get('subview') || 'layer',
      },
      initialLayerModPromise,
    );
  } else {
    bootPlay();
  }

  const applyTheme = (nextTheme) => {
    if (disposed) return;
    const normalized = nextTheme === 'basalt' ? 'basalt' : 'porcelain';
    if (normalized === currentTheme) return;
    currentTheme = normalized;
    glmRoot.dataset.theme = currentTheme;
    glmRoot.style.colorScheme = currentTheme === 'basalt' ? 'dark' : 'light';
    activeCtrl?.setTheme?.(currentTheme);
  };

  const syncFromHostTheme = () => {
    const attr = typeof document !== 'undefined' ? document.documentElement?.dataset?.theme : undefined;
    if (attr === 'basalt' || attr === 'porcelain') applyTheme(attr);
  };
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('infer-theme-change', syncFromHostTheme, { signal: mountAc.signal });
  }
  let themeObserver = null;
  if (typeof MutationObserver === 'function' && typeof document !== 'undefined' && document.documentElement) {
    themeObserver = new MutationObserver(syncFromHostTheme);
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  }

  return {
    setSegment(nextSeg) {
      if (disposed || viewId !== 'play') return false;
      if (activeCtrl?.setSegment) return activeCtrl.setSegment(nextSeg);
      queuedSegment = nextSeg;
      return true;
    },
    setLayer(nextLayer) {
      if (disposed || viewId !== 'layer') return false;
      if (!Number.isInteger(nextLayer)) return false;
      if (activeLayerIdx === nextLayer) {
        queuedLayer = undefined;
        return true;
      }
      if (activeCtrl) {
        bootLayer({ layerIdx: nextLayer, subView: 'layer' });
      } else {
        queuedLayer = nextLayer;
      }
      return true;
    },
    setTheme: applyTheme,
    dispose() {
      if (disposed) return;
      disposed = true;
      themeObserver?.disconnect();
      themeObserver = null;
      mountAc.abort();
      unmountActive();
      styleEl.remove();
      glmRoot.remove();
    },
  };
}
