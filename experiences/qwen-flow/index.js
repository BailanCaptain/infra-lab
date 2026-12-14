// Native Vite-bundled Open ShadowRoot entry for Qwen3-8B / Qwen3-30B-A3B (play / model / layer / arch).
import { renderQwenArch } from './qwen-arch.js';
import {
  QWEN_MODELS,
  QWEN_PARTS,
  QWEN_SEGMENTS,
  TOTAL_DURATION,
  getQwenVariant,
  resolveTimelineAt,
  segComp,
  segDuration,
  segShortTitle,
} from './qwen-spec.js';

const QWEN_BASE_CSS = `
:host{display:block;width:100%;height:100%;overflow:hidden}
*,*::before,*::after{box-sizing:border-box}
.qwen-root{
  --bg-canvas:#F7F6F2;
  --bg-sheet:#FCFBF9;
  --bg-recess:#EFECE6;
  --bg-elevated:#FFFFFF;
  --hairline:rgba(17,19,21,0.09);
  --hairline-strong:rgba(17,19,21,0.18);
  --ink-primary:#111315;
  --ink-secondary:#4E555E;
  --ink-tertiary:#848C96;
  --ink-inverse:#FCFBF9;
  --btn-primary-bg:#141619;--btn-primary-hover:#262A30;--btn-primary-ink:#FCFBF9;--btn-primary-border:#141619;--btn-primary-shadow:0 1px 2px rgba(17,19,21,0.14);
  --signal:#E04F26;
  --ch-token:#0B877D;
  --ch-token-wash:#E6F5F3;
  --ch-weight:#C07A10;
  --ch-weight-wash:#FDF4E3;
  --ch-kv:#3658D8;
  --ch-kv-wash:#EBEEF9;
  --ch-comm:#8F3AB8;
  --ch-comm-wash:#F5ECFA;
  --muted:var(--ink-tertiary);
  --mono:var(--font-mono,var(--journey-font-mono,"IBM Plex Mono","Noto Sans SC",ui-monospace,monospace));
  --sans:var(--font-sans,var(--journey-font-sans,"IBM Plex Sans","Noto Sans SC","PingFang SC",system-ui,sans-serif));
  --arch-bg:#F7F6F2;
  --arch-surface:#FCFBF9;
  --arch-header-bg:#F7F6F2;
  --arch-sunken:#EFECE6;
  --arch-line:#E2E0DA;
  --arch-line-strong:#CAC7BE;
  --arch-ink:#111315;
  --arch-ink-2:#4E555E;
  --arch-muted:#848C96;
  --arch-arrow:#4E555E;
  --arch-highlight:#E04F26;
  --arch-neutral:#46544f;--arch-neutral-mid:#aeb8b3;--arch-neutral-soft:#f2f4f2;--arch-neutral-wash:#f7f8f6;--arch-neutral-ink:#222c28;
  --arch-embed:#4d6778;--arch-embed-mid:#9cb0bd;--arch-embed-soft:#edf2f5;--arch-embed-wash:#f5f8fa;--arch-embed-ink:#253844;
  --arch-resid:#6f5e76;--arch-resid-rail:#8d7b94;--arch-resid-mid:#b6a8bc;--arch-resid-soft:#f2eef4;--arch-resid-wash:#f8f6f9;--arch-resid-ink:#3c3042;
  --arch-norm:#787262;--arch-norm-mid:#beb8a8;--arch-norm-soft:#f3f1ec;--arch-norm-wash:#f9f8f5;--arch-norm-ink:#3e3a30;
  --arch-attn:#3658D8;--arch-attn-mid:#9aaac2;--arch-attn-soft:#EBEEF9;--arch-attn-wash:#F4F6FC;--arch-attn-ink:#20378F;
  --arch-dense:#556e4e;--arch-dense-mid:#a1b69b;--arch-dense-soft:#edf2eb;--arch-dense-wash:#f6f9f5;--arch-dense-ink:#2b3c27;
  --arch-router:#8c5650;--arch-router-mid:#c49c97;--arch-router-soft:#f6eceb;--arch-router-wash:#fbf6f5;--arch-router-ink:#4d2925;
  --arch-expert:#C07A10;--arch-expert-mid:#bfa989;--arch-expert-soft:#FDF4E3;--arch-expert-wash:#FEF9F0;--arch-expert-ink:#7A4B06;
  --arch-cache:#566370;--arch-cache-mid:#9aa5b1;--arch-cache-soft:#edf0f3;--arch-cache-wash:#f5f7f9;--arch-cache-ink:#29323b;
  position:relative;margin:0;width:100%;height:100%;background:var(--bg-canvas);color:var(--ink-primary);font-family:var(--sans);overflow:hidden;-webkit-font-smoothing:antialiased
}
.qwen-root button{font-family:var(--sans)}
.qwen-root code,.qwen-root kbd{font-family:var(--mono);font-variant-ligatures:none}
#root{width:100%;height:100%;position:relative}
#app{display:grid;grid-template-columns:minmax(360px,min(36%,456px)) 1fr;width:100%;height:100%}
#app.solo{grid-template-columns:1fr;grid-template-rows:1fr}
#left{display:flex;flex-direction:column;min-height:0;border-right:1px solid var(--hairline-strong);background:var(--bg-sheet)}
#scroll{position:relative;flex:1;overflow-y:auto;padding:16px 18px 36px}
#right,#solo-stage{position:relative;min-width:0;min-height:0;width:100%;height:100%;overflow:hidden;background:var(--bg-canvas)}
#stage{position:relative;width:100%;height:100%;overflow:hidden;background:var(--bg-canvas)}
#stage canvas{position:absolute;inset:0;display:block;width:100%;height:100%}

.kicker{font:600 10.5px var(--mono);font-variant-ligatures:none;color:var(--signal);letter-spacing:.08em;text-transform:uppercase}
h1.head{font-size:18px;font-weight:650;margin:4px 0 6px;line-height:1.35;letter-spacing:-.01em;color:var(--ink-primary)}
p.sub{color:var(--ink-secondary);font-size:12.6px;line-height:1.58;margin:0 0 10px}
.var-bar{display:flex;flex-wrap:wrap;gap:5px;margin:0 0 12px}

/* Precision Blueprint Block Schematic ARCHITECTURE MAP (unified with GLM-5.3-Flash) */
#scroll::-webkit-scrollbar,#arch-root::-webkit-scrollbar,#legend::-webkit-scrollbar{width:5px;height:5px}
#scroll::-webkit-scrollbar-track,#arch-root::-webkit-scrollbar-track,#legend::-webkit-scrollbar-track{background:transparent}
#scroll::-webkit-scrollbar-thumb,#arch-root::-webkit-scrollbar-thumb,#legend::-webkit-scrollbar-thumb{background:var(--hairline-strong);border-radius:3px}
#scroll::-webkit-scrollbar-thumb:hover,#arch-root::-webkit-scrollbar-thumb:hover,#legend::-webkit-scrollbar-thumb:hover{background:var(--ink-tertiary)}
@supports not selector(::-webkit-scrollbar){#scroll,#arch-root,#legend{scrollbar-width:thin;scrollbar-color:var(--hairline-strong) transparent}}
#map{border:1px solid var(--hairline-strong);border-radius:8px;background:var(--bg-canvas);padding:10px 11px;margin-bottom:10px}
#map .mh{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:8px;gap:8px}
#map .mh b{font:600 10.8px var(--mono);letter-spacing:.05em;color:var(--ink-primary)}
#map .mh span{font:400 10px var(--mono);color:var(--ink-tertiary)}
.mrow{display:grid;align-items:center;gap:0;margin:5px 0}
.mrow-2{grid-template-columns:42px minmax(0,1fr) 12px minmax(0,1fr)}
.mrow-3{grid-template-columns:42px minmax(0,1fr) 10px minmax(0,1fr) 10px minmax(0,1fr)}
.mrow-4{grid-template-columns:42px minmax(0,1fr) 10px minmax(0,1fr) 10px minmax(0,1fr) 10px minmax(0,1fr)}
.mlab{font:500 10px var(--mono);color:var(--ink-tertiary);white-space:nowrap}
.mlab.is-cont{font-size:9.4px;opacity:.82}
.mlayer{border:1px dashed var(--hairline-strong);border-radius:6px;padding:7px 8px;margin:7px 0;background:var(--bg-recess)}
.mlayer .top{display:flex;align-items:center;justify-content:space-between;gap:5px;flex-wrap:nowrap;font-size:10.4px;color:var(--ink-tertiary);margin:0 0 6px}
.mlayer .top b{font:600 10.6px var(--mono);color:var(--ink-primary);white-space:nowrap;flex:none}
.mlayer .kinds{display:flex;align-items:center;gap:3px;flex-wrap:nowrap;min-width:0}
.arr{text-align:center;color:var(--ink-tertiary);font:400 10px var(--mono);user-select:none}
.mbox{
  --dot:var(--ink-tertiary);
  display:inline-flex;
  align-items:center;
  justify-content:center;
  gap:4px;
  min-width:0;
  min-height:27px;
  border:1px solid var(--hairline-strong);
  border-radius:4px;
  padding:3px 4px;
  font-size:10.6px;
  font-weight:500;
  letter-spacing:-.01em;
  color:var(--ink-primary);
  background:var(--bg-sheet);
  text-align:center;
  cursor:pointer;
  white-space:nowrap;
  overflow:hidden;
  text-overflow:ellipsis;
  transition:border-color 120ms ease,background 120ms ease,color 120ms ease,box-shadow 120ms ease
}
.mbox::before{content:"";width:5px;height:5px;border-radius:50%;flex:none;background:var(--dot);opacity:.88}
.mbox.kind{min-height:22px;padding:1.5px 6px;font:500 9.8px var(--mono);font-variant-numeric:tabular-nums;color:var(--ink-secondary);gap:4px}
.mbox[data-comp="embed"]{--dot:var(--ch-token)}
.mbox[data-comp="attn"]{--dot:var(--ch-kv)}
.mbox[data-comp="dense"],.mbox[data-comp="expert"],.mbox[data-comp="router"]{--dot:var(--ch-weight)}
.mbox[data-comp="resid"]{--dot:var(--ch-comm)}
.mbox[data-comp="norm"]{--dot:var(--ink-tertiary)}
.mbox[data-comp="layer"]{--dot:#52606d}
.mbox:hover{background:var(--bg-elevated);border-color:var(--ink-secondary);color:var(--ink-primary)}
.mbox.cur{border-color:var(--signal);background:var(--bg-elevated);color:var(--signal);font-weight:650;box-shadow:0 0 0 1px color-mix(in srgb,var(--signal) 28%,transparent)}
.mbox.cur::before{background:var(--signal);opacity:1}

.part{margin:18px 0 6px;padding-bottom:4px;border-bottom:1px solid var(--hairline);font-size:13px;font-weight:650;color:var(--ink-primary);display:flex;gap:7px;align-items:center;flex-wrap:wrap}
.part span{font:600 10.5px var(--mono);color:var(--ink-primary);background:var(--bg-recess);border:1px solid var(--hairline-strong);padding:1px 6px;border-radius:4px}
.seg{background:var(--bg-canvas);border:1px solid var(--hairline);border-radius:6px;padding:10px 12px;margin:7px 0;scroll-margin-top:10px;transition:border-color 140ms ease,background 140ms ease}
.seg:hover{border-color:var(--hairline-strong)}
.seg.cur{border-color:var(--signal);border-left:2.5px solid var(--signal);background:var(--bg-elevated)}
.seg .hd{display:flex;align-items:baseline;gap:8px;cursor:pointer}
.seg .n{font:700 11px var(--mono);font-variant-numeric:tabular-nums;color:var(--signal);flex:none;width:20px}
.seg .t{font-weight:650;font-size:13.5px;color:var(--ink-primary);flex:1}
.flow{display:flex;flex-wrap:wrap;align-items:center;gap:4px 5px;margin:7px 0 5px 28px;font-size:11px}
.flow span{background:var(--bg-recess);border:1px solid var(--hairline);border-radius:4px;padding:1.5px 6px;font-family:var(--mono);font-size:10.8px;font-variant-numeric:tabular-nums;font-variant-ligatures:none;color:var(--ink-secondary)}
.flow em{font-style:normal;color:var(--ink-tertiary)}
.seg p{font-size:12.6px;line-height:1.6;margin:6px 0 6px 28px;color:var(--ink-secondary)}
.beats{list-style:none;margin:7px 0 5px 28px;padding:0;counter-reset:b}
.beats li{counter-increment:b;font-size:11.8px;line-height:1.48;padding:3px 7px 3px 26px;position:relative;border-radius:4px;color:var(--ink-tertiary);cursor:pointer;transition:background 100ms ease,color 100ms ease}
.beats li:hover{background:var(--bg-recess);color:var(--ink-primary)}
.beats li::before{content:counter(b);position:absolute;left:5px;top:4px;width:16px;height:16px;border-radius:4px;border:1px solid var(--hairline-strong);font:600 9.8px/14px var(--mono);text-align:center}
.beats li.now{color:var(--ink-primary);background:var(--bg-recess);font-weight:600}
.beats li.now::before{background:var(--signal);border-color:var(--signal);color:#fff}
.go{display:flex;flex-wrap:wrap;gap:6px;margin:9px 0 0 28px}

/* Teenage-Engineering Cinema Transport Buttons & Scrubber (4px radii, zero 999px pills, zero green) */
.btn,.vbtn{
  height:27px;padding:0 9px;font-family:var(--mono);font-size:11px;font-weight:500;font-variant-numeric:tabular-nums;font-variant-ligatures:none;
  border:1px solid var(--hairline-strong);border-radius:4px;background:var(--bg-recess);color:var(--ink-secondary);cursor:pointer;
  display:inline-flex;align-items:center;justify-content:center;
  transition:border-color 120ms ease,background 120ms ease,color 120ms ease
}
.vbtn{height:25px;font-size:11px}
.btn:hover,.vbtn:hover{border-color:var(--ink-secondary);color:var(--ink-primary);background:var(--bg-elevated)}
.btn.on,.vbtn.on{border-color:var(--signal);color:var(--signal);background:var(--bg-elevated);font-weight:600}
.btn.primary{background:var(--btn-primary-bg);color:var(--btn-primary-ink);border-color:var(--btn-primary-border);box-shadow:var(--btn-primary-shadow);font-weight:600;padding:0 11px}
.btn.primary:hover{background:var(--btn-primary-hover);color:var(--btn-primary-ink);border-color:var(--btn-primary-border)}

#right>#bar{
  position:absolute;left:50%;bottom:18px;transform:translateX(-50%);
  width:min(760px,calc(100% - 36px));z-index:14;
  padding:10px 14px 11px;border-radius:12px;
  border:1px solid var(--hairline-strong);
  background:color-mix(in srgb,var(--bg-elevated) 92%,transparent);
  backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);
  box-shadow:0 14px 36px rgba(15,17,23,.14),inset 0 1px 0 rgba(255,255,255,.65)
}
#bar .r{display:flex;align-items:center;gap:5px;flex-wrap:wrap}
#bar .r + .r{margin-top:6px}
#bar .now{flex:1;min-width:120px;font-size:12px;font-weight:650;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--ink-primary)}
#bar .now i{font:700 10.8px var(--mono);font-variant-numeric:tabular-nums;font-style:normal;color:var(--signal);margin-right:5px}
#bar .say{font-size:11.6px;color:var(--ink-secondary);min-height:17px;margin:5px 0 6px;line-height:1.42}
#prog{height:18px;padding:6px 0;margin:2px 0 1px;position:relative;cursor:ew-resize;touch-action:none;user-select:none;outline:none}
#prog:focus-visible .prog-track{box-shadow:0 0 0 2px color-mix(in srgb,var(--signal) 42%,transparent)}
#prog .prog-track{position:relative;height:6px;background:var(--bg-recess);border:1px solid var(--hairline);border-radius:3px;overflow:hidden}
#prog-seg-band{position:absolute;top:0;bottom:0;background:color-mix(in srgb,var(--signal) 18%,transparent);pointer-events:none;display:none}
#prog-fill{position:absolute;left:0;top:0;bottom:0;background:var(--signal);border-radius:2px;pointer-events:none}
#prog-ticks{position:absolute;inset:0;pointer-events:none}
#prog-ticks u{position:absolute;top:0;bottom:0;width:1.5px;background:var(--bg-elevated);opacity:.82;text-decoration:none}
#time{font:500 11px var(--mono);color:var(--ink-tertiary);font-variant-numeric:tabular-nums;font-variant-ligatures:none}
#bar .k{font:500 10.5px var(--mono);color:var(--ink-tertiary)}
#right:has(#bar) #stage>#legend{
  left:50%;right:auto;bottom:146px;transform:translateX(-50%);
  width:min(760px,calc(100% - 36px));
  border:1px solid var(--hairline);border-radius:8px;
  padding:5px 12px;font-size:10.8px;line-height:1.42;
  background:color-mix(in srgb,var(--bg-sheet) 88%,transparent);
  backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);
  box-shadow:0 4px 16px rgba(15,17,23,.06)
}

.l{position:absolute;white-space:nowrap;font-size:12px;line-height:1.32;color:var(--ink-primary);pointer-events:none;text-shadow:0 0 4px var(--bg-canvas),0 0 6px var(--bg-canvas);z-index:4}
.l.seg{background:color-mix(in srgb,var(--bg-canvas) 84%,transparent);padding:1px 5px;border-radius:4px;z-index:6;backdrop-filter:blur(3px)}
#stage.narrow .l.seg{font-size:10.2px;line-height:1.18;padding:0.5px 4px}
#stage.narrow .l.seg i{font-size:9.4px}
#stage.narrow .l.seg .dim-hint{display:none}
.l.t{transform:translate(-50%,-100%)}.l.b{transform:translate(-50%,0)}.l.c{transform:translate(-50%,-50%)}.l.rr{transform:translate(-100%,-50%)}.l.r{transform:translate(0,-50%)}.l.tl{transform:translate(0,-100%)}.l.tr{transform:translate(-100%,-100%)}.l.bl{transform:translate(0,0)}.l.br{transform:translate(-100%,0)}.l.off{display:none!important}
.l b{font-weight:700;color:var(--ink-primary)}.l i{font-style:normal;color:var(--ink-secondary);font-size:11px;font-family:var(--mono);font-variant-numeric:tabular-nums}
.l .dim-hint{display:block;font-style:normal;font-size:10px;color:var(--ink-tertiary);font-weight:500}
.elide-pill{display:inline-flex;align-items:center;gap:3px;padding:1px 6px;border-radius:4px;background:var(--bg-elevated);border:1px dashed var(--hairline-strong);font:600 10.5px/1.25 var(--mono);color:var(--ink-secondary);text-shadow:none}
.elide-pill i{font:500 9.8px/1.2 var(--sans);color:var(--ink-tertiary)}
.dotlayer{position:absolute;inset:0;pointer-events:none;z-index:5;overflow:hidden}
.dotlines{position:absolute;inset:0;width:100%;height:100%;overflow:visible;z-index:2;shape-rendering:geometricPrecision}
.dotlines path.dl-halo{fill:none;stroke:color-mix(in srgb,var(--bg-canvas) 94%,transparent);stroke-width:4.8;stroke-linecap:round;stroke-linejoin:round;display:none}
.dotlines path.dl-halo.o{stroke-width:5.4}
.dotlines path.dl{fill:none;stroke-width:2.1;stroke-linecap:round;stroke-linejoin:round;display:none}
.dotlines path.dl.o{stroke:var(--dot-out,var(--signal));stroke-width:2.4;marker-end:url(#dotarrow)}
.dotlines path.dl.dim{stroke:var(--ink-tertiary);stroke-width:1.25;stroke-dasharray:3.2 2.4}
.dot-dim{position:absolute;display:none;white-space:nowrap;font:600 10.8px/1.25 var(--mono);color:var(--ink-primary);background:var(--bg-elevated);border:1px solid var(--hairline-strong);padding:1.5px 6px;border-radius:4px;z-index:4}
.dot-anchor{position:absolute;display:none;width:7px;height:7px;transform:translate(-50%,-50%);border:1.5px solid var(--bg-elevated);border-radius:50%;z-index:5}
.dot-target{position:absolute;display:none;width:15px;height:15px;transform:translate(-50%,-50%);border-radius:3px;background:var(--bg-elevated);box-shadow:0 0 0 2px color-mix(in srgb,var(--bg-canvas) 90%,transparent),0 2px 6px rgba(17,19,21,.15);z-index:5}
.dot-target.pulse{animation:q-reticle-pulse 1.05s ease-in-out infinite}
@keyframes q-reticle-pulse{0%,100%{transform:translate(-50%,-50%) scale(1)}50%{transform:translate(-50%,-50%) scale(1.24)}}
.dot-target svg{display:block;width:100%;height:100%}
.dot-cell{position:absolute;display:none;transform:translate(-50%,-50%);width:13px;height:13px;border-radius:3px;border:1.3px solid;z-index:7;color:#111315}
.dot-cell.badge{width:auto;height:auto;min-width:16px;padding:1.5px 6px;border-radius:4px;font:600 10.6px/14px var(--mono);color:#111315;white-space:nowrap;font-variant-numeric:tabular-nums}
.dot-cell.drop{z-index:9}
.q-col-tok{position:absolute;transform:translate(-50%,-100%);padding:1.5px 6px;border-radius:4px;background:var(--bg-elevated);border:1px solid var(--hairline-strong);font:600 10.5px/1.15 var(--sans);color:var(--ink-primary);text-align:center;z-index:4}
.q-col-tok i{display:block;font:600 9px/1.1 var(--mono);color:var(--ink-tertiary);font-style:normal}
.q-col-tok.now{background:var(--bg-elevated);border-color:var(--signal);border-width:1.5px;color:var(--signal);font-weight:700}
.q-bypass-pill{position:absolute;display:none;transform:translate(-50%,-50%);padding:1.5px 7px;border-radius:4px;background:var(--bg-elevated);border:1px dashed var(--hairline-strong);font:600 10.5px/1.25 var(--mono);color:var(--ink-secondary);white-space:nowrap;z-index:4}
#title{position:absolute;left:14px;top:10px;font-size:15.5px;font-weight:650;max-width:calc(100% - 340px);background:color-mix(in srgb,var(--bg-elevated) 92%,transparent);backdrop-filter:blur(10px);border:1px solid var(--hairline-strong);border-left:2.5px solid var(--signal);border-radius:6px;padding:7px 12px;color:var(--ink-primary);z-index:3}
#title i{display:block;font-style:normal;font-size:11.6px;line-height:1.45;font-weight:400;color:var(--ink-secondary);margin-top:2px}
#views{position:absolute;right:14px;top:10px;text-align:right;z-index:3;display:flex;flex-direction:column;gap:5px;align-items:flex-end;font-size:11.5px}
#views div{display:flex;flex-wrap:wrap;gap:4px;justify-content:flex-end}
#legend{position:absolute;left:0;right:0;bottom:0;font-size:11.5px;line-height:1.55;background:color-mix(in srgb,var(--bg-sheet) 94%,transparent);backdrop-filter:blur(8px);padding:6px 16px;border-top:1px solid var(--hairline-strong);color:var(--ink-secondary);z-index:3;max-height:30vh;overflow-y:auto}
#legend h1{display:inline;font-size:12px;margin:0 8px 0 0;color:var(--ink-primary)}
#legend .k{display:inline-block;width:11px;height:11px;border-radius:2px;border:1px solid var(--hairline-strong);margin:0 4px -1px 8px}
#legend .leg-rule{font-size:11px;color:var(--ink-tertiary);margin-right:8px}
.tok-badge{position:absolute;display:none;transform:translate(-50%,-100%);font:600 10.6px/1.2 var(--sans);color:var(--ink-primary);background:var(--bg-elevated);border:1px solid var(--hairline-strong);border-radius:4px;padding:2px 6px;text-align:center;z-index:5;white-space:nowrap}
.tok-badge i{display:block;font:600 9.2px/1.15 var(--mono);color:var(--ink-tertiary);font-style:normal}
.tok-badge.active{border-color:var(--signal);border-width:1.5px;background:var(--bg-elevated);color:var(--signal)}
#stage.inseg>#title,#stage.inseg>#legend,#stage.inseg .l:not(.seg){display:none!important}
#dotcard{position:absolute;display:none;background:color-mix(in srgb,var(--bg-elevated) 97%,transparent);border:1px solid var(--hairline-strong);border-top:2.5px solid var(--dot-accent,var(--signal));border-radius:8px;padding:9px 13px;z-index:6;box-shadow:0 10px 28px rgba(17,19,21,.10);overflow-y:auto;scrollbar-width:thin}
.dot-tag{font:700 12.8px/1.32 var(--sans);color:var(--ink-primary)}
.dot-shape{font:11.6px/1.46 var(--sans);color:var(--ink-secondary);margin-top:3.5px;padding-left:42px;text-indent:-42px}
.dot-shape>i{display:inline-block;min-width:38px;padding:0 4px;margin-right:4px;text-indent:0;font-style:normal;font-weight:700;font-size:10px;color:var(--ch-token);background:var(--ch-token-wash);border-radius:3px;text-align:center;line-height:1.4}
.dot-shape b{font:600 11.2px var(--mono);color:var(--ink-primary);font-variant-numeric:tabular-nums}
#dotpill{position:absolute;display:none;background:color-mix(in srgb,var(--bg-elevated) 98%,transparent);border:1px solid var(--hairline-strong);border-radius:6px;padding:5px 10px;z-index:8;box-shadow:0 6px 18px rgba(17,19,21,.09)}
.dot-formula{font:500 12.2px/1.38 var(--mono);color:var(--ink-primary);white-space:nowrap;font-variant-numeric:tabular-nums;font-variant-ligatures:none}
.dot-formula b{font-weight:700;color:var(--ink-primary)}
.dot-formula .sw{display:inline-block;vertical-align:middle;border-radius:2px;border:1px solid var(--hairline-strong);margin:0 3px}
.dot-formula .sw.row{width:22px;height:8px}
.dot-formula .sw.col{width:8px;height:16px}
.dot-formula .sw.sq{width:11px;height:11px}
#tensor-tip{position:absolute;z-index:12;pointer-events:none;max-width:280px;background:color-mix(in srgb,var(--bg-elevated) 96%,transparent);backdrop-filter:blur(8px);border:1px solid var(--hairline-strong);border-left:2.5px solid var(--signal);border-radius:6px;padding:7px 10px;color:var(--ink-primary);font:11.5px/1.42 var(--sans);box-shadow:0 8px 22px rgba(17,19,21,.14)}
#tensor-tip[hidden]{display:none}
#tensor-tip .tt-h{display:flex;align-items:center;justify-content:space-between;gap:8px}
#tensor-tip .tt-role{font:600 10px/1.2 var(--sans);color:var(--ink-secondary);background:var(--bg-recess);border:1px solid var(--hairline);border-radius:3px;padding:1px 5px;white-space:nowrap}
#tensor-tip .tt-shape{font:600 11.2px/1.35 var(--mono);color:var(--signal);margin-top:3px}
#tensor-tip .tt-meta{font:500 10.6px/1.35 var(--mono);color:var(--ink-secondary);margin-top:2px}
#tensor-tip .tt-note{font:10.6px/1.35 var(--sans);color:var(--ink-tertiary);margin-top:2px}
#webgl-lost{position:absolute;inset:0;display:grid;place-items:center;background:color-mix(in srgb,var(--bg-canvas) 94%,transparent);z-index:20}
#webgl-lost[hidden]{display:none}
.lost-box{max-width:340px;background:var(--bg-elevated);border:1px solid var(--hairline-strong);border-radius:8px;padding:18px 20px;text-align:center;color:var(--ink-primary)}
`;

const QWEN_ARCH_AND_TRAY_CSS = `
.qwen-root.arch-mode{background:var(--arch-bg);color:var(--arch-ink)}
.qwen-root.arch-mode #root{width:100%;height:100%;position:relative;overflow:hidden}
#arch-root{width:100%;height:100%;overflow-y:auto;overflow-x:hidden}
#shell{max-width:1580px;margin:0 auto;padding:14px 18px 80px}
.arch-header{background:var(--arch-surface);border:1px solid var(--arch-line);border-radius:8px;padding:14px 18px 12px;margin-bottom:12px}
.arch-top-row{display:flex;justify-content:space-between;align-items:flex-start;gap:14px;flex-wrap:wrap}
.arch-title-group h1{margin:0;font-size:18px;font-weight:650;letter-spacing:-.01em;color:var(--arch-ink);line-height:1.3}
.arch-title-group p{margin:4px 0 0;font-size:12.2px;line-height:1.55;color:var(--arch-muted)}
.arch-controls{display:flex;align-items:center;gap:5px;flex-wrap:wrap}
.arch-variant-group{display:inline-flex;align-items:center;gap:4px;flex-wrap:wrap}
.arch-ctrl-sep{width:1px;height:18px;background:var(--arch-line-strong);margin:0 3px;flex:none}
.var-btn,.zoom-btn,.jump-btn{display:inline-flex;align-items:center;gap:4px;padding:3px 9px;border:1px solid var(--arch-line-strong);border-radius:4px;background:var(--arch-surface);color:var(--arch-ink-2);font-family:var(--sans);font-size:11.5px;font-weight:500;text-decoration:none;cursor:pointer;transition:border-color 120ms ease,background 120ms ease,color 120ms ease}
.var-btn:hover,.zoom-btn:hover,.jump-btn:hover{border-color:var(--arch-ink);background:var(--arch-sunken);color:var(--arch-ink)}
.var-btn.active{background:var(--arch-ink);border-color:var(--arch-ink);color:var(--arch-surface);font-weight:600}
.zoom-btn.active,.jump-btn.active{background:var(--arch-ink);border-color:var(--arch-ink);color:var(--arch-surface);font-weight:600}
.arch-metrics{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:6px;margin-top:10px}
@media(max-width:1360px){.arch-metrics{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media(max-width:720px){.arch-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}}
.metric-chip{background:var(--arch-header-bg);border:1px solid var(--arch-line);border-radius:6px;padding:6px 10px;display:flex;flex-direction:column;gap:2px}
.metric-chip .k{font-size:10.8px;color:var(--arch-muted);font-weight:600}
.metric-chip .v{font-family:var(--mono);font-size:12px;letter-spacing:-.01em;font-weight:650;color:var(--arch-ink);font-variant-numeric:tabular-nums;font-variant-ligatures:none}
.metric-chip .s{font-size:10.8px;color:var(--arch-ink-2);text-wrap:pretty}
.arch-bar-row{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-top:10px;padding-top:9px;border-top:1px solid var(--arch-line)}
.arch-legend{display:flex;align-items:center;gap:7px 12px;flex-wrap:wrap;font-size:11.5px;color:var(--arch-ink-2)}
.lg-item{display:inline-flex;align-items:center;gap:5px;white-space:nowrap}
.lg-card{width:12px;height:10px;border-radius:2px;border:1.1px solid var(--lg-mid);background:var(--lg-soft);flex:none}
.lg-pill{width:13px;height:9px;border-radius:2px;background:var(--arch-surface);border:1.1px solid var(--arch-line-strong);flex:none}
.lg-cache{width:13px;height:10px;border-radius:2px;background:var(--arch-cache-soft);border:1.1px dashed var(--arch-cache);flex:none}
.arch-jumps{display:flex;align-items:center;gap:5px;flex-wrap:wrap}
#page{position:relative;overflow-x:auto;border-radius:8px}
#page svg{display:block;width:100%;max-width:1540px;height:auto;margin:0 auto}
#page.zoom-actual svg{width:1520px;max-width:none}
#page.zoom-large svg{width:1860px;max-width:none}
svg .box{min-height:0!important;height:auto!important;padding:0!important;font-size:initial!important;cursor:pointer}
svg .box:hover>rect.card-ring,svg .box:hover>circle.card-ring{stroke:var(--arch-highlight);stroke-width:1.9}
svg .box.selected>rect.card-ring,svg .box.selected>circle.card-ring{stroke:var(--arch-highlight);stroke-width:2.2}
svg .panel-frame{transition:stroke .2s,stroke-width .2s}
svg .panel-frame.flash{stroke:var(--arch-highlight);stroke-width:2.2}
svg text{font-family:var(--sans);user-select:text}
svg text.mono{font-family:var(--mono);font-variant-numeric:tabular-nums}
#inspector{position:absolute;left:18px;right:18px;bottom:12px;max-width:1540px;margin:0 auto;background:color-mix(in srgb,var(--arch-surface) 96%,transparent);backdrop-filter:blur(10px);border:1px solid var(--arch-line-strong);border-radius:8px;padding:8px 14px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;z-index:5;font-size:12px}
#inspector .ins-main{display:flex;align-items:baseline;gap:9px;flex-wrap:wrap;min-width:0}
#inspector .ins-badge{font-family:var(--mono);font-size:10.8px;font-weight:600;padding:1.5px 6px;border-radius:4px;background:var(--arch-sunken);color:var(--arch-ink);border:1px solid var(--arch-line)}
#inspector .ins-title{font-weight:650;color:var(--arch-ink)}
#inspector .ins-shape{font-family:var(--mono);font-size:11.2px;color:var(--arch-ink-2);font-weight:600}
#inspector .ins-detail{color:var(--arch-ink-2);font-size:11.8px}
#inspector .ins-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;flex:none}
#inspector .ins-jump{background:var(--signal);border-color:var(--signal);color:#fff;font-weight:600}
#inspector .ins-jump:hover{filter:brightness(1.06);background:var(--signal);border-color:var(--signal);color:#fff}
#inspector .ins-jump[hidden]{display:none}
#inspector .ins-src{font-family:var(--mono);font-size:10.8px;color:var(--arch-muted);white-space:nowrap}
@media(max-width:900px){#shell{padding:12px 10px 92px}#page svg{width:1360px;max-width:none}}
@media(max-width:720px){#shell{padding:10px 10px 110px}.arch-header{padding:10px 12px 9px;margin-bottom:10px}.arch-top-row{gap:8px}.arch-title-group h1{font-size:16px;line-height:1.25}.arch-title-group p{font-size:11.5px}.arch-metrics{gap:5px;margin-top:8px}.metric-chip{padding:5px 8px}.arch-ctrl-sep{display:none}#inspector:not(.has-selection){display:none}#inspector{left:10px;right:10px;bottom:12px;padding:8px 12px;gap:6px;font-size:11.8px}}

.dot-tray{margin-top:6px;padding-top:6px;border-top:1px dashed var(--hairline-strong);display:flex;flex-direction:column;gap:3.5px}
.dc-row{display:flex;align-items:center;gap:5px;font:500 11.2px/1.36 var(--mono);color:var(--ink-primary);font-variant-numeric:tabular-nums;font-variant-ligatures:none;will-change:transform,opacity}
.dc-sq{display:inline-block;width:10px;height:10px;border-radius:2px;border:1.2px solid;flex:none}
.dc-op{color:var(--ink-tertiary);font-weight:700;font-size:10.8px}
.dc-op.hi{color:var(--signal)}
.dc-expr{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dc-res{font-weight:700;color:var(--ink-primary);margin-left:auto;white-space:nowrap}
.dc-res.hi{color:var(--signal)}
.dc-ellipsis{font:500 10.6px/1.28 var(--sans);color:var(--ink-tertiary);padding-left:15px}
.dc-sum{margin-top:2px;padding:4px 7px;border-radius:4px;background:var(--bg-recess);border:1px solid var(--hairline-strong);font:600 11px/1.38 var(--sans);color:var(--ink-primary);transition:border-color 140ms ease,background 140ms ease}
.dc-sum.pending{color:var(--ink-secondary);border-style:dashed}
.dc-sum.active{border-color:color-mix(in srgb,var(--dot-accent,var(--signal)) 55%,var(--hairline-strong));background:color-mix(in srgb,var(--dot-accent,var(--signal)) 7%,var(--bg-recess))}
.dc-sum b{font:700 11.4px var(--mono);color:var(--ink-primary)}
.dc-bar-row{display:flex;align-items:center;gap:7px;font:600 10.6px/1.3 var(--mono);font-variant-numeric:tabular-nums}
.dc-bar-lbl{flex:0 0 auto;color:var(--ink-secondary);white-space:nowrap;font-family:var(--sans)}
.dc-bar-trk{flex:1 1 52px;min-width:44px;height:7px;border-radius:2px;background:var(--bg-recess);overflow:hidden;border:1px solid var(--hairline)}
.dc-bar-fill{height:100%;border-radius:1px;background:var(--dot-accent,var(--signal))}
.dc-bar-val{flex:0 0 auto;color:var(--ink-primary);text-align:right;white-space:nowrap}
.dc-grid6{display:grid;grid-template-columns:34px repeat(6,minmax(0,1fr));gap:2px;font:600 9.8px/1.32 var(--mono);text-align:center;font-variant-numeric:tabular-nums}
.dc-grid6 span{padding:1.5px 2px;border-radius:3px;border:1px solid var(--hairline);background:var(--bg-canvas);color:var(--ink-secondary)}
.dc-grid6 span.hd{background:var(--bg-recess);font-family:var(--sans);font-weight:700;color:var(--ink-primary)}
.dc-grid6 span.mask{background:var(--bg-recess);color:var(--ink-tertiary);border-style:dashed}
.dc-grid6 span.wait{background:var(--bg-recess);color:var(--ink-tertiary);opacity:.55}
.dc-grid6 span.hi{background:var(--ch-token-wash);border-color:var(--ch-token);color:var(--ch-token);font-weight:700}
.dc-grid6 span.hi.now{background:var(--signal);border-color:var(--signal);color:#fff}
.dc-rope{display:flex;align-items:center;gap:7px}
.dc-rope svg{width:42px;height:42px;flex:none;background:var(--bg-canvas);border:1px solid var(--hairline-strong);border-radius:50%}
.dc-rope .dc-row{font-size:10.5px;gap:4px}
.dc-chips{display:flex;flex-wrap:wrap;gap:3.5px}
.dc-chip{padding:1.5px 5.5px;border-radius:4px;border:1px solid var(--hairline-strong);background:var(--bg-canvas);font:600 10.2px/1.28 var(--mono);color:var(--ink-secondary)}
.dc-chip.on{background:var(--bg-elevated);border-color:var(--signal);color:var(--signal);font-weight:700}
.dc-chip.dim{opacity:.55;border-style:dashed;font-family:var(--sans)}

#stage.short #dotcard{padding:6px 10px 7px;border-radius:6px}
#stage.short .dot-tag{font-size:12px;line-height:1.22}
#stage.short .dot-shape{font-size:10.8px;line-height:1.32;margin-top:2px;padding-left:38px;text-indent:-38px}
#stage.short .dot-shape>i{min-width:34px;font-size:9.6px}
#stage.short .dot-shape b{font-size:10.6px}
#stage.short .dot-tray{margin-top:4px;padding-top:4px;gap:2px}
#stage.short .dc-row{font-size:10.4px;line-height:1.24}
#stage.short .dc-sum{padding:2.5px 6px;font-size:10.4px}
#stage.short #dotpill{padding:3.5px 8px;border-radius:4px}
#stage.short .dot-formula{font-size:11px}
#stage.micro .dot-shape.all,#stage.micro .dc-ellipsis,#stage.micro .dc-sum{display:none}
#stage.micro #dotcard{padding:4px 8px 5px;border-radius:6px}
#stage.micro .dot-tag{font-size:11px;line-height:1.16}
#stage.micro .dot-shape{font-size:9.8px;line-height:1.22;margin-top:1.5px;padding-left:34px;text-indent:-34px}
#stage.micro .dot-tray{margin-top:3px;padding-top:3px;gap:1.5px}
#stage.micro .dc-row{font-size:9.8px;line-height:1.2}
#stage.micro #dotpill{padding:2.5px 7px;border-radius:4px}
#stage.micro .dot-formula{font-size:10.2px}

@media(min-width:1720px){
  #app:not(.solo){grid-template-columns:minmax(410px,min(33%,540px)) 1fr}
  #scroll{padding:20px 24px 44px}
  h1.head{font-size:20.5px}
  p.sub{font-size:14px;line-height:1.64}
  #map{padding:12px 13px}
  #map .mh b{font-size:11.5px}
  #map .mh span{font-size:10.6px}
  .mrow-2{grid-template-columns:48px minmax(0,1fr) 12px minmax(0,1fr)}
  .mrow-3{grid-template-columns:48px minmax(0,1fr) 12px minmax(0,1fr) 12px minmax(0,1fr)}
  .mrow-4{grid-template-columns:48px minmax(0,1fr) 12px minmax(0,1fr) 12px minmax(0,1fr) 12px minmax(0,1fr)}
  .mlab{font-size:11px}
  .mlab.is-cont{font-size:10.2px}
  .mlayer .top b{font-size:11.4px}
  .mbox{font-size:11.8px;min-height:30px;padding:3px 6px}
  .mbox.kind{font-size:10.8px;min-height:24px;padding:2px 8px}
  .part{font-size:14.2px}
  .seg{padding:12px 15px;margin:9px 0}
  .seg .t{font-size:15px}
  .seg p{font-size:14.5px;line-height:1.66}
  .flow span{font-size:11.6px}
  .beats li{font-size:13.2px;line-height:1.54}
  #right>#bar{width:min(820px,calc(100% - 48px));bottom:22px;padding:11px 16px 12px}
  #right:has(#bar) #stage>#legend{bottom:158px;width:min(820px,calc(100% - 48px));font-size:11.2px}
  #bar .now{font-size:13px}
  #bar .say{font-size:12.6px}
  #time{font-size:11.6px}
  .btn{height:29px;font-size:11.8px;padding:0 10px}
}
@media(min-width:2200px){
  #app:not(.solo){grid-template-columns:minmax(470px,min(31%,600px)) 1fr}
  #scroll{padding:24px 28px 52px}
  h1.head{font-size:22.5px}
  p.sub{font-size:15px}
  .mrow-2{grid-template-columns:52px minmax(0,1fr) 14px minmax(0,1fr)}
  .mrow-3{grid-template-columns:52px minmax(0,1fr) 12px minmax(0,1fr) 12px minmax(0,1fr)}
  .mrow-4{grid-template-columns:52px minmax(0,1fr) 12px minmax(0,1fr) 12px minmax(0,1fr) 12px minmax(0,1fr)}
  .mbox{font-size:12.4px;min-height:32px}
  .mbox.kind{font-size:11.4px;min-height:25px;padding:2px 9px}
  .seg .t{font-size:16px}
  .seg p{font-size:15.8px;line-height:1.68}
  .beats li{font-size:14px;line-height:1.56}
  #right>#bar{width:min(880px,calc(100% - 64px));bottom:26px;padding:12px 18px 13px}
  #right:has(#bar) #stage>#legend{bottom:168px;width:min(880px,calc(100% - 64px))}
  #bar .now{font-size:13.8px}
  #bar .say{font-size:13.2px}
  .btn{height:31px;font-size:12.4px;padding:0 11px}
}
@media(max-width:920px){
  #stage.inseg>#views{display:none!important}
  #app:not(.solo){grid-template-columns:1fr;grid-template-rows:minmax(340px,56%) minmax(0,1fr)}
  #right{grid-row:1;display:flex;flex-direction:column}
  #right>#stage{flex:1;min-height:0}
  #right>#bar{position:static;left:auto;bottom:auto;transform:none;width:auto;border-radius:0;border-width:1px 0 0;background:var(--bg-sheet);backdrop-filter:none;box-shadow:none;padding:7px 10px 8px}
  #right:has(#bar) #stage>#legend{left:0;right:0;bottom:0;transform:none;width:auto;border-radius:0;border-width:1px 0 0;box-shadow:none}
  #left{grid-row:2;border-right:0;border-top:1px solid var(--hairline-strong)}
  #stage>#title{position:relative;left:auto;top:auto;max-width:none;width:calc(100% - 16px);margin:8px 8px 0;padding:6px 10px;font-size:14.5px}
  #stage>#title i{font-size:11.5px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
  #stage>#views{position:relative;right:auto;top:auto;margin:6px 8px 0;align-items:flex-start}
  #stage>#views div{justify-content:flex-start}
  #app:not(.solo) #stage>#title{display:none}
  #app:not(.solo) #stage>#views{position:absolute;right:8px;top:6px;margin:0;gap:3px;align-items:flex-end}
  #app:not(.solo) #stage>#views div{justify-content:flex-end}
  #app:not(.solo) #stage>#views .vbtn{padding:0 7px;height:22px;font-size:10.4px}
  #app:not(.solo) #stage>#legend{padding:3px 8px;font-size:10px;line-height:1.3;max-height:44px}
}
@media(max-width:760px){
  #scroll{padding:12px}
  #app #bar{padding:6px 10px 8px}
  #app #bar .r{gap:4px}
  #app #bar .btn{font-size:10.5px;padding:0 7px;height:25px}
  #app #bar .now{font-size:11.5px;min-width:84px}
  #app #bar .say{font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
}
`;

const QWEN_BASALT_CSS = `
.qwen-root[data-theme="basalt"]{
  color-scheme:dark;
  --bg-canvas:#0F1117;
  --bg-sheet:#161A23;
  --bg-recess:#0B0D11;
  --bg-elevated:#1C212C;
  --hairline:rgba(255,255,255,0.085);
  --hairline-strong:rgba(255,255,255,0.16);
  --ink-primary:#E6E8EC;
  --ink-secondary:#939BA8;
  --ink-tertiary:#666F7D;
  --ink-inverse:#0F1117;
  --btn-primary-bg:#DDDAD1;--btn-primary-hover:#E8E5DC;--btn-primary-ink:#111318;--btn-primary-border:rgba(255,255,255,0.35);--btn-primary-shadow:inset 0 1px 0 rgba(255,255,255,0.5),0 4px 14px rgba(0,0,0,0.38);
  --signal:#FF6842;
  --ch-token:#38D6C4;
  --ch-token-wash:#102B29;
  --ch-weight:#F0B24A;
  --ch-weight-wash:#2D2312;
  --ch-kv:#7293FF;
  --ch-kv-wash:#161E38;
  --ch-comm:#CC7AFF;
  --ch-comm-wash:#2A1836;
  --arch-bg:#0F1117;--arch-surface:#161A23;--arch-header-bg:#12151C;--arch-sunken:#0B0D11;
  --arch-line:#272E3B;--arch-line-strong:#394254;--arch-ink:#E6E8EC;--arch-ink-2:#C3C9D2;--arch-muted:#939BA8;--arch-arrow:#939BA8;--arch-highlight:#FF6842;
  --arch-neutral:#939BA8;--arch-neutral-mid:#4D5768;--arch-neutral-soft:#1C212C;--arch-neutral-wash:#161A23;--arch-neutral-ink:#E6E8EC;
  --arch-embed:#7da5be;--arch-embed-mid:#445f70;--arch-embed-soft:#18232c;--arch-embed-wash:#131c24;--arch-embed-ink:#cfe2ee;
  --arch-resid:#CC7AFF;--arch-resid-rail:#9e6bc4;--arch-resid-mid:#5a4b63;--arch-resid-soft:#221a2a;--arch-resid-wash:#1a1421;--arch-resid-ink:#e2d5e8;
  --arch-norm:#b2ab99;--arch-norm-mid:#5e594c;--arch-norm-soft:#22201b;--arch-norm-wash:#1a1815;--arch-norm-ink:#e4e0d5;
  --arch-attn:#7293FF;--arch-attn-mid:#3c5394;--arch-attn-soft:#161E38;--arch-attn-wash:#11172B;--arch-attn-ink:#d4e1ff;
  --arch-dense:#8ab080;--arch-dense-mid:#476042;--arch-dense-soft:#1a2419;--arch-dense-wash:#141c13;--arch-dense-ink:#d6e8d1;
  --arch-router:#e08a7e;--arch-router-mid:#75453f;--arch-router-soft:#2a1a18;--arch-router-wash:#201413;--arch-router-ink:#f4d6d1;
  --arch-expert:#F0B24A;--arch-expert-mid:#7d5c24;--arch-expert-soft:#2D2312;--arch-expert-wash:#21190D;--arch-expert-ink:#f5e2c0;
  --arch-cache:#8d9fae;--arch-cache-mid:#4b5966;--arch-cache-soft:#1a2128;--arch-cache-wash:#141a20;--arch-cache-ink:#d7e1ea;
}
.qwen-root[data-theme="basalt"] #right>#bar{background:color-mix(in srgb,var(--bg-elevated) 90%,transparent);box-shadow:0 16px 42px rgba(0,0,0,.48),inset 0 1px 0 rgba(255,255,255,.08)}
.qwen-root[data-theme="basalt"] .dotlines path.dl.o{stroke:var(--dot-out,#FF6842)}
.qwen-root[data-theme="basalt"] #dotarrow-path,.qwen-root[data-theme="basalt"] #dotarrow path{fill:#FF6842;stroke:rgba(15,17,23,.92)}
.qwen-root[data-theme="basalt"] #legend span[style]{color:var(--ink-secondary)!important}
.qwen-root[data-theme="basalt"] .mbox[data-comp="layer"]{--dot:#9aa5b1}
`;

const fmtTime = (sec) => {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

const parseStepParam = (raw) => {
  const txt = typeof raw === 'number' ? String(raw) : String(raw ?? '').trim();
  if (!txt || !/^\d+$/.test(txt)) return 0;
  const n = Number(txt);
  return Number.isInteger(n) && n >= 1 && n <= QWEN_SEGMENTS.length ? n : 0;
};

let stageModPromise = null;
function loadQwenStage() {
  if (!stageModPromise) {
    stageModPromise = import('./qwen-stage.js').catch((err) => {
      stageModPromise = null;
      throw err;
    });
  }
  return stageModPromise;
}

const beatsOf = (seg, v) => (v === '30b-a3b' && Array.isArray(seg?.beats30b) ? seg.beats30b : seg?.beats || []);
const summaryOf = (seg, v) => (v === '30b-a3b' && seg?.summary30b ? seg.summary30b : seg?.summary || '');
const durOf = (seg, v) => {
  const bs = beatsOf(seg, v);
  return bs.length ? bs.reduce((a, b) => a + (b.dur || 1), 0) : segDuration(seg);
};

export async function mountQwenExperience(host, opts = {}) {
  const params = opts.params instanceof URLSearchParams ? opts.params : new URLSearchParams();
  const rawView = opts.viewId;
  const viewId = ['play', 'model', 'layer', 'arch'].includes(rawView) ? rawView : 'play';
  const siteMode = opts.siteMode !== false;
  let variant = getQwenVariant(params.get('variant'));
  let currentTheme = opts.theme === 'basalt' ? 'basalt' : 'porcelain';
  const initStepParam = parseStepParam(params.get('step'));
  let preservedPlay = { seg: initStepParam, normProg: 0, playing: false, autoNext: false, speed: 1 };

  const mountAc = new AbortController();
  const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
  shadow.innerHTML = '';

  const styleEl = document.createElement('style');
  styleEl.textContent = QWEN_BASE_CSS + QWEN_ARCH_AND_TRAY_CSS + QWEN_BASALT_CSS;
  const qwenRoot = document.createElement('div');
  qwenRoot.className = 'qwen-root';
  qwenRoot.dataset.site = siteMode ? 'true' : 'false';
  qwenRoot.dataset.theme = currentTheme;
  qwenRoot.style.colorScheme = currentTheme === 'basalt' ? 'dark' : 'light';
  const root = document.createElement('div');
  root.id = 'root';
  qwenRoot.append(root);
  shadow.append(styleEl, qwenRoot);

  const $id = (id) => shadow.getElementById(id);
  const $$ = (sel) => shadow.querySelectorAll(sel);

  let disposed = false;
  let readyFired = false;
  let bootSeq = 0;
  let activeStage = null;
  let activeArch = null;
  let activeCleanup = null;
  let activeStepSetter = null;
  let bootAc = null;
  let livePlayState = { ...preservedPlay };
  let lastNotifiedStep = initStepParam;

  const notifyStepChange = (stepN) => {
    if (disposed || viewId !== 'play') return;
    const norm = stepN >= 1 && stepN <= QWEN_SEGMENTS.length ? stepN : 0;
    if (norm === lastNotifiedStep) return;
    lastNotifiedStep = norm;
    const outStep = norm > 0 ? norm : null;
    opts.onStepChange?.(outStep);
    host.dispatchEvent(new CustomEvent('experience:step-change', { detail: { step: outStep, viewId } }));
  };

  const notifyReady = () => {
    if (disposed || readyFired) return;
    readyFired = true;
    opts.onReady?.();
  };

  function unmountActive() {
    bootSeq += 1;
    if (bootAc) {
      bootAc.abort();
      bootAc = null;
    }
    if (activeCleanup) {
      activeCleanup();
      activeCleanup = null;
    }
    activeStepSetter = null;
    if (activeArch) {
      activeArch.dispose();
      activeArch = null;
    }
    if (activeStage) {
      activeStage.dispose();
      activeStage = null;
    }
  }

  function applyVariantSwitch(next, { notify = false } = {}) {
    if (disposed) return false;
    const nv = getQwenVariant(next);
    if (nv === variant) return true;
    if (viewId === 'play') preservedPlay = { ...livePlayState };
    variant = nv;
    if (notify) {
      opts.onVariantChange?.(variant);
      host.dispatchEvent(new CustomEvent('experience:variant-change', { detail: { variant, viewId } }));
    }
    boot();
    return true;
  }

  function bootArch() {
    unmountActive();
    qwenRoot.classList.add('arch-mode');
    root.innerHTML = '<div id="arch-root"></div>';
    const archHost = $id('arch-root');
    activeArch = renderQwenArch(archHost, {
      variant,
      theme: currentTheme,
      siteMode,
      onVariantChange: (v) => applyVariantSwitch(v, { notify: true }),
      onNavigate: opts.onNavigate,
    });
    queueMicrotask(notifyReady);
  }

  function bootSolo(mode) {
    unmountActive();
    qwenRoot.classList.remove('arch-mode');
    const seq = bootSeq;
    root.innerHTML = '<div id="app" class="solo"><div id="solo-stage"><div id="stage"></div></div></div>';
    loadQwenStage()
      .then(({ mountQwenStage }) => {
        if (disposed || seq !== bootSeq) return;
        const stageHost = $id('stage');
        if (!stageHost) return;
        activeStage = mountQwenStage({
          host: stageHost,
          mode,
          variant,
          theme: currentTheme,
          siteMode,
          initialStep: 0,
          onVariantChange: (v) => applyVariantSwitch(v, { notify: true }),
          onReload: () => boot(),
          onFirstFrame: notifyReady,
        });
      })
      .catch(() => {
        // Ignore aborted dynamic-import errors during rapid navigation or teardown.
      });
  }

  function bootPlay() {
    unmountActive();
    qwenRoot.classList.remove('arch-mode');
    bootAc = new AbortController();
    const { signal } = bootAc;
    const spec = QWEN_MODELS[variant];

    root.innerHTML =
      '<div id="app"><div id="left"><div id="scroll"></div></div><div id="right"><div id="stage"></div><div id="bar"></div></div></div>';
    const scroll = $id('scroll');
    const bar = $id('bar');

    const segByN = (n) => QWEN_SEGMENTS[n - 1];
    const mbox = (n, customLabel) => {
      const s = segByN(n);
      const cKey = segComp(s, variant);
      const sLabel = customLabel || segShortTitle(s, variant);
      return `<div class="mbox" data-n="${s.n}" data-comp="${cKey}" title="${String(s.n).padStart(2, '0')} ${s.title}">${sLabel}</div>`;
    };
    const arr = '<span class="arr" aria-hidden="true">→</span>';
    const mrow = (cls, lab, items, cont = false) =>
      `<div class="mrow ${cls}"><span class="mlab${cont ? ' is-cont' : ''}">${lab}</span>${items.join(arr)}</div>`;
    const s14 = segByN(14);
    const layerSummaryLabel =
      variant === '30b-a3b'
        ? `GQA 8:1 + 128选8 MoE ×${spec.numLayers} · 同构堆叠`
        : `GQA 4:1 + SwiGLU ×${spec.numLayers} · 同构堆叠`;
    const ffnLabel = variant === '30b-a3b' ? '128选8 MoE' : segShortTitle(segByN(12), variant);
    const mapHtml = `
      <section id="map">
        <div class="mh"><b>ARCHITECTURE MAP · 本章地图</b><span>16 段实算 · 点击直达</span></div>
        ${mrow('mrow-2', '输入', [mbox(1), mbox(2)])}
        <div class="mlayer">
          <div class="top">
            <b>每一层 × ${spec.numLayers}</b>
            <div class="kinds">
              <div class="mbox kind" data-n="14" data-comp="${segComp(s14, variant)}" title="14 ${s14.title}">${layerSummaryLabel}</div>
            </div>
          </div>
          ${mrow('mrow-4', '上半层', [mbox(3), mbox(4), mbox(5), mbox(6)])}
          ${mrow('mrow-4', '↳ 注意力', [mbox(7), mbox(8), mbox(9), mbox(10)], true)}
          ${mrow('mrow-3', '下半层', [mbox(11), mbox(12, ffnLabel), mbox(13)])}
        </div>
        ${mrow('mrow-2', '输出', [mbox(15), mbox(16)])}
      </section>`;

    const partsHtml = QWEN_PARTS.map((p) => {
      const segs = QWEN_SEGMENTS.filter((s) => s.part === p.id)
        .map((s) => {
          const flow = variant === '30b-a3b' ? s.flow30b : s.flow8b;
          const sBeats = beatsOf(s, variant);
          const beatsHtml = sBeats.map((b, bi) => `<li data-seg="${s.n}" data-beat="${bi}">${b.text}</li>`).join('');
          return `<article class="seg" id="s${s.n}" data-n="${s.n}">
            <div class="hd" data-jump="${s.n}"><span class="n">${String(s.n).padStart(2, '0')}</span><span class="t">${s.title}</span></div>
            <div class="flow">${flow.map((f) => `<span>${f}</span>`).join('<em>→</em>')}</div>
            <p>${summaryOf(s, variant)}</p>
            <ol class="beats">${beatsHtml}</ol>
            <div class="go"><button type="button" class="btn primary" data-play="${s.n}">▶ 播放本段</button><button type="button" class="btn" data-show="${s.n}">看算完状态</button></div>
          </article>`;
        })
        .join('');
      return `<h2 class="part"><span>${p.tag}</span>${p.title}</h2>${segs}`;
    }).join('');

    const variantBarHtml = siteMode
      ? ''
      : `<div class="var-bar">
        <button type="button" class="btn ${variant === '8b' ? 'on' : ''}" data-variant="8b">Qwen3-8B (Dense)</button>
        <button type="button" class="btn ${variant === '30b-a3b' ? 'on' : ''}" data-variant="30b-a3b">Qwen3-30B-A3B (MoE 对照)</button>
      </div>`;

    scroll.innerHTML = `
      <div class="kicker">${spec.badge} · ${spec.name}</div>
      <h1 class="head">${spec.name} 完整前向推理演示</h1>
      <p class="sub">${spec.tagline}；KV Cache ${spec.kvKiBPerTokenTotal} KiB/token。</p>
      ${variantBarHtml}
      ${mapHtml}
      ${partsHtml}
    `;

    const segStarts = [];
    const segDurs = [];
    let totalDur = 0;
    for (const s of QWEN_SEGMENTS) {
      const d = durOf(s, variant);
      segStarts.push(totalDur);
      segDurs.push(d);
      totalDur += d;
    }
    const totalDuration = totalDur || TOTAL_DURATION;

    bar.innerHTML = `
      <div class="r">
        <button type="button" class="btn primary" id="play">▶ 播放</button>
        <button type="button" class="btn" id="replay" title="重播本段">↺</button>
        <button type="button" class="btn" id="prev">上一段</button>
        <div class="now" id="bar-now"><i id="bar-now-num">00</i><span id="bar-now-title">整模型总览</span></div>
        <span id="time">00:00 / ${fmtTime(totalDuration)}</span>
      </div>
      <div id="prog" role="slider" tabindex="0" aria-label="播放进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><div class="prog-track"><i id="prog-seg-band"></i><i id="prog-fill" style="width:0%"></i><span id="prog-ticks"></span></div></div>
      <div class="say" id="bar-say">点击任意段落或「播放」，观察单路残差、GQA、QK-Norm、RoPE 与前馈计算。</div>
      <div class="r">
        <span class="k">速度</span>
        <button type="button" class="btn speed" data-spd="0.5">0.5×</button>
        <button type="button" class="btn speed on" data-spd="1">1×</button>
        <button type="button" class="btn speed" data-spd="2">2×</button>
        <button type="button" class="btn" id="auto-next" title="播完本段后自动进入下一段">连播</button>
        <span style="flex:1"></span>
        <button type="button" class="btn" id="whole">看整个模型</button>
        <button type="button" class="btn primary" id="next">继续 →</button>
      </div>
    `;

    let curSeg = 0;
    let curBeat = 0;
    let curBeatFrac = 0;
    let elapsed = 0;
    let curSpeed = Number(preservedPlay.speed) || 1;
    let playing = false;
    let draggingProg = false;
    let userScrollUntil = 0;
    let autoNext = Boolean(preservedPlay.autoNext);
    let lastTs = 0;
    let clockRaf = 0;
    let stageIntersecting = true;
    const isPlayVisible = () => stageIntersecting && (typeof document === 'undefined' || !document.hidden);

    const segEls = Array.from($$('.seg'));
    const mboxEls = Array.from($$('.mbox'));
    const beatLiEls = Array.from($$('.beats li'));
    const barNowNum = $id('bar-now-num');
    const barNowTitle = $id('bar-now-title');
    const barSay = $id('bar-say');
    const timeEl = $id('time');
    const progEl = $id('prog');
    const progFill = $id('prog-fill');
    const progSegBand = $id('prog-seg-band');
    const ticksEl = $id('prog-ticks');
    if (ticksEl) {
      ticksEl.innerHTML = segStarts
        .slice(1)
        .map((st) => `<u style="left:${((st / totalDuration) * 100).toFixed(3)}%"></u>`)
        .join('');
    }
    const autoBtn = $id('auto-next');
    if (autoBtn) autoBtn.classList.toggle('on', autoNext);
    const speedBtnsInit = bar.querySelectorAll?.('.speed') ?? shadow.querySelectorAll('.speed');
    for (const b of speedBtnsInit) b.classList.toggle('on', Number(b.dataset.spd) === curSpeed);

    const updateLiveState = () => {
      const segD = curSeg > 0 ? segDurs[curSeg - 1] || 1 : totalDuration;
      const segOff = curSeg > 0 ? Math.max(0, Math.min(segD, elapsed - segStarts[curSeg - 1])) : elapsed;
      livePlayState = {
        seg: curSeg,
        normProg: segD > 0 ? Math.max(0, Math.min(1, segOff / segD)) : 0,
        playing,
        autoNext,
        speed: curSpeed,
      };
    };

    const pause = () => {
      playing = false;
      if (clockRaf) {
        cancelAnimationFrame(clockRaf);
        clockRaf = 0;
      }
      const playBtn = $id('play');
      if (playBtn && playBtn.textContent !== '▶ 播放') playBtn.textContent = '▶ 播放';
      updateLiveState();
    };
    activeCleanup = pause;

    function scrollCardIntoPanel(segN, mode = 'auto') {
      if (!scroll || segN <= 0 || mode === 'none') return;
      if (mode === 'follow' && performance.now() < userScrollUntil) return;
      const cardEl = $id(`s${segN}`);
      if (!cardEl) return;
      const sH = scroll.clientHeight || 0;
      if (sH > 0 && typeof cardEl.getBoundingClientRect === 'function') {
        const sRect = scroll.getBoundingClientRect();
        const cRect = cardEl.getBoundingClientRect();
        const relTop = cRect.top - sRect.top;
        const relBot = cRect.bottom - sRect.top;
        if (mode === 'if-needed' && relTop >= -4 && relTop <= sH - 56) return;
        const targetTop = Math.max(0, scroll.scrollTop + relTop - 12);
        if (mode === 'follow' && relTop >= 6 && relBot <= sH - 12) return;
        if (typeof scroll.scrollTo === 'function') {
          scroll.scrollTo({ top: targetTop, behavior: mode === 'smooth' ? 'smooth' : 'auto' });
        } else {
          scroll.scrollTop = targetTop;
        }
      } else if (typeof cardEl.offsetTop === 'number') {
        scroll.scrollTop = Math.max(0, cardEl.offsetTop - 12);
      }
    }

    let paintedSeg = -1;
    let paintedBeat = -1;
    let lastTimeTxt = '';
    let lastProgW = '';
    let lastAriaVal = '';
    function syncUI(beatFrac = curBeatFrac, instantCam = false, scrollMode = 'follow') {
      curBeatFrac = beatFrac;
      const seg = QWEN_SEGMENTS[curSeg - 1] || null;
      const segBeats = seg ? beatsOf(seg, variant) : [];
      const segChanged = curSeg !== paintedSeg;
      const beatChanged = segChanged || curBeat !== paintedBeat;

      if (segChanged) {
        for (const el of segEls) el.classList.toggle('cur', Number(el.dataset.n) === curSeg);
        for (const el of mboxEls) el.classList.toggle('cur', Number(el.dataset.n) === curSeg);
        const wantNum = seg ? String(seg.n).padStart(2, '0') : '00';
        const wantTitle = seg ? seg.title : '整模型总览';
        if (barNowNum && barNowNum.textContent !== wantNum) barNowNum.textContent = wantNum;
        if (barNowTitle && barNowTitle.textContent !== wantTitle) barNowTitle.textContent = wantTitle;
        if (progSegBand) {
          if (seg) {
            const idx = curSeg - 1;
            const leftPct = (segStarts[idx] / totalDuration) * 100;
            const widthPct = (segDurs[idx] / totalDuration) * 100;
            progSegBand.style.display = 'block';
            progSegBand.style.left = `${leftPct.toFixed(3)}%`;
            progSegBand.style.width = `${widthPct.toFixed(3)}%`;
          } else {
            progSegBand.style.display = 'none';
          }
        }
        if (curSeg > 0) scrollCardIntoPanel(curSeg, draggingProg ? 'auto' : scrollMode);
        if (!draggingProg) notifyStepChange(curSeg);
      }

      if (beatChanged) {
        paintedSeg = curSeg;
        paintedBeat = curBeat;
        for (const el of beatLiEls) {
          const sNum = Number(el.dataset.seg);
          const bNum = Number(el.dataset.beat);
          el.classList.toggle('now', sNum === curSeg && bNum === curBeat);
        }
        const wantSay = seg
          ? segBeats[curBeat]?.text || summaryOf(seg, variant)
          : '整模型总览：可拖拽旋转、拖动进度条横扫全片 16 段，或点击段落聚焦计算。';
        if (barSay && barSay.textContent !== wantSay) barSay.textContent = wantSay;
      }

      const globalPct = Math.max(0, Math.min(100, (elapsed / totalDuration) * 100));
      const nextProgW = `${globalPct.toFixed(3)}%`;
      if (progFill && nextProgW !== lastProgW) {
        lastProgW = nextProgW;
        progFill.style.width = nextProgW;
      }
      const nextAria = String(Math.round(globalPct));
      if (progEl && nextAria !== lastAriaVal) {
        lastAriaVal = nextAria;
        progEl.setAttribute('aria-valuenow', nextAria);
      }

      let wantTime;
      if (seg) {
        const sd = segDurs[curSeg - 1] || 1;
        const segElap = Math.max(0, Math.min(sd, elapsed - segStarts[curSeg - 1]));
        const totalBeats = Math.max(1, segBeats.length);
        wantTime = `段 ${String(seg.n).padStart(2, '0')}/16 · 拍 ${curBeat + 1}/${totalBeats} · ${fmtTime(segElap)}/${fmtTime(sd)}`;
      } else {
        wantTime = `全片 16 段 · 共 ${fmtTime(totalDuration)}`;
      }
      if (timeEl && wantTime !== lastTimeTxt) {
        lastTimeTxt = wantTime;
        timeEl.textContent = wantTime;
      }

      updateLiveState();
      if (activeStage) {
        if (seg) activeStage.focusSegment(seg, curBeat, beatFrac, instantCam);
        else activeStage.showWhole(instantCam);
      }
    }

    const BEAT_EPS = 1e-9;
    function locateInSeg(segN, segSec, instantCam = false, scrollMode = 'follow') {
      const idx = Math.max(0, Math.min(QWEN_SEGMENTS.length - 1, segN - 1));
      const s = QWEN_SEGMENTS[idx];
      const sd = segDurs[idx] || 1;
      const clampedSec = Math.max(0, Math.min(sd, segSec));
      curSeg = s.n;
      elapsed = segStarts[idx] + clampedSec;
      const bs = beatsOf(s, variant);
      let rem = clampedSec;
      curBeat = 0;
      let bf = 0;
      for (let b = 0; b < bs.length; b++) {
        const bd = bs[b].dur || 1;
        if (rem < bd - BEAT_EPS || b === bs.length - 1) {
          curBeat = b;
          bf = Math.min(1, Math.max(0, rem / bd));
          break;
        }
        rem = Math.max(0, rem - bd);
      }
      syncUI(bf, instantCam, scrollMode);
    }

    function locateTime(t, instantCam = false, scrollMode = 'follow') {
      const hit = resolveTimelineAt(t, variant);
      curSeg = hit.segN;
      curBeat = hit.beatIdx;
      elapsed = hit.elapsed;
      syncUI(hit.beatFrac, instantCam, scrollMode);
    }

    function tick(ts) {
      clockRaf = 0;
      if (!playing || disposed || !isPlayVisible()) {
        lastTs = 0;
        return;
      }
      const rawDt = lastTs > 0 ? Math.min(0.05, Math.max(0, (ts - lastTs) / 1000)) : 0;
      lastTs = ts;
      const dt = rawDt * curSpeed;
      const idx = Math.max(0, curSeg - 1);
      const segEnd = segStarts[idx] + segDurs[idx];
      const nextT = elapsed + dt;
      if (nextT >= segEnd) {
        if (autoNext && curSeg < QWEN_SEGMENTS.length) {
          locateInSeg(curSeg + 1, 0, false, 'follow');
          clockRaf = requestAnimationFrame(tick);
          return;
        }
        locateInSeg(curSeg, segDurs[idx], false, 'none');
        pause();
        return;
      }
      locateInSeg(curSeg, nextT - segStarts[idx], false, 'none');
      clockRaf = requestAnimationFrame(tick);
    }

    const syncClockVisibility = () => {
      if (!playing || disposed) return;
      if (!isPlayVisible()) {
        if (clockRaf) {
          cancelAnimationFrame(clockRaf);
          clockRaf = 0;
        }
        lastTs = 0;
      } else if (!clockRaf) {
        lastTs = 0;
        clockRaf = requestAnimationFrame(tick);
      }
    };
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', syncClockVisibility, { signal });
    }
    if (typeof IntersectionObserver === 'function') {
      const playIo = new IntersectionObserver(
        (entries) => {
          const entry = entries.at(-1);
          if (!entry) return;
          stageIntersecting = entry.isIntersecting;
          syncClockVisibility();
        },
        { rootMargin: '240px 0px' },
      );
      playIo.observe(host);
      signal.addEventListener('abort', () => playIo.disconnect(), { once: true });
    }

    function startPlay(fromSeg = null, restart = false, scrollMode = 'follow') {
      if (clockRaf) {
        cancelAnimationFrame(clockRaf);
        clockRaf = 0;
      }
      if (fromSeg !== null) {
        locateInSeg(fromSeg, 0, false, scrollMode);
      } else if (curSeg === 0) {
        locateInSeg(1, 0, false, scrollMode);
      } else if (restart) {
        locateInSeg(curSeg, 0, false, scrollMode);
      } else {
        const sd = segDurs[curSeg - 1] || 1;
        const segElap = elapsed - segStarts[curSeg - 1];
        if (segElap >= sd - 0.15) {
          const nextSeg = curSeg < QWEN_SEGMENTS.length ? curSeg + 1 : 1;
          locateInSeg(nextSeg, 0, false, scrollMode);
        }
      }
      playing = true;
      lastTs = 0;
      const playBtn = $id('play');
      if (playBtn && playBtn.textContent !== '⏸ 暂停') playBtn.textContent = '⏸ 暂停';
      updateLiveState();
      if (isPlayVisible()) clockRaf = requestAnimationFrame(tick);
    }

    const markUserScroll = () => {
      userScrollUntil = performance.now() + 1400;
    };
    scroll.addEventListener('wheel', markUserScroll, { passive: true, signal });
    scroll.addEventListener('touchmove', markUserScroll, { passive: true, signal });

    scroll.addEventListener(
      'click',
      (ev) => {
        const vbtn = ev.target.closest('button[data-variant]');
        if (vbtn) {
          applyVariantSwitch(vbtn.dataset.variant, { notify: true });
          return;
        }
        const mboxEl = ev.target.closest('.mbox');
        if (mboxEl) {
          const n = Number(mboxEl.dataset.n);
          userScrollUntil = 0;
          startPlay(n, false, 'smooth');
          return;
        }
        const playEl = ev.target.closest('[data-play], [data-jump]');
        if (playEl) {
          const n = Number(playEl.dataset.play || playEl.dataset.jump);
          startPlay(n, false, 'if-needed');
          return;
        }
        const showEl = ev.target.closest('[data-show]');
        if (showEl) {
          pause();
          const n = Number(showEl.dataset.show);
          locateInSeg(n, segDurs[n - 1] ?? 0, false, 'if-needed');
          return;
        }
        const beatEl = ev.target.closest('.beats li');
        if (beatEl) {
          const n = Number(beatEl.dataset.seg);
          const bi = Number(beatEl.dataset.beat);
          const seg = QWEN_SEGMENTS[n - 1];
          const bs = beatsOf(seg, variant);
          let t = 0;
          for (let i = 0; i < bi; i++) t += bs[i]?.dur || 1;
          if (clockRaf) {
            cancelAnimationFrame(clockRaf);
            clockRaf = 0;
          }
          locateInSeg(n, t, false, 'if-needed');
          playing = true;
          lastTs = 0;
          const playBtn = $id('play');
          if (playBtn && playBtn.textContent !== '⏸ 暂停') playBtn.textContent = '⏸ 暂停';
          updateLiveState();
          if (isPlayVisible()) clockRaf = requestAnimationFrame(tick);
        }
      },
      { signal },
    );

    $id('play')?.addEventListener('click', () => (playing ? pause() : startPlay()), { signal });
    $id('replay')?.addEventListener('click', () => startPlay(curSeg || 1, true), { signal });
    $id('auto-next')?.addEventListener(
      'click',
      () => {
        autoNext = !autoNext;
        $id('auto-next')?.classList.toggle('on', autoNext);
        updateLiveState();
      },
      { signal },
    );
    const speedBtns = bar.querySelectorAll?.('.speed') ?? shadow.querySelectorAll('.speed');
    for (const btn of speedBtns) {
      btn.addEventListener(
        'click',
        () => {
          curSpeed = Number(btn.dataset.spd) || 1;
          const allBtns = bar.querySelectorAll?.('.speed') ?? shadow.querySelectorAll('.speed');
          for (const b of allBtns) b.classList.toggle('on', b === btn);
          updateLiveState();
        },
        { signal },
      );
    }
    $id('whole')?.addEventListener(
      'click',
      () => {
        pause();
        curSeg = 0;
        curBeat = 0;
        curBeatFrac = 0;
        elapsed = 0;
        syncUI(0);
      },
      { signal },
    );
    $id('prev')?.addEventListener(
      'click',
      () => {
        userScrollUntil = 0;
        if (curSeg <= 1) {
          startPlay(1, true, 'smooth');
          return;
        }
        startPlay(curSeg - 1, false, 'smooth');
      },
      { signal },
    );
    $id('next')?.addEventListener(
      'click',
      () => {
        userScrollUntil = 0;
        const n = Math.min(QWEN_SEGMENTS.length, curSeg + 1);
        startPlay(n, false, 'smooth');
      },
      { signal },
    );

    if (progEl) {
      let justDragged = false;
      const scrubTo = (clientX, targetEl = progEl) => {
        const r = (targetEl || progEl).getBoundingClientRect();
        if (!(r.width > 0)) return;
        const frac = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
        locateTime(frac * totalDuration, true, 'auto');
      };
      progEl.addEventListener(
        'click',
        (ev) => {
          if (justDragged) {
            justDragged = false;
            return;
          }
          pause();
          scrubTo(ev.clientX, ev.currentTarget || progEl);
        },
        { signal },
      );
      progEl.addEventListener(
        'pointerdown',
        (ev) => {
          draggingProg = true;
          justDragged = true;
          pause();
          try { progEl.setPointerCapture(ev.pointerId); } catch {}
          scrubTo(ev.clientX, ev.currentTarget || progEl);
        },
        { signal },
      );
      progEl.addEventListener(
        'pointermove',
        (ev) => {
          if (!draggingProg) return;
          scrubTo(ev.clientX, ev.currentTarget || progEl);
        },
        { signal },
      );
      const endDrag = (ev) => {
        if (!draggingProg) return;
        draggingProg = false;
        try { progEl.releasePointerCapture(ev.pointerId); } catch {}
        notifyStepChange(curSeg);
      };
      progEl.addEventListener('pointerup', endDrag, { signal });
      progEl.addEventListener('pointercancel', endDrag, { signal });
      progEl.addEventListener(
        'keydown',
        (ev) => {
          if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
            ev.preventDefault();
            pause();
            const dir = ev.key === 'ArrowRight' ? 1 : -1;
            locateTime(elapsed + dir * (ev.shiftKey ? 10 : 2), true, 'auto');
          } else if (ev.key === 'Home') {
            ev.preventDefault();
            pause();
            locateTime(0, true, 'auto');
          } else if (ev.key === 'End') {
            ev.preventDefault();
            pause();
            locateTime(totalDuration, true, 'auto');
          }
        },
        { signal },
      );
    }

    activeStepSetter = (nextStepRaw) => {
      const targetSeg = parseStepParam(nextStepRaw);
      if (targetSeg === curSeg) return true;
      pause();
      userScrollUntil = 0;
      if (targetSeg > 0) {
        locateInSeg(targetSeg, 0, true, 'auto');
      } else {
        curSeg = 0;
        curBeat = 0;
        curBeatFrac = 0;
        elapsed = 0;
        syncUI(0, true, 'none');
      }
      return true;
    };

    const restore = { ...preservedPlay };
    preservedPlay = { seg: restore.seg, normProg: 0, playing: false, autoNext: restore.autoNext, speed: curSpeed };
    const initStep = parseStepParam(restore.seg);
    if (initStep > 0) {
      const sd = segDurs[initStep - 1] || 1;
      locateInSeg(initStep, restore.normProg * sd, true, 'auto');
    } else {
      syncUI(0, true, 'none');
    }

    const seq = bootSeq;
    loadQwenStage()
      .then(({ mountQwenStage }) => {
        if (disposed || seq !== bootSeq) return;
        const stageHost = $id('stage');
        if (!stageHost) return;
        activeStage = mountQwenStage({
          host: stageHost,
          mode: 'play',
          variant,
          theme: currentTheme,
          siteMode,
          initialStep: curSeg,
          onVariantChange: (v) => {
            applyVariantSwitch(v, { notify: true });
          },
          onReload: () => boot(),
          onFirstFrame: notifyReady,
        });
        if (curSeg > 0) locateInSeg(curSeg, elapsed - segStarts[curSeg - 1], true, 'none');
        else syncUI(0, true, 'none');
        if (restore.playing) {
          const sd = curSeg > 0 ? segDurs[curSeg - 1] || 1 : 0;
          const segOff = curSeg > 0 ? elapsed - segStarts[curSeg - 1] : 0;
          if (curSeg > 0 && segOff < sd - 0.02) {
            playing = true;
            lastTs = 0;
            const playBtn = $id('play');
            if (playBtn) playBtn.textContent = '⏸ 暂停';
            updateLiveState();
            if (isPlayVisible()) clockRaf = requestAnimationFrame(tick);
          } else {
            startPlay();
          }
        }
      })
      .catch(() => {
        // Ignore aborted dynamic-import errors during rapid navigation or teardown.
      });
  }

  function boot() {
    if (disposed) return;
    if (viewId === 'arch') bootArch();
    else if (viewId === 'model') bootSolo('model');
    else if (viewId === 'layer') bootSolo('layer');
    else bootPlay();
  }
  boot();

  const applyTheme = (nextTheme) => {
    if (disposed) return;
    const normalized = nextTheme === 'basalt' ? 'basalt' : 'porcelain';
    if (normalized === currentTheme) return;
    currentTheme = normalized;
    qwenRoot.dataset.theme = currentTheme;
    qwenRoot.style.colorScheme = currentTheme === 'basalt' ? 'dark' : 'light';
    activeStage?.setTheme?.(currentTheme);
    activeArch?.setTheme?.(currentTheme);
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
    setTheme: applyTheme,
    setVariant(nextVariant) {
      return applyVariantSwitch(nextVariant, { notify: false });
    },
    setStep(nextStep) {
      if (disposed) return false;
      const targetSeg = parseStepParam(nextStep);
      lastNotifiedStep = targetSeg;
      preservedPlay = { ...preservedPlay, seg: targetSeg, normProg: 0, playing: false };
      if (viewId === 'play' && activeStepSetter) {
        return activeStepSetter(targetSeg);
      }
      return true;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      themeObserver?.disconnect();
      themeObserver = null;
      mountAc.abort();
      unmountActive();
      styleEl.remove();
      qwenRoot.remove();
    },
  };
}
