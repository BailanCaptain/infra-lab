// ShadowRoot stylesheets for native GLM-5.3-Flash views (play / model / layer / arch).
// Calibrated to Silicon Monograph x Optical Precision Instrument (Archival Alabaster / 4-Stratum Anodized Basalt).

export const SHARED_THEME_CSS = `
:host{display:block;width:100%;height:100%;contain:layout style}
*,*::before,*::after{box-sizing:border-box}
.glm-root{
  width:100%;height:100%;position:relative;overflow:hidden;-webkit-font-smoothing:antialiased;
  font-family:var(--font-sans,var(--journey-font-sans,"IBM Plex Sans","Noto Sans SC",system-ui,sans-serif));
  --mono:var(--font-mono,var(--journey-font-mono,"IBM Plex Mono","Noto Sans SC",ui-monospace,monospace));
  --bg-canvas:#F7F6F2;--bg-sheet:#FCFBF9;--bg-recess:#EFECE6;--bg-elevated:#FFFFFF;
  --hairline:rgba(17,19,21,.09);--hairline-strong:rgba(17,19,21,.18);
  --ink-primary:#111315;--ink-secondary:#4E555E;--ink-tertiary:#848C96;--ink-inverse:#FCFBF9;
  --btn-primary-bg:#141619;--btn-primary-hover:#262A30;--btn-primary-ink:#FCFBF9;--btn-primary-border:#141619;--btn-primary-shadow:0 1px 2px rgba(17,19,21,.14);
  --tab-active-bg:#141619;--tab-active-ink:#FCFBF9;--tab-active-border:#141619;--tab-active-shadow:0 1px 2px rgba(17,19,21,.12);
  --muted:var(--ink-tertiary);--signal:#E04F26;
  --ch-token:#0B877D;--ch-token-wash:#E6F5F3;--ch-weight:#C07A10;--ch-weight-wash:#FDF4E3;
  --ch-kv:#3658D8;--ch-kv-wash:#EBEEF9;--ch-comm:#8F3AB8;--ch-comm-wash:#F5ECFA;
  --arch-bg:#F7F6F2;--arch-surface:#FCFBF9;--arch-header-bg:#F7F6F2;--arch-sunken:#EFECE6;
  --arch-line:#E2E0DA;--arch-line-strong:#CAC7BE;--arch-ink:#111315;--arch-ink-2:#4E555E;--arch-muted:#848C96;--arch-arrow:#4E555E;--arch-highlight:#E04F26;
  --arch-neutral:#46544f;--arch-neutral-mid:#aeb8b3;--arch-neutral-soft:#f2f4f2;--arch-neutral-wash:#f7f8f6;--arch-neutral-ink:#222c28;
  --arch-embed:#4d6778;--arch-embed-mid:#9cb0bd;--arch-embed-soft:#edf2f5;--arch-embed-wash:#f5f8fa;--arch-embed-ink:#253844;
  --arch-resid:#6f5e76;--arch-resid-rail:#8d7b94;--arch-resid-mid:#b6a8bc;--arch-resid-soft:#f2eef4;--arch-resid-wash:#f8f6f9;--arch-resid-ink:#3c3042;
  --arch-norm:#787262;--arch-norm-mid:#beb8a8;--arch-norm-soft:#f3f1ec;--arch-norm-wash:#f9f8f5;--arch-norm-ink:#3e3a30;
  --arch-kda:#0B877D;--arch-kda-mid:#8eb3a7;--arch-kda-soft:#E6F5F3;--arch-kda-wash:#F2FAF9;--arch-kda-ink:#0B5E57;
  --arch-attn:#3658D8;--arch-attn-mid:#9aaac2;--arch-attn-soft:#EBEEF9;--arch-attn-wash:#F4F6FC;--arch-attn-ink:#20378F;
  --arch-dense:#556e4e;--arch-dense-mid:#a1b69b;--arch-dense-soft:#edf2eb;--arch-dense-wash:#f6f9f5;--arch-dense-ink:#2b3c27;
  --arch-router:#8c5650;--arch-router-mid:#c49c97;--arch-router-soft:#f6eceb;--arch-router-wash:#fbf6f5;--arch-router-ink:#4d2925;
  --arch-expert:#C07A10;--arch-expert-mid:#bfa989;--arch-expert-soft:#FDF4E3;--arch-expert-wash:#FEF9F0;--arch-expert-ink:#7A4B06;
  --arch-mtp:#6e6259;--arch-mtp-mid:#b5aaa1;--arch-mtp-soft:#f2efec;--arch-mtp-wash:#f8f6f5;--arch-mtp-ink:#3b332d;
  --arch-cache:#566370;--arch-cache-mid:#9aa5b1;--arch-cache-soft:#edf0f3;--arch-cache-wash:#f5f7f9;--arch-cache-ink:#29323b;
  background:var(--bg-canvas);color:var(--ink-primary)
}
.glm-root button,.glm-root input,.glm-root select,.glm-root textarea{font-family:inherit}
.glm-root code,.glm-root kbd{font-family:var(--mono);font-variant-ligatures:none}
.glm-root svg text{font-family:var(--font-sans,var(--journey-font-sans,"IBM Plex Sans","Noto Sans SC",system-ui,sans-serif))}
.glm-root .dot-shape table{font-family:var(--mono)!important;font-variant-ligatures:none}
`;

export const STAGE_CSS = `
#stage{position:relative;width:100%;height:100%;overflow:hidden;background:var(--bg-canvas);background-image:radial-gradient(rgba(17,19,21,.036) 1px,transparent 1px);background-size:24px 24px}
#stage canvas{position:absolute;inset:0;display:block;width:100%;height:100%}
.l{position:absolute;white-space:nowrap;font-size:12px;line-height:1.32;color:var(--ink-primary);pointer-events:none;text-shadow:0 0 4px var(--bg-canvas),0 0 6px var(--bg-canvas),0 1px 2px var(--bg-canvas)}
.l.c{transform:translate(-50%,-50%)}.l.b{transform:translate(-50%,0)}.l.t{transform:translate(-50%,-100%)}.l.r{transform:translate(0,-50%)}.l.rr{transform:translate(-100%,-50%)}
.l.tl{transform:translate(0,-100%)}.l.bl{transform:translate(0,0)}.l.tr{transform:translate(-100%,-100%)}.l.br{transform:translate(-100%,0)}
.l b{font-weight:700;color:var(--ink-primary)}
.l i{font-style:normal;color:var(--ink-secondary);font:500 11px var(--mono);font-variant-numeric:tabular-nums;font-variant-ligatures:none}
.l.big{font-size:15px;font-weight:700}.l.off{display:none!important}
.dotlayer{position:absolute;inset:0;pointer-events:none;z-index:3}
.dotlayer>div{position:absolute;display:none;white-space:nowrap;transform:translate(-50%,-50%)}
.dotlines{position:absolute;inset:0;width:100%;height:100%;overflow:visible;z-index:2;shape-rendering:geometricPrecision}
.dotlines path.dl-halo{fill:none;stroke:color-mix(in srgb,var(--bg-canvas) 94%,transparent);stroke-width:4.4;stroke-linecap:round;stroke-linejoin:round;display:none}
.dotlines path.dl-halo.o{stroke-width:5}
.dotlines path.dl{fill:none;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;display:none}
.dotlines path.dl.dim{stroke:var(--ink-tertiary);stroke-width:1.15;stroke-dasharray:3.2 2.6}
.dotlines path.dl.o{stroke:var(--dot-out,var(--signal));stroke-width:2.15;marker-end:url(#dotarrow)}
.dot-dim{font:600 11px var(--mono);font-variant-numeric:tabular-nums;font-variant-ligatures:none;color:var(--ink-primary);background:color-mix(in srgb,var(--bg-elevated) 96%,transparent);border:1px solid var(--hairline-strong);padding:1.5px 6px;border-radius:4px;z-index:3}
.dot-card{background:color-mix(in srgb,var(--bg-elevated) 97%,transparent);border:1px solid var(--hairline-strong);border-top:2.5px solid var(--dot-accent,var(--signal));border-radius:8px;box-shadow:0 10px 28px rgba(17,19,21,.1);padding:10px 14px;z-index:6}
.dot-card>div{white-space:normal}
.dot-shape{font:12px/1.55 inherit;color:var(--ink-secondary);margin-top:4px;padding-left:44px;text-indent:-44px}
.dot-shape>i{display:inline-block;min-width:40px;padding:0 4px;margin-right:4px;text-indent:0;font-style:normal;font-weight:700;font-size:10.5px;color:var(--ch-token);background:var(--ch-token-wash);border-radius:3px;text-align:center;line-height:1.45;white-space:nowrap}
.dot-shape b{font:600 11.5px var(--mono);color:var(--ink-primary);white-space:nowrap;font-variant-numeric:tabular-nums;font-variant-ligatures:none}
.dot-formula{font:500 12.8px var(--mono);color:var(--ink-primary);font-variant-numeric:tabular-nums;font-variant-ligatures:none}
.dot-pill{background:color-mix(in srgb,var(--bg-elevated) 98%,transparent);border:1px solid var(--hairline-strong);border-radius:6px;box-shadow:0 6px 18px rgba(17,19,21,.09);padding:5px 11px;z-index:8}
.dot-pill>div{white-space:nowrap}
.dot-formula b{font-weight:700;color:var(--ink-primary)}
.dot-formula .stk>div{text-align:right;line-height:19px}
.dot-formula .stk .role{font:11px inherit;color:var(--ink-tertiary);margin-right:3px}
.dot-formula .stk .val{text-align:left;border-top:1px solid var(--hairline);margin-top:3px;padding-top:3px;color:var(--ink-primary)}
.dot-formula .sw{display:inline-block;vertical-align:middle;border-radius:2px;border:1px solid var(--hairline-strong);margin:0 3px}
.dot-formula .sw.row{width:24px;height:8px}.dot-formula .sw.col{width:8px;height:17px}
.dot-tag{font:700 13px/1.35 inherit;color:var(--ink-primary);letter-spacing:-.01em}
.dot-cell{width:13px;height:13px;border-radius:3px;border:1.3px solid;box-shadow:0 2px 5px rgba(17,19,21,.14);z-index:7;color:#111315}
.dot-cell:not(:empty){width:auto;height:auto;min-width:16px;padding:1.5px 6px;border-radius:4px;font:600 10.8px/14px var(--mono);color:#111315;font-variant-numeric:tabular-nums;font-variant-ligatures:none}
.dot-cell.drop{z-index:9}
.dot-incoming{width:154px;min-height:38px;border:1px solid var(--hairline-strong);border-left:2.5px solid var(--ch-comm);border-radius:6px;background:var(--bg-elevated);color:var(--ink-primary);text-align:center;font:11px/16px inherit;padding:3px 6px;z-index:4}
.dot-incoming b{font:600 10.5px var(--mono)}
.dot-target{width:14px;height:14px;border-radius:3px;background:var(--bg-elevated);box-shadow:0 0 0 2px color-mix(in srgb,var(--bg-canvas) 90%,transparent),0 2px 6px rgba(17,19,21,.14);z-index:4}
.dot-target svg{display:block;width:100%;height:100%;overflow:visible}
.dot-target-label{font:600 10.5px/16px var(--mono);color:var(--ink-primary);background:var(--bg-elevated);border:1px solid var(--hairline-strong);border-radius:4px;padding:1px 5px;z-index:4}
.dot-expert-plane{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:1}
.dot-expert-plane path{stroke-width:1.5;fill-opacity:.14}
.dot-source{min-width:120px;padding:1px 7px;font:600 10.5px/18px inherit;color:var(--ink-primary);text-align:center;background:var(--bg-elevated);border:1px solid var(--hairline-strong);border-bottom:2px solid;border-radius:4px;z-index:4}
.dot-anchor{width:7px;height:7px;border:1.5px solid var(--bg-elevated);border-radius:50%;z-index:5}
.dot-x{font:700 12px var(--mono);color:var(--ink-tertiary);z-index:7}
.dot-txt{font:12px var(--mono);color:var(--ink-secondary);font-variant-numeric:tabular-nums;z-index:7}
.dot-txt b{color:var(--ink-primary)}
.dot-note{font-size:12px;color:var(--ink-secondary);z-index:7}
.dot-sumline{font-size:12.5px;color:var(--ink-primary);z-index:7}.dot-sumline b{font:700 13px var(--mono)}
.tok-badge{font:600 10.8px/1.2 inherit;color:var(--ink-primary);background:var(--bg-elevated);border:1px solid var(--hairline-strong);border-radius:4px;padding:2px 6px;text-align:center;z-index:4}
.tok-badge i{display:block;font:600 9.5px/1.15 var(--mono);color:var(--ink-tertiary);font-variant-numeric:tabular-nums}
.tok-badge.active{border-color:var(--signal);border-width:1.5px;background:var(--bg-elevated);color:var(--signal)}
#stage.short .dot-card{padding:6px 10px;border-radius:6px}#stage.short .dot-tag{font-size:12px;line-height:1.22}
#stage.short .dot-shape{font-size:10.8px;line-height:1.34;margin-top:3px;padding-left:40px;text-indent:-40px}
#stage.short .dot-shape>i{min-width:36px;font-size:10px;line-height:1.3}#stage.short .dot-shape b{font-size:10.8px}
#stage.short .dot-pill{padding:4px 8px;border-radius:4px}#stage.short .dot-formula{font-size:11px}
#stage.short .dot-formula .stk>div{line-height:15px}#stage.short .dot-formula .stk .role{font-size:10.5px}
#stage.short .dot-cell{width:11px;height:11px}#stage.short .dot-txt,#stage.short .dot-note,#stage.short .dot-sumline,#stage.short .dot-sumline b{font-size:10.8px;line-height:1.24}
#stage.micro .dot-shape.all{display:none}#stage.micro .dot-card{padding:5px 8px;border-radius:6px}#stage.micro .dot-tag{font-size:11px;line-height:1.18}
#stage.micro .dot-shape{font-size:10px;line-height:1.26;margin-top:2px;padding-left:32px;text-indent:-32px}
#stage.micro .dot-shape>i{min-width:28px;font-size:9.2px;line-height:1.25}#stage.micro .dot-shape b{font-size:10px}
#stage.micro .dot-pill{padding:3px 7px;border-radius:4px}#stage.micro .dot-formula{font-size:10px}
#stage.micro .dot-formula .stk>div{line-height:13.5px}#stage.micro .dot-formula .stk .role{font-size:9.5px}
#stage.micro .dot-source{min-width:96px;font-size:9.8px;padding:1px 6px}
#stage.inseg .l:not(.seg):not([data-elided-active="1"]){display:none!important}
#hint{position:absolute;left:14px;bottom:12px;font:500 11px var(--mono);color:var(--ink-secondary);background:color-mix(in srgb,var(--bg-elevated) 90%,transparent);border:1px solid var(--hairline-strong);border-radius:4px;padding:3px 8px;pointer-events:none;z-index:2}
#stage.short #hint{display:none}
.l.word{font-size:12px;color:var(--ink-secondary);font-weight:500}.l.word.stag{font-size:11px;margin-top:-17px}.l.word.compact{font-size:11px}
.l.word.now{color:var(--signal);font-weight:700;background:var(--bg-elevated);border:1px solid var(--signal);border-radius:4px;padding:0 4px;text-shadow:none}
.l.word.narrow{display:none!important}
.l.card,.l.strip span{font-size:12px;text-align:center;line-height:1.26;background:color-mix(in srgb,var(--bg-elevated) 95%,transparent);border:1px solid var(--hairline-strong);border-radius:4px;padding:2px 6px;color:var(--ink-primary);text-shadow:none}
.l.card i,.l.strip i{display:block;font-size:10px;color:var(--ink-secondary)}.l.card.q{border-style:dashed;color:var(--ink-secondary)}
.l.strip{display:flex;gap:4px;text-shadow:none}
#stage.far .l{font-size:10px;color:var(--ink-secondary)}#stage.far .l b{font-weight:600}#stage.far .l i{display:none}#stage.far .l.big{font-size:11px;font-weight:700}
#stage.far .l.strip{gap:2px}#stage.far .l.strip span,#stage.far .l.card{font-size:9.8px;padding:0 3px;line-height:1.35;border-color:var(--hairline);background:color-mix(in srgb,var(--bg-sheet) 88%,transparent);color:var(--ink-secondary)}
#stage.far .l.minor,#stage.compact-in .l.in-micro,#stage.far .l.layer-mid,#stage.ultrafar .l.layer-col-mid,#stage.far .l.inner{display:none!important}
#stage.far .l.out-head{transform:translate(-100%,3px)}#stage.far .l.vocab-head br,#stage.far .l.mtp-head br{display:none}
#legend{position:absolute;left:0;right:0;bottom:0;font-size:11.5px;line-height:1.6;background:color-mix(in srgb,var(--bg-sheet) 94%,transparent);backdrop-filter:blur(8px);padding:7px 16px 8px;border-top:1px solid var(--hairline-strong);color:var(--ink-secondary);z-index:2;max-height:30vh;overflow-y:auto}
#legend h1{display:inline;font-size:12px;margin:0 8px 0 0;color:var(--ink-primary)}
#legend .k{display:inline-block;width:11px;height:11px;border-radius:2px;border:1px solid var(--hairline-strong);margin:0 4px -1.5px 9px}
.l.elided-gap{line-height:1}
#views{position:absolute;right:14px;top:10px;font-size:12px;text-align:right;z-index:2;color:var(--ink-secondary)}
#views div{margin-bottom:5px}.glm-root[data-site] #views .cross-views{display:none}
#title{position:absolute;left:14px;top:10px;font-size:16px;font-weight:650;letter-spacing:-.01em;max-width:calc(100% - 540px);background:color-mix(in srgb,var(--bg-elevated) 92%,transparent);backdrop-filter:blur(10px);border:1px solid var(--hairline-strong);border-left:2.5px solid var(--signal);padding:7px 12px;border-radius:6px;color:var(--ink-primary);z-index:2}
.glm-root[data-view="layer"] #title{max-width:calc(100% - 620px)}
#title i{display:block;font-style:normal;font-size:11.8px;line-height:1.48;font-weight:400;color:var(--ink-secondary);margin-top:3px;white-space:normal}
#views a{display:inline-block;margin-left:4px;padding:3px 9px;border:1px solid var(--hairline-strong);border-radius:4px;color:var(--ink-secondary);font-size:11.5px;font-weight:500;text-decoration:none;background:color-mix(in srgb,var(--bg-elevated) 92%,transparent);transition:border-color 120ms ease,background 120ms ease,color 120ms ease;cursor:pointer}
#views a:hover{border-color:var(--ink-secondary);color:var(--ink-primary);background:var(--bg-recess)}
#views a.on{background:var(--tab-active-bg);color:var(--tab-active-ink);border-color:var(--tab-active-border);box-shadow:var(--tab-active-shadow);font-weight:600}
#tensor-tip{position:absolute;left:14px;bottom:56px;max-width:min(440px,calc(100% - 28px));background:color-mix(in srgb,var(--bg-elevated) 96%,transparent);border:1px solid var(--hairline-strong);border-left:2.5px solid var(--signal);border-radius:6px;padding:8px 12px;font-size:12px;line-height:1.45;color:var(--ink-primary);z-index:3;pointer-events:none}
#tensor-tip[hidden]{display:none}
#tensor-tip .tt-hd{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:3px}
#tensor-tip .tt-role{font:600 10px/1.35 var(--mono);padding:1px 6px;border-radius:3px;background:var(--ch-token-wash);color:var(--ch-token);border:1px solid var(--hairline)}
#tensor-tip .tt-role.wt{background:var(--ch-weight-wash);color:var(--ch-weight)}
#tensor-tip .tt-role.cache{background:var(--ch-kv-wash);color:var(--ch-kv)}
#tensor-tip .tt-name{font-weight:650;font-size:12.5px;color:var(--ink-primary)}
#tensor-tip .tt-code{font:500 10.8px var(--mono);color:var(--ink-tertiary)}
#tensor-tip .tt-dim{font:600 11px var(--mono);color:var(--ink-primary);margin-bottom:2px;font-variant-numeric:tabular-nums}
#tensor-tip .tt-note{color:var(--ink-secondary);font-size:11.4px}
@media (max-width:920px){
  #stage>#title{position:relative;left:auto;top:auto;max-width:none;margin:8px 10px 0;padding:6px 10px;font-size:14.5px;line-height:1.3}
  #stage>#title i{font-size:11.5px;line-height:1.35;margin-top:2px;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
  #stage>#views{position:relative;right:auto;top:auto;margin:6px 10px 0;text-align:left;font-size:11.5px}
  #stage>#views div{margin-bottom:4px}#stage>#views a{margin:0 4px 3px 0;padding:2px 7px}
  #legend{padding:5px 12px 7px;font-size:11px;line-height:1.45}
  #tensor-tip{left:10px;right:10px;bottom:50px;max-width:none;padding:6px 10px;font-size:11.5px}
  .glm-root[data-view="layer"] #stage.far .l i,.glm-root[data-view="layer"] #stage.far .l br{display:none}
}
@media (max-width:560px){
  #stage:not(.inseg) .l{font-size:10.5px}#stage:not(.inseg) .l i{font-size:9.8px}
  #stage:not(.inseg) .l.strip{gap:2px}#stage:not(.inseg) .l.strip span{font-size:10px;padding:1px 3px}#stage:not(.inseg) .l.strip i{font-size:8.8px}
}
`;


export const CHAPTER_CSS = `
#app{display:grid;grid-template-columns:minmax(360px,min(36%,456px)) 1fr;height:100%;width:100%}
#left{display:flex;flex-direction:column;min-height:0;border-right:1px solid var(--hairline-strong);background:var(--bg-sheet)}
#scroll{flex:1;overflow-y:auto;padding:16px 18px 36px;scroll-behavior:smooth}
#right{position:relative;min-width:0;min-height:0;overflow:hidden;background:var(--bg-canvas)}
#right #stage{position:absolute;inset:0;width:100%;height:100%}

.kicker{font:600 10.5px var(--mono);font-variant-ligatures:none;color:var(--signal);letter-spacing:.08em;text-transform:uppercase}
#left h1{font-size:18px;font-weight:650;margin:4px 0 6px;line-height:1.35;letter-spacing:-.01em;color:var(--ink-primary)}
p.sub{color:var(--ink-secondary);font-size:12.8px;line-height:1.6;margin:0 0 6px}
.note{color:var(--ink-tertiary);font-size:11.5px;line-height:1.55;margin:0 0 12px}

#right:has(#bar) #hint{top:12px;right:16px;left:auto;bottom:auto}
#right:has(#bar) #tensor-tip{bottom:136px}
#scroll::-webkit-scrollbar,#scroll .beats.many::-webkit-scrollbar,.glm-arch-scroll::-webkit-scrollbar,#legend::-webkit-scrollbar{width:5px;height:5px}
#scroll::-webkit-scrollbar-track,#scroll .beats.many::-webkit-scrollbar-track,.glm-arch-scroll::-webkit-scrollbar-track,#legend::-webkit-scrollbar-track{background:transparent}
#scroll::-webkit-scrollbar-thumb,#scroll .beats.many::-webkit-scrollbar-thumb,.glm-arch-scroll::-webkit-scrollbar-thumb,#legend::-webkit-scrollbar-thumb{background:var(--hairline-strong);border-radius:3px}
#scroll::-webkit-scrollbar-thumb:hover,#scroll .beats.many::-webkit-scrollbar-thumb:hover,.glm-arch-scroll::-webkit-scrollbar-thumb:hover,#legend::-webkit-scrollbar-thumb:hover{background:var(--ink-tertiary)}
@supports not selector(::-webkit-scrollbar){#scroll,#scroll .beats.many,.glm-arch-scroll,#legend{scrollbar-width:thin;scrollbar-color:var(--hairline-strong) transparent}}

/* Precision Blueprint Block Schematic ARCHITECTURE MAP */
#map{border:1px solid var(--hairline-strong);border-radius:8px;background:var(--bg-canvas);padding:10px 11px;margin-bottom:10px}
#map .mh{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:8px;gap:8px}
#map .mh b{font:600 10.8px var(--mono);letter-spacing:.05em;color:var(--ink-primary)}
#map .mh span{font:400 10px var(--mono);color:var(--ink-tertiary)}
.mrow{display:grid;align-items:center;gap:0;margin:5px 0}
.mrow-in{grid-template-columns:38px minmax(0,1fr) 10px minmax(0,1fr) 10px minmax(0,1fr)}
.mrow-layer{grid-template-columns:38px minmax(0,1fr) 10px minmax(0,1fr) 10px minmax(0,1.42fr) 10px minmax(0,1fr)}
.mrow-out{grid-template-columns:38px minmax(0,1fr) 10px minmax(0,1fr) 10px minmax(0,1fr) 10px minmax(0,1fr)}
.mlab{font:500 10px var(--mono);color:var(--ink-tertiary);white-space:nowrap}
.mlayer{border:1px dashed var(--hairline-strong);border-radius:6px;padding:7px 8px;margin:7px 0;background:var(--bg-recess)}
.mlayer .top{display:flex;align-items:center;justify-content:space-between;gap:5px;flex-wrap:nowrap;font-size:10.4px;color:var(--ink-tertiary);margin:0 0 6px}
.mlayer .top b{font:600 10.6px var(--mono);color:var(--ink-primary);white-space:nowrap;flex:none}
.mlayer .kinds{display:flex;align-items:center;gap:3px;flex-wrap:nowrap;min-width:0}
.kind{border:1px solid var(--hairline-strong);border-radius:4px;padding:1.5px 5px;background:var(--bg-sheet);cursor:pointer;color:var(--ink-secondary);font:500 9.8px var(--mono);font-variant-numeric:tabular-nums;white-space:nowrap;transition:border-color 120ms ease,background 120ms ease,color 120ms ease}
.kind:hover{border-color:var(--ink-secondary);color:var(--ink-primary);background:var(--bg-elevated)}
.kind.todo{opacity:.48}
.kind.cur{border-color:var(--signal);background:var(--bg-elevated);color:var(--signal);font-weight:600}
#map .box{--dot:var(--ink-tertiary);min-width:0;min-height:27px;border-radius:4px;display:inline-flex;align-items:center;justify-content:center;gap:4px;font-size:10.6px;font-weight:500;letter-spacing:-.01em;color:var(--ink-primary);background:var(--bg-sheet);border:1px solid var(--hairline-strong);cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:3px 4px;transition:border-color 120ms ease,background 120ms ease,color 120ms ease,box-shadow 120ms ease}
#map .box::before{content:"";width:5px;height:5px;border-radius:50%;flex:none;background:var(--dot);opacity:.88}
#map .box[data-comp="embed"],#map .box[data-comp="kda"]{--dot:var(--ch-token)}
#map .box[data-comp="attn"]{--dot:var(--ch-kv)}
#map .box[data-comp="dense"],#map .box[data-comp="expert"],#map .box[data-comp="router"]{--dot:var(--ch-weight)}
#map .box[data-comp="resid"]{--dot:var(--ch-comm)}
#map .box[data-comp="norm"]{--dot:var(--ink-tertiary)}
#map .box.todo{opacity:.42}
#map .box:hover{background:var(--bg-elevated);border-color:var(--ink-secondary)}
#map .box.cur{border-color:var(--signal);background:var(--bg-elevated);color:var(--signal);font-weight:650;box-shadow:0 0 0 1px color-mix(in srgb,var(--signal) 28%,transparent)}
#map .box.cur::before{background:var(--signal);opacity:1}
.pair{min-width:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:3px}
.arr{text-align:center;color:var(--ink-tertiary);font:400 10px var(--mono);user-select:none}

/* Segment Narrative Rail */
.part{margin:18px 0 6px;padding-bottom:4px;border-bottom:1px solid var(--hairline);font-size:13px;font-weight:650;color:var(--ink-primary);display:flex;gap:7px;align-items:center;flex-wrap:wrap}
.part span{font:600 10.5px var(--mono);color:var(--ink-primary);background:var(--bg-recess);border:1px solid var(--hairline-strong);padding:1px 6px;border-radius:4px}
#scroll .row{display:flex;flex-wrap:wrap;gap:8px;align-items:baseline;padding:5px 8px;border-radius:6px;font-size:12px;color:var(--ink-tertiary)}
#scroll .row .n{font:11px var(--mono);color:var(--ink-tertiary);flex:none;width:20px}
#scroll .row .t{color:var(--ink-secondary);flex:none}
#scroll .row .io{flex:1 1 100%;font-size:11.5px}
#scroll .row .todo-tag{font-size:10.5px;color:var(--ink-tertiary);flex:none}

#scroll .seg{background:var(--bg-canvas);border:1px solid var(--hairline);border-radius:6px;padding:10px 12px;margin:7px 0;scroll-margin-top:10px;transition:border-color 140ms ease,background 140ms ease}
#scroll .seg:hover{border-color:var(--hairline-strong)}
#scroll .seg.cur{border-color:var(--signal);border-left:2.5px solid var(--signal);background:var(--bg-elevated)}
#scroll .seg .hd{display:flex;align-items:baseline;gap:8px;cursor:pointer}
#scroll .seg .n{font:700 11px var(--mono);font-variant-numeric:tabular-nums;color:var(--signal);flex:none;width:20px}
#scroll .seg .t{font-weight:650;font-size:13.5px;color:var(--ink-primary);flex:1;letter-spacing:-.01em}
#scroll .flow{display:flex;flex-wrap:wrap;align-items:center;gap:4px 5px;margin:7px 0 5px 28px;font-size:11px}
#scroll .flow span{background:var(--bg-recess);border:1px solid var(--hairline);border-radius:4px;padding:1.5px 6px;font:400 10.8px var(--mono);font-variant-numeric:tabular-nums;font-variant-ligatures:none;color:var(--ink-secondary)}
#scroll .flow em{font-style:normal;color:var(--ink-tertiary)}
#scroll .seg p{font-size:12.6px;line-height:1.62;margin:6px 0 6px 28px;color:var(--ink-secondary)}
#scroll .seg p b{font-weight:650;color:var(--ink-primary)}
#scroll .beats-meta{margin:8px 0 4px 28px;font:600 10.5px var(--mono);color:var(--ink-tertiary);display:flex;justify-content:space-between}
#scroll .beats{list-style:none;margin:7px 0 5px 28px;padding:0;counter-reset:b}
#scroll .beats.many{margin-top:2px;max-height:200px;overflow-y:auto;border:1px solid var(--hairline);border-radius:6px;padding:4px 5px;background:var(--bg-sheet)}
#scroll .beats li{counter-increment:b;font-size:11.8px;line-height:1.48;padding:3px 7px 3px 26px;position:relative;border-radius:4px;color:var(--ink-tertiary);cursor:pointer;transition:background 100ms ease,color 100ms ease}
#scroll .beats li:hover{background:var(--bg-recess);color:var(--ink-primary)}
#scroll .beats li::before{content:counter(b);position:absolute;left:5px;top:4px;width:16px;height:16px;border-radius:4px;border:1px solid var(--hairline-strong);font:600 9.8px/14px var(--mono);text-align:center}
#scroll .beats li.done{color:var(--ink-secondary)}
#scroll .beats li.done::before{background:var(--bg-recess);border-color:var(--ink-tertiary);color:var(--ink-secondary)}
#scroll .beats li.now{color:var(--ink-primary);background:var(--bg-recess);font-weight:600}
#scroll .beats li.now::before{background:var(--signal);border-color:var(--signal);color:#fff}
#scroll .seg details{margin:6px 0 0 28px;font-size:11.4px;color:var(--ink-tertiary);line-height:1.55}
#scroll .seg details summary{cursor:pointer;width:max-content;max-width:100%;font-weight:500}
#scroll .seg code{font:400 10.8px var(--mono);background:var(--bg-recess);padding:1px 4px;border-radius:3px;color:var(--ink-primary)}
#scroll .go{display:flex;flex-wrap:wrap;gap:6px;margin:9px 0 0 28px}
#scroll .panel2d{margin:8px 0 5px 28px;border-radius:6px;background:var(--bg-sheet);border:1px solid var(--hairline-strong);padding:6px 6px 3px;overflow-x:auto;scrollbar-width:thin;display:none}
#scroll .seg.cur .panel2d{display:block}
.panel2d svg{display:block;height:auto;max-width:none}
.panel2d svg text{font-family:var(--font-sans,var(--journey-font-sans,"IBM Plex Sans","Noto Sans SC",sans-serif))}
.panel2d svg text.mono{font-family:var(--mono);font-variant-numeric:tabular-nums}
.panel2d .box2{opacity:.36;transition:opacity 180ms ease}
.panel2d .box2.seg2,.panel2d .box2.io{opacity:1}
.panel2d .box2.now rect{stroke:var(--signal)!important;stroke-width:2.2!important}

/* Floating Machined Glass Cinema Transport Pod in #right */
.btn{height:27px;padding:0 9px;font:500 11px var(--mono);font-variant-numeric:tabular-nums;font-variant-ligatures:none;border:1px solid var(--hairline-strong);border-radius:4px;background:var(--bg-recess);color:var(--ink-secondary);cursor:pointer;display:inline-flex;align-items:center;justify-content:center;transition:border-color 120ms ease,background 120ms ease,color 120ms ease}
.btn:hover{border-color:var(--ink-secondary);color:var(--ink-primary);background:var(--bg-elevated)}
.btn.on{border-color:var(--signal);color:var(--signal);background:var(--bg-elevated);font-weight:600}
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
#bar .now{flex:1;min-width:130px;font-size:12px;font-weight:650;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--ink-primary)}
#bar .now i{font:700 10.8px var(--mono);font-style:normal;color:var(--signal);margin-right:5px}
#bar .say{font-size:11.6px;color:var(--ink-secondary);min-height:17px;margin:5px 0 6px;line-height:1.42}
#prog{height:5px;background:var(--bg-recess);border:1px solid var(--hairline);border-radius:2px;margin:6px 0 3px;position:relative;cursor:ew-resize;overflow:hidden}
#prog i{position:absolute;left:0;top:0;bottom:0;background:var(--signal);border-radius:1px}
#prog u{position:absolute;top:0;bottom:0;width:1.5px;background:var(--bg-sheet);opacity:.85}
#time{font:500 11px var(--mono);color:var(--ink-tertiary);font-variant-numeric:tabular-nums;font-variant-ligatures:none}
#bar .k{font:500 10.5px var(--mono);color:var(--ink-tertiary)}
#play{min-width:72px}

.glm-root[data-inline] #app{grid-template-columns:1fr;grid-template-rows:minmax(0,1fr)}
.glm-root[data-inline] #left{display:none}
.glm-root[data-inline] #right{display:flex;flex-direction:column;min-height:0}
.glm-root[data-inline] #right #stage{position:relative;inset:auto;flex:1;min-height:0}
.glm-root[data-inline] #right>#bar{position:static;left:auto;bottom:auto;transform:none;width:auto;border-radius:0;border-width:1px 0 0;background:var(--bg-sheet);backdrop-filter:none;box-shadow:none;padding:8px 12px 9px}
@media (min-width:1720px){
  #app{grid-template-columns:minmax(410px,min(33%,540px)) 1fr}
  #scroll{padding:20px 24px 44px}
  #left h1{font-size:20.5px}
  p.sub{font-size:14px;line-height:1.64}
  .note{font-size:12.5px}
  #map{padding:12px 13px}
  #map .mh b{font-size:11.5px}
  #map .mh span{font-size:10.6px}
  .mrow-in{grid-template-columns:44px minmax(0,1fr) 12px minmax(0,1fr) 12px minmax(0,1fr)}
  .mrow-layer{grid-template-columns:44px minmax(0,1fr) 12px minmax(0,1fr) 12px minmax(0,1.42fr) 12px minmax(0,1fr)}
  .mrow-out{grid-template-columns:44px minmax(0,1fr) 12px minmax(0,1fr) 12px minmax(0,1fr) 12px minmax(0,1fr)}
  .mlab{font-size:11px}
  .mlayer .top b{font-size:11.4px}
  .kind{font-size:10.8px;padding:2px 7px}
  #map .box{font-size:11.8px;min-height:30px;padding:3px 6px}
  .part{font-size:14.2px}
  #scroll .seg{padding:12px 15px;margin:9px 0}
  #scroll .seg .t{font-size:15px}
  #scroll .seg p{font-size:14.5px;line-height:1.66}
  #scroll .flow span{font-size:11.6px}
  #scroll .beats li{font-size:13.2px;line-height:1.54}
  #right>#bar{width:min(820px,calc(100% - 48px));bottom:22px;padding:11px 16px 12px}
  #bar .now{font-size:13px}
  #bar .say{font-size:12.6px}
  #time{font-size:11.6px}
  .btn{height:29px;font-size:11.8px;padding:0 10px}
}
@media (min-width:2200px){
  #app{grid-template-columns:minmax(470px,min(31%,600px)) 1fr}
  #scroll{padding:24px 28px 52px}
  #left h1{font-size:22.5px}
  p.sub{font-size:15px}
  .note{font-size:13.2px}
  #map .box{font-size:12.4px;min-height:32px}
  .kind{font-size:11.4px;padding:2px 8px}
  #scroll .seg .t{font-size:16px}
  #scroll .seg p{font-size:15.8px;line-height:1.68}
  #scroll .beats li{font-size:14px;line-height:1.56}
  #right>#bar{width:min(880px,calc(100% - 64px));bottom:26px;padding:12px 18px 13px}
  #bar .now{font-size:13.8px}
  #bar .say{font-size:13.2px}
  .btn{height:31px;font-size:12.4px;padding:0 11px}
}
@media (max-width:1100px){
  #app{grid-template-columns:minmax(310px,36%) 1fr}#scroll{padding:12px 12px 28px}#right>#bar{padding:9px 11px 10px}#scroll .seg{padding:9px 10px}
  #scroll .seg p,#scroll .beats,#scroll .beats-meta,#scroll .flow,#scroll .panel2d,#scroll .go,#scroll .seg details{margin-left:0}#bar .now{min-width:110px}
}
@media (max-width:960px){
  .glm-root[data-site] #app{grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(270px,48%) minmax(0,1fr)}
  .glm-root[data-site] #right{grid-row:1;min-height:0;display:flex;flex-direction:column}
  .glm-root[data-site] #right #stage{position:relative;inset:auto;flex:1;min-height:0}
  .glm-root[data-site] #right>#bar{position:static;left:auto;bottom:auto;transform:none;width:auto;border-radius:0;border-width:1px 0 0;background:var(--bg-sheet);backdrop-filter:none;box-shadow:none;padding:7px 10px 8px}
  .glm-root[data-site] #left{grid-row:2;border-right:0;border-top:1px solid var(--hairline-strong)}
  .glm-root[data-site] #scroll{padding:12px}
}
@media (max-width:760px){
  #app #bar .r{gap:4px}#app #bar .btn{font-size:10.5px;padding:0 7px;height:25px}#app #bar #play{min-width:60px}
  #app #bar .now{font-size:11.5px;min-width:80px}#app #bar .say{font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}#app #whole{display:none}
}
`;

export const ARCH_CSS = `
.glm-root[data-view="arch"]{background:var(--arch-bg);color:var(--arch-ink)}
.glm-arch-scroll{width:100%;height:100%;overflow-y:auto;overflow-x:hidden}
#shell{max-width:1580px;margin:0 auto;padding:14px 18px 80px}
.arch-header{background:var(--arch-surface);border:1px solid var(--arch-line);border-radius:8px;padding:14px 18px 12px;margin-bottom:12px}
.arch-top-row{display:flex;justify-content:space-between;align-items:flex-start;gap:14px;flex-wrap:wrap}
.arch-title-group h1{margin:0;font-size:18px;font-weight:650;letter-spacing:-.01em;color:var(--arch-ink);line-height:1.3}
.arch-title-group p{margin:4px 0 0;font-size:12.2px;line-height:1.55;color:var(--arch-muted)}
.arch-controls{display:flex;align-items:center;gap:5px;flex-wrap:wrap}
.glm-root[data-view="arch"] #views{position:static;display:flex;align-items:center;gap:5px;font-size:12px;color:var(--arch-muted)}
.glm-root[data-view="arch"][data-site] #views{display:none}
.glm-root[data-view="arch"] #views a,.zoom-btn,.jump-btn{display:inline-flex;align-items:center;gap:4px;padding:3px 9px;border:1px solid var(--arch-line-strong);border-radius:4px;background:var(--arch-surface);color:var(--arch-ink-2);font-size:11.5px;font-weight:500;text-decoration:none;cursor:pointer}
.glm-root[data-view="arch"] #views a:hover,.zoom-btn:hover,.jump-btn:hover{border-color:var(--arch-ink);background:var(--arch-sunken);color:var(--arch-ink)}
.zoom-btn.active,.jump-btn.active{background:var(--arch-ink);border-color:var(--arch-ink);color:var(--arch-surface);font-weight:600}
.arch-metrics{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:6px;margin-top:10px}
@media (max-width:1360px){.arch-metrics{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media (max-width:720px){.arch-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}}
.metric-chip{background:var(--arch-header-bg);border:1px solid var(--arch-line);border-radius:6px;padding:6px 10px;display:flex;flex-direction:column;gap:2px}
.metric-chip .k{font-size:10.8px;color:var(--arch-muted);font-weight:600}
.metric-chip .v{font:650 12px var(--mono);letter-spacing:-.01em;color:var(--arch-ink);font-variant-numeric:tabular-nums;font-variant-ligatures:none}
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
#page.zoom-actual svg{width:1520px;max-width:none}#page.zoom-large svg{width:1860px;max-width:none}
svg .box{min-height:0!important;height:auto!important;padding:0!important;font-size:initial!important;cursor:pointer}
svg .box:hover>rect.card-ring,svg .box:hover>circle.card-ring{stroke:var(--arch-highlight);stroke-width:1.9}
svg .box.selected>rect.card-ring,svg .box.selected>circle.card-ring{stroke:var(--arch-highlight);stroke-width:2.2}
svg .panel-frame{transition:stroke .2s,stroke-width .2s}svg .panel-frame.flash{stroke:var(--arch-highlight);stroke-width:2.2}
svg text{user-select:text}svg text.mono{font-family:var(--mono);font-variant-numeric:tabular-nums}
#inspector{position:absolute;left:18px;right:18px;bottom:12px;max-width:1540px;margin:0 auto;background:color-mix(in srgb,var(--arch-surface) 96%,transparent);backdrop-filter:blur(10px);border:1px solid var(--arch-line-strong);border-radius:8px;padding:8px 14px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;z-index:5;font-size:12px}
#inspector .ins-main{display:flex;align-items:baseline;gap:9px;flex-wrap:wrap;min-width:0}
#inspector .ins-badge{font:600 10.8px var(--mono);padding:1.5px 6px;border-radius:4px;background:var(--arch-sunken);color:var(--arch-ink);border:1px solid var(--arch-line)}
#inspector .ins-title{font-weight:650;color:var(--arch-ink)}
#inspector .ins-shape{font:600 11.2px var(--mono);color:var(--arch-ink-2)}
#inspector .ins-detail{color:var(--arch-ink-2);font-size:11.8px}
#inspector .ins-src{font:400 10.8px var(--mono);color:var(--arch-muted);white-space:nowrap}
@media (max-width:960px){#shell{padding:12px 12px 92px}#page svg{width:1360px;max-width:none}#inspector:not(.has-selection){display:none}#inspector{left:12px;right:12px;bottom:12px;padding:8px 12px;gap:6px;font-size:11.8px}}
@media (max-width:720px){#shell{padding:10px 10px 110px}.arch-header{padding:10px 12px 9px;margin-bottom:10px}.arch-title-group h1{font-size:16px;line-height:1.25}.arch-title-group p{font-size:11.5px}.arch-metrics{gap:5px;margin-top:8px}.metric-chip{padding:5px 8px}}
`;

export const BASALT_CSS = `
.glm-root[data-theme="basalt"]{
  color-scheme:dark;
  --bg-canvas:#0F1117;--bg-sheet:#161A23;--bg-recess:#0B0D11;--bg-elevated:#1C212C;
  --hairline:rgba(255,255,255,.085);--hairline-strong:rgba(255,255,255,.16);
  --ink-primary:#E6E8EC;--ink-secondary:#939BA8;--ink-tertiary:#666F7D;--ink-inverse:#0F1117;--signal:#FF6842;
  --btn-primary-bg:#DDDAD1;--btn-primary-hover:#E8E5DC;--btn-primary-ink:#111318;--btn-primary-border:rgba(255,255,255,.35);--btn-primary-shadow:inset 0 1px 0 rgba(255,255,255,.5),0 4px 14px rgba(0,0,0,.38);
  --tab-active-bg:#252C3A;--tab-active-ink:#F0EEE8;--tab-active-border:rgba(255,255,255,.16);--tab-active-shadow:inset 0 1px 0 rgba(255,255,255,.10),0 1px 3px rgba(0,0,0,.3);
  --ch-token:#38D6C4;--ch-token-wash:#102B29;--ch-weight:#F0B24A;--ch-weight-wash:#2D2312;
  --ch-kv:#7293FF;--ch-kv-wash:#161E38;--ch-comm:#CC7AFF;--ch-comm-wash:#2A1836;
  --arch-bg:#0F1117;--arch-surface:#161A23;--arch-header-bg:#12151C;--arch-sunken:#0B0D11;
  --arch-line:#272E3B;--arch-line-strong:#394254;--arch-ink:#E6E8EC;--arch-ink-2:#C3C9D2;--arch-muted:#939BA8;--arch-arrow:#939BA8;--arch-highlight:#FF6842;
  --arch-neutral:#939BA8;--arch-neutral-mid:#4D5768;--arch-neutral-soft:#1C212C;--arch-neutral-wash:#161A23;--arch-neutral-ink:#E6E8EC;
  --arch-embed:#7da5be;--arch-embed-mid:#445f70;--arch-embed-soft:#18232c;--arch-embed-wash:#131c24;--arch-embed-ink:#cfe2ee;
  --arch-resid:#CC7AFF;--arch-resid-rail:#9e6bc4;--arch-resid-mid:#5a4b63;--arch-resid-soft:#221a2a;--arch-resid-wash:#1a1421;--arch-resid-ink:#e2d5e8;
  --arch-norm:#b2ab99;--arch-norm-mid:#5e594c;--arch-norm-soft:#22201b;--arch-norm-wash:#1a1815;--arch-norm-ink:#e4e0d5;
  --arch-kda:#38D6C4;--arch-kda-mid:#286e65;--arch-kda-soft:#102B29;--arch-kda-wash:#0D201F;--arch-kda-ink:#c6f3ec;
  --arch-attn:#7293FF;--arch-attn-mid:#3c5394;--arch-attn-soft:#161E38;--arch-attn-wash:#11172B;--arch-attn-ink:#d4e1ff;
  --arch-dense:#8ab080;--arch-dense-mid:#476042;--arch-dense-soft:#1a2419;--arch-dense-wash:#141c13;--arch-dense-ink:#d6e8d1;
  --arch-router:#e08a7e;--arch-router-mid:#75453f;--arch-router-soft:#2a1a18;--arch-router-wash:#201413;--arch-router-ink:#f4d6d1;
  --arch-expert:#F0B24A;--arch-expert-mid:#7d5c24;--arch-expert-soft:#2D2312;--arch-expert-wash:#21190D;--arch-expert-ink:#f5e2c0;
  --arch-mtp:#ab9e94;--arch-mtp-mid:#5c534c;--arch-mtp-soft:#221f1c;--arch-mtp-wash:#1a1715;--arch-mtp-ink:#e4dcd6;
  --arch-cache:#8d9fae;--arch-cache-mid:#4b5966;--arch-cache-soft:#1a2128;--arch-cache-wash:#141a20;--arch-cache-ink:#d7e1ea
}
.glm-root[data-theme="basalt"] #stage{background:var(--bg-canvas);background-image:radial-gradient(rgba(255,255,255,.048) 1px,transparent 1px);background-size:24px 24px}
.glm-root[data-theme="basalt"] #right>#bar{background:color-mix(in srgb,var(--bg-elevated) 90%,transparent);box-shadow:0 16px 42px rgba(0,0,0,.48),inset 0 1px 0 rgba(255,255,255,.08)}
.glm-root[data-theme="basalt"] .dotlines path.dl.o{stroke:var(--dot-out,#FF6842)}
.glm-root[data-theme="basalt"] #dotarrow-path,.glm-root[data-theme="basalt"] #dotarrow path{fill:#FF6842;stroke:rgba(15,17,23,.92)}
.glm-root[data-theme="basalt"] .panel2d svg rect[fill="#fcfcfa"]{fill:#161A23;stroke:#272E3B}
.glm-root[data-theme="basalt"] .panel2d svg rect[fill="#eef1ed"]{fill:#1C212C;stroke:#394254}
.glm-root[data-theme="basalt"] .panel2d svg rect[fill="#edf2ef"]{fill:#102B29;stroke:#38D6C4}
.glm-root[data-theme="basalt"] .panel2d svg rect[fill="#f1efea"]{fill:#221F1C;stroke:#5C534C}
.glm-root[data-theme="basalt"] .panel2d svg path[stroke="#56635d"]{stroke:#939BA8}
.glm-root[data-theme="basalt"] .panel2d svg path[fill="#56635d"]{fill:#939BA8}
.glm-root[data-theme="basalt"] .panel2d svg text[fill="#1b2421"]{fill:#E6E8EC}
.glm-root[data-theme="basalt"] .panel2d svg text[fill="#5c6963"]{fill:#939BA8}
.glm-root[data-theme="basalt"] .panel2d svg tspan[fill="#E04F26"]{fill:#FF6842}
.glm-root[data-theme="basalt"] .panel2d svg .box2 text{fill:#111315}
.glm-root[data-theme="basalt"] .panel2d svg .box2 text.sub{fill:#283138}
`;
