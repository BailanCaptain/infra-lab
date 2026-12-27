// Page helpers shared by the one-layer page and the 45-layer page (prototype, 2026-09-23): HTML labels re-projected
// through the camera on every change, and a camera fit that puts a box into the free band between the title and the
// legend strip. Strict 4-step Read -> Project -> Write frame phase avoids per-frame forced synchronous DOM reflow.
import * as THREE from 'three';

const DEFAULT_HIDE_IDS = ['title', 'legend', 'views', 'hint', 'dotcard', 'dotpill', 'dotsentence', 'bar'];

export function makeView({ host, W: initW, H: initH, camera, controls }) {
  let W = initW, H = initH, cachedMode = '';
  const V = (x, y, z) => new THREE.Vector3(x, y, z), labels = [], _q = new THREE.Vector3(), _c = new THREE.Vector3();

  function anchorOf(cl, far) {
    if (far && cl.contains('out-head')) return [-1, 0, 0, 3];
    const ax = cl.contains('rr') || cl.contains('tr') || cl.contains('br') ? -1 : cl.contains('r') || cl.contains('tl') || cl.contains('bl') ? 0 : -.5;
    const ay = cl.contains('t') || cl.contains('tl') || cl.contains('tr') ? -1 : cl.contains('b') || cl.contains('bl') || cl.contains('br') ? 0 : -.5;
    return [ax, ay, 0, cl.contains('stag') ? -17 : 0];
  }

  function label(html, p, cls = 'c', nudge = false) {
    const el = document.createElement('div');
    el.className = 'l ' + cls;
    el.style.left = '0';
    el.style.top = '0';
    el.innerHTML = html;
    host.append(el);
    const entry = {
      el,
      p,
      nudge,
      w: -1,
      h: -1,
      textKey: '',
      cls: '',
      childCount: -1,
      sx: 0,
      sy: 0,
      tx: 0,
      ty: 0,
      vis: false,
      rect: null,
      _tr: '',
    };
    labels.push(entry);
    return el;
  }

  const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

  function invalidate() {
    for (let i = 0; i < labels.length; i++) {
      labels[i].w = -1;
      labels[i].h = -1;
    }
  }

  function syncModeKey() {
    const cl = host.classList;
    const dpr = typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1;
    const key = `${W}x${H}@${dpr}:${cl.contains('far') ? 1 : 0}:${cl.contains('ultrafar') ? 1 : 0}:${cl.contains('compact-in') ? 1 : 0}:${cl.contains('short') ? 1 : 0}:${cl.contains('micro') ? 1 : 0}`;
    if (key !== cachedMode) {
      cachedMode = key;
      invalidate();
    }
  }

  function isCssSuppressed(el, inseg, far, ultrafar, compactIn) {
    const cl = el.classList;
    if (cl.contains('off') || cl.contains('narrow')) return true;
    if (inseg && !cl.contains('seg') && el.dataset.elidedActive !== '1') return true;
    if (far && (cl.contains('minor') || cl.contains('layer-mid') || cl.contains('inner'))) return true;
    if (ultrafar && cl.contains('layer-col-mid')) return true;
    if (compactIn && cl.contains('in-micro')) return true;
    return false;
  }

  const queryById = id => {
    const r = host?.getRootNode?.();
    return r && typeof r.getElementById === 'function' ? r.getElementById(id) : document.getElementById(id);
  };
  const visRect = el => {
    if (!el || el.hidden || el.style.display === 'none') return null;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? r : null;
  };
  const overUI = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  const overStage = (r, hr) => r && r.right > hr.left + 4 && r.left < hr.right - 4 && r.bottom > hr.top + 4 && r.top < hr.bottom - 4;

  /**
   * Pure Read Phase helper: batch-reads `host` rect and all visible HUD element rects
   * BEFORE any DOM style mutations occur in the current frame.
   */
  function snapshotUIRects(ids = DEFAULT_HIDE_IDS) {
    const hr = host.getBoundingClientRect();
    const boxes = [];
    const byId = Object.create(null);
    const rawById = Object.create(null);
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      const r = visRect(queryById(id));
      if (!r || !overStage(r, hr)) continue;
      const rawBox = {
        left: r.left - hr.left,
        right: r.right - hr.left,
        top: r.top - hr.top,
        bottom: r.bottom - hr.top,
      };
      rawById[id] = rawBox;
      const pad = id === 'bar' ? 6 : 0;
      const box = {
        left: rawBox.left - pad,
        right: rawBox.right + pad,
        top: rawBox.top - pad,
        bottom: rawBox.bottom + pad,
      };
      boxes.push(box);
      byId[id] = box;
    }
    return { hr, boxes, byId, rawById };
  }

  /**
   * Unified 4-step Read -> Project -> Solve -> Write label layout pass.
   * Steady-state 60fps frames execute zero read-after-write DOM reflows.
   */
  function frameLabels({
    hideIds = null,
    preReadUI = null,
    extraUiBoxes = null,
    round = false,
    postLayout = null,
  } = {}) {
    // Step 1: Invalidate by content string key + host mode + DPR (never html.length!).
    syncModeKey();
    camera.updateMatrixWorld();
    const cl = host.classList;
    const inseg = cl.contains('inseg');
    const far = cl.contains('far');
    const ultrafar = cl.contains('ultrafar');
    const compactIn = cl.contains('compact-in');

    // Step 2: Batch ALL DOM reads BEFORE ANY DOM style writes.
    const uiSnapshot = preReadUI || (hideIds ? snapshotUIRects(hideIds) : null);
    const active = [];
    const needMeasureHidden = [];

    for (let i = 0; i < labels.length; i++) {
      const l = labels[i], el = l.el;
      l.vis = false;
      l.rect = null;
      if (isCssSuppressed(el, inseg, far, ultrafar, compactIn)) continue;
      _q.copy(l.p).project(camera);
      if (_q.z > 1 || Math.abs(_q.x) > 1.2 || Math.abs(_q.y) > 1.2) continue;
      l.sx = (_q.x + 1) * W * .5;
      l.sy = (1 - _q.y) * H * .5;
      active.push(l);

      const textKey = el.textContent ?? '';
      const cls = el.className;
      const childCount = el.childElementCount;
      if (l.w < 0 || l.textKey !== textKey || l.cls !== cls || l.childCount !== childCount) {
        if (el.style.display === 'none') {
          needMeasureHidden.push({ l, textKey, cls, childCount });
        } else {
          l.w = el.offsetWidth;
          l.h = el.offsetHeight;
          l.textKey = textKey;
          l.cls = cls;
          l.childCount = childCount;
        }
      }
    }

    // Rare cold path (first appearance / text change while hidden): batch-reveal, then batch-read once.
    if (needMeasureHidden.length > 0) {
      for (let i = 0; i < needMeasureHidden.length; i++) {
        const el = needMeasureHidden[i].l.el;
        el.style.visibility = 'hidden';
        el.style.display = '';
      }
      for (let i = 0; i < needMeasureHidden.length; i++) {
        const item = needMeasureHidden[i];
        item.l.w = item.l.el.offsetWidth;
        item.l.h = item.l.el.offsetHeight;
        item.l.textKey = item.textKey;
        item.l.cls = item.cls;
        item.l.childCount = item.childCount;
      }
    }

    // Step 3: Project 3D & solve 2D AABB collisions + UI occlusion in 100% pure JS.
    const taken = [], nudged = [], gaps = [];
    const clampX = r => {
      if (r.right - r.left > W - 10) return 0;
      return r.left < 5 ? 5 - r.left : r.right > W - 5 ? (W - 5) - r.right : 0;
    };
    for (let i = 0; i < active.length; i++) {
      const l = active[i];
      if (l.w <= 0 || l.h <= 0) continue;
      const [ax, ay, ox, oy] = anchorOf(l.el.classList, far);
      const left = l.sx + ax * l.w + ox, top = l.sy + ay * l.h + oy;
      l.rect = { left, right: left + l.w, top, bottom: top + l.h, _elided: l.el.classList.contains('elided-gap') };
      if (l.nudge) nudged.push(l);
      else if (l.rect._elided) gaps.push(l);
      else {
        const rawDx = !inseg ? clampX(l.rect) : 0;
        const cand = rawDx ? { left: l.rect.left + rawDx, right: l.rect.right + rawDx, top: l.rect.top, bottom: l.rect.bottom } : null;
        const dx = cand && !taken.some(t => hit(cand, t)) ? rawDx : 0;
        if (dx) { l.rect.left += dx; l.rect.right += dx; }
        l.tx = l.sx + dx;
        l.ty = l.sy;
        l.vis = true;
        taken.push(l.rect);
      }
    }
    for (let i = 0; i < gaps.length; i++) {
      const l = gaps[i];
      const force = l.el.dataset.elidedActive === '1';
      if (taken.some(t => hit(l.rect, t) && (!force || t._elided))) {
        l.rect = null;
        continue;
      }
      l.tx = l.sx;
      l.ty = l.sy;
      l.vis = true;
      taken.push(l.rect);
    }

    nudged.sort((a, b) => a.rect.top - b.rect.top);
    const at = (r, dx, dy) => ({ left: r.left + dx, right: r.right + dx, top: r.top + dy, bottom: r.bottom + dy });
    const clear = (r, dx, dy) => !taken.some(t => hit(at(r, dx, dy), t));
    const step = (r, dx, up) => {
      let dy = 0;
      for (let k = 0; k < 12 && !clear(r, dx, dy); k++) {
        const o = taken.find(t => hit(at(r, dx, dy), t));
        dy = up ? o.top - r.bottom - 3 : o.bottom - r.top + 3;
        if (Math.abs(dy) > 48) return null;
      }
      return clear(r, dx, dy) ? dy : null;
    };
    for (let i = 0; i < nudged.length; i++) {
      const l = nudged[i], r = l.rect, clL = l.el.classList;
      const dx = !inseg ? clampX(r) : 0;
      const up = clL.contains('t') || clL.contains('tl') || clL.contains('tr');
      let dy = step(r, dx, up);
      if (dy === null) dy = step(r, dx, !up);
      if (dy === null) { l.rect = null; continue; }
      const nr = (dx || dy) ? at(r, dx, dy) : r;
      l.rect = nr;
      l.tx = l.sx + dx;
      l.ty = l.sy + dy;
      l.vis = true;
      taken.push(nr);
    }

    if (postLayout) postLayout(labels);

    const uiBoxes = uiSnapshot ? uiSnapshot.boxes : null;
    if ((uiBoxes && uiBoxes.length > 0) || (extraUiBoxes && extraUiBoxes.length > 0) || hideIds) {
      for (let i = 0; i < labels.length; i++) {
        const l = labels[i];
        if (!l.vis || !l.rect) continue;
        const r = l.rect;
        const edgeCut = r.left < 1 || r.right > W - 1 || r.top < 1 || r.bottom > H - 1;
        const hitBase = uiBoxes ? uiBoxes.some(u => overUI(r, u)) : false;
        const hitExtra = extraUiBoxes ? extraUiBoxes.some(u => overUI(r, u)) : false;
        if (edgeCut || hitBase || hitExtra) {
          l.vis = false;
          l.rect = null;
        }
      }
    }

    // Step 4: Batch ALL DOM style writes in one pass (diff-guarded to avoid redundant mutations).
    for (let i = 0; i < labels.length; i++) {
      const l = labels[i], el = l.el;
      if (!l.vis) {
        if (el.style.display !== 'none') el.style.display = 'none';
        if (el.style.visibility === 'hidden') el.style.visibility = '';
        continue;
      }
      const tx = round ? Math.round(l.tx) : l.tx;
      const ty = round ? Math.round(l.ty) : l.ty;
      const tr = `${tx}px ${ty}px`;
      if (l._tr !== tr) {
        el.style.translate = tr;
        l._tr = tr;
      }
      if (el.style.display === 'none') el.style.display = '';
      if (el.style.visibility === 'hidden') el.style.visibility = '';
    }
  }

  function place() {
    frameLabels();
  }

  /** Pure-JS occlusion pass against already-known stage-relative UI boxes (zero DOM reads). */
  function hideUnderBoxes(boxes) {
    if (!boxes || boxes.length === 0) return;
    for (let i = 0; i < labels.length; i++) {
      const l = labels[i];
      if (!l.vis || !l.rect) continue;
      const r = l.rect;
      if (boxes.some(u => overUI(r, u))) {
        l.vis = false;
        l.rect = null;
        if (l.el.style.display !== 'none') l.el.style.display = 'none';
      }
    }
  }

  function hideUnderUI(ids = DEFAULT_HIDE_IDS) {
    const { boxes } = snapshotUIRects(ids);
    for (let i = 0; i < labels.length; i++) {
      const l = labels[i];
      if (!l.vis || !l.rect) continue;
      const r = l.rect, edgeCut = r.left < 1 || r.right > W - 1 || r.top < 1 || r.bottom > H - 1;
      if (edgeCut || boxes.some(u => overUI(r, u))) {
        l.el.style.display = 'none';
        l.vis = false;
        l.rect = null;
      }
    }
  }

  let lastFit = null, shrink = 1;
  const topBand = () => {
    const hr = host.getBoundingClientRect(), tr = visRect(queryById('title')), vr = W <= 920 ? visRect(queryById('views')) : null;
    return Math.max(tr ? tr.bottom - hr.top : 0, vr ? vr.bottom - hr.top : 0);
  };
  function fit(box, dir, margin = .9, shift = [0, 0], own = false, zoom = 1) {
    if (!own) lastFit = [box, dir, margin, shift];
    if (!(W > 0 && H > 0) || !box) return;
    const sh = Math.max(.08, (own ? 1 : shrink) * zoom);
    const hr = host.getBoundingClientRect(), t0 = topBand();
    const lgrRaw = visRect(queryById('legend')), lgr = overStage(lgrRaw, hr) ? lgrRaw : null;
    const barRaw = visRect(queryById('bar')), bar = overStage(barRaw, hr) ? barRaw : null;
    let top = t0 > 0 ? t0 + 6 : 0;
    let bot = Math.min(lgr ? lgr.top - hr.top - 6 : H, bar ? bar.top - hr.top - 12 : H);
    if (!(bot - top >= Math.max(24, H * .18))) {
      top = Math.max(0, Math.min(top, H * .28));
      bot = Math.min(H, Math.max(bot, top + Math.max(24, H * .44)));
    }
    const cy = 1 - (top + bot) / H, hy = Math.max(.18, (bot - top) / H), sy = cy + shift[1] * hy;
    const mx = Math.max(.08, (margin - Math.abs(shift[0])) * sh), my = Math.max(.08, (.94 - Math.abs(shift[1])) * hy * sh);
    const c = V((box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2, (box.z0 + box.z1) / 2), corners = [];
    for (const x of [box.x0, box.x1]) for (const y of [box.y0, box.y1]) for (const z of [box.z0, box.z1]) corners.push(V(x, y, z));
    const n = dir.clone().normalize();
    let d = Math.max(1, Math.max(box.x1 - box.x0, box.y1 - box.y0, box.z1 - box.z0) * 2);
    for (let i = 0; i < 16; i++) {
      camera.position.copy(c).addScaledVector(n, d); camera.lookAt(c); camera.updateMatrixWorld(true);
      const qc = _c.copy(c).project(camera); let m = 0;
      for (const p of corners) { const q = _q.copy(p).project(camera); m = Math.max(m, Math.abs(q.x - qc.x) / mx, Math.abs(q.y - qc.y) / my); }
      if (!Number.isFinite(m) || m <= 0 || Math.abs(m - 1) < 1e-4) break;
      d = Math.max(1e-2, d * m);
    }
    camera.position.copy(c).addScaledVector(n, d); camera.lookAt(c); camera.updateMatrixWorld(true);
    const q = _c.copy(c).project(camera), back = V(shift[0] - q.x, sy - q.y, q.z).unproject(camera).sub(c);
    if ([back.x, back.y, back.z].every(Number.isFinite)) {
      camera.position.sub(back); controls.target.copy(c).sub(back);
    } else {
      controls.target.copy(c);
    }
    camera.lookAt(controls.target); controls.update();
  }

  function settle(mine = () => true, afterFit = null) {
    if (!lastFit || !(W > 0 && H > 0)) return;
    shrink = 1; fit(...lastFit); if (afterFit) afterFit();
    const hr = host.getBoundingClientRect(), lgr = visRect(queryById('legend'));
    for (let k = 0; k < 24; k++) {
      place();
      const t = topBand(), g = lgr ? lgr.top - hr.top : H;
      if (g - t < 32) break;
      if (!labels.some(l => {
        if (!l.vis || !l.rect || !mine(l)) return false;
        const r = l.rect;
        return r.top < t + 4 || r.bottom > g - 4 || r.left < 4 || r.right > W - 4;
      })) break;
      shrink *= .94; fit(...lastFit); if (afterFit) afterFit();
    }
  }

  function resize(newW, newH) {
    if (newW > 0 && newH > 0) { W = newW; H = newH; invalidate(); }
  }
  const title = (h, sub) => { const el = document.createElement('div'); el.id = 'title'; el.innerHTML = h + (sub ? `<i>${sub}</i>` : ''); host.append(el); };
  return { V, label, labels, place, frameLabels, snapshotUIRects, hideUnderUI, hideUnderBoxes, fit, settle, title, resize, invalidate };
}
