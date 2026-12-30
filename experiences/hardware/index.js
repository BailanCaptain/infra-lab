import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { SupernodeAnalyticalCards } from "../../src/app/tools/workbench/v2/deploy/SupernodeAnalyticalCards";
import hardwareStyles from "./hardware.css?inline";
import { mountHardwareViewer } from "./viewer.js";

const HARDWARE_TEMPLATE_HTML = `
<div class="hw-stage-col">
  <div id="stage" aria-label="可旋转的硬件三维场景">
    <div id="local-switch" role="group" aria-label="选择共用冷板与模组" hidden></div>
    <div id="local-pins" hidden><svg aria-hidden="true"></svg></div>
    <div id="callouts" hidden><svg id="callout-lines" aria-hidden="true"></svg><div id="callout-tags"></div></div>
    <div id="deploy-labels" hidden><svg id="deploy-label-lines" aria-hidden="true"></svg><div id="deploy-label-tags"></div></div>
    <div id="hover-pill" hidden></div>
  </div>

  <header class="hw-top-hud">
    <nav class="dock" id="level-dock" aria-label="观察层级">
      <button type="button" data-scale="row" id="scale-row-btn"><span>00</span><b id="macroscale-label">超节点</b></button>
      <button type="button" data-level="0" class="active"><span>01</span><b id="cabinetlabel">整座机柜</b></button>
      <button type="button" data-level="1"><span>02</span><b id="serverlabel">抽出整机</b></button>
      <button type="button" data-level="2"><span>03</span><b id="boardlabel">主板内部</b></button>
      <button type="button" data-level="3"><span>04</span><b id="modulelabel">NPU 模组</b></button>
      <button type="button" data-level="4"><span>05</span><b>封装晶粒</b></button>
    </nav>
    <span class="hud-sep" aria-hidden="true"></span>
    <div class="vendors" role="group" aria-label="硬件平台">
      <button type="button" data-vendor="nvidia" aria-pressed="false">NVIDIA</button>
      <button type="button" data-vendor="ascend" class="active" aria-pressed="true">华为 ASCEND</button>
    </div>
    <button type="button" class="hud-quick-face" id="hud-face-btn" hidden>背面</button>
    <div class="rack-scope" id="rack-scope" role="navigation" aria-label="超节点机柜角色切换" hidden>
      <span class="rack-scope-caption">当前柜型</span>
      <div class="rack-scope-views" id="rack-scope-views" role="group" aria-label="机柜角色切换">
        <button type="button" data-rack-view="compute">计算柜</button>
        <button type="button" data-rack-view="fabric"><b id="rack-fabric-name">互联柜</b></button>
      </div>
    </div>
    <nav id="drill-path" aria-label="当前芯片所属硬件" hidden>
      <button type="button" id="drill-row"></button>
      <span>›</span><button type="button" id="drill-cabinet"></button>
      <span>›</span><button type="button" id="drill-device"></button>
      <button type="button" id="drill-blade-toggle" class="drill-blade-btn" hidden></button>
      <span>›</span><select id="drill-module" aria-label="选择当前设备的 NPU 模组"></select>
    </nav>
  </header>

  <button type="button" class="hw-reopen-spec" id="hw-reopen-spec" aria-label="展开硬件规格面板">◂ 规格检视</button>
  <div id="deploy-banner" role="region" aria-label="部署方案 3D 显存与并行透视" hidden></div>

  <div class="hw-cinema-bar">
    <div class="hw-stage-readout">
      <div class="stage-label" id="stagecode">01 / CABINET</div>
      <div class="step-note" id="stepnote">从一座机柜，走进计算发生的地方。</div>
    </div>

    <div class="transport" id="transport" hidden>
      <label for="spread" id="spreadlabel">展开距离</label>
      <input id="spread" type="range" min="0" max="1" step=".01" value=".65">
      <output id="amount">65%</output>
      <div class="spread-presets" id="presets"></div>
    </div>
    <div class="pod-controls" id="pod-controls" hidden>
      <label>服务器 <select id="pod-node" aria-label="选择超节点服务器"></select></label>
      <label>平面 <select id="pod-plane" aria-label="选择灵衢互联平面"></select></label>
      <button type="button" id="pod-cabinet">查看所在柜</button>
    </div>
    <div class="pod-controls" id="rack-controls" hidden>
      <label>柜号 <select id="rack-index" aria-label="选择机柜编号"></select></label>
      <label>柜内定位 <select id="rack-device" aria-label="选择柜内设备"></select></label>
      <select id="rack-blade" aria-label="选择要抽出的计算刀片" hidden>
        <option value="npu">NPU 刀片</option><option value="cpu">CPU 刀片</option>
      </select>
      <button type="button" id="rack-drill">抽出节点 →</button>
    </div>

    <div class="die-flow-bar" id="dieflowbar" role="region" aria-label="封装晶粒空间数据流示意" hidden>
      <div class="die-flow-row">
        <div class="die-flow-modes" id="dieflowmodes" role="group" aria-label="晶粒搬运路径"></div>
        <div class="die-flow-ctrl" id="dieflowctrl" hidden>
          <button type="button" id="dieflowplay">暂停</button>
          <input id="dieflowscrub" type="range" min="0" max="100" step="1" value="0" aria-label="数据流阶段进度">
          <output id="dieflowpct" for="dieflowscrub">0%</output>
        </div>
      </div>
      <div class="die-flow-meta" id="dieflowmeta" hidden>
        <span class="die-flow-stage" id="dieflowstage"></span>
        <span class="die-flow-legend" id="dieflowlegend"></span>
        <span class="die-flow-note">空间路径示意 · 非硬件实测 Trace</span>
      </div>
    </div>

    <div class="viewtools">
      <button type="button" id="pod-exit" hidden>返回单柜</button>
      <button type="button" id="pod-front" hidden>正视</button>
      <button type="button" id="reset">复位视角</button>
      <button type="button" id="top">俯视</button>
      <button type="button" id="rearview">背面细节</button>
      <button type="button" id="rotate" aria-pressed="false">自动环绕</button>
    </div>
  </div>

  <footer class="footer"><span id="status">正在准备模型</span><div><a id="download" href="#" download>GLB 模型</a></div></footer>
  <div class="loading" id="loading"><b>正在布置展场</b><span>载入三维硬件教学模型…</span></div>
</div>

<aside class="hw-inspector" aria-label="硬件规格与层级检视">
  <div class="hw-inspector-hdr">
    <span>硬件谱系与拆解检视</span>
    <button type="button" class="hw-collapse-btn" id="hw-collapse-spec" aria-expanded="true">收起 ▸</button>
  </div>
  <div class="panel">
    <div class="model-picker" id="modelpicker" role="group" aria-label="硬件机型选择">
      <span class="model-picker-label" id="modelpickerlabel">单机与芯片节点 · 点击切换机型</span>
      <div class="model-grid" id="modelgrid"></div>
      <div id="pod-picker" role="group" aria-label="昇腾超节点" hidden>
        <div class="pod-heading"><b>超节点组网</b><span>灵衢 SuperPoD</span></div>
        <div class="pod-stack">
          <button type="button" id="pod-toggle" data-pod-key="atlas-800i-a3" aria-pressed="false">
            <div class="pod-card-top">
              <b>Atlas 800I A3 · 384 组网</b>
              <span class="pod-scale-tag">384 卡 · 20 柜</span>
            </div>
            <div class="pod-card-bottom">
              <span class="pod-glyph" aria-hidden="true"></span>
              <small>复用 42U 标准柜 · 800I A3 整机</small>
            </div>
          </button>
          <button type="button" data-pod-key="atlas-900-a3" aria-pressed="false">
            <div class="pod-card-top">
              <b>Atlas 900 A3 SuperPoD</b>
              <span class="pod-scale-tag">384 卡 · 16 柜</span>
            </div>
            <div class="pod-card-bottom">
              <span class="pod-glyph" aria-hidden="true"></span>
              <small>47U 专柜 · 8U 节点 · 共用 A3 模组</small>
            </div>
          </button>
          <button type="button" data-pod-key="atlas-950" aria-pressed="false">
            <div class="pod-card-top">
              <b>Atlas 950 SuperPoD</b>
              <span class="pod-scale-tag">1,024 卡 · 20 柜</span>
            </div>
            <div class="pod-card-bottom">
              <span class="pod-glyph" aria-hidden="true"></span>
              <small>44OU 液冷柜 · 1OU 刀片 · 950DT</small>
            </div>
          </button>
        </div>
      </div>
    </div>
    <div class="eyebrow"><span id="eyebrow">当前观察</span><span class="badge" id="formfactor">4U 整机</span></div>
    <h2 id="title">华为 Atlas 800T A2</h2>
    <div id="diagram"></div>
    <p id="description"></p>
    <div class="facts" id="facts"></div>
    <div class="actions">
      <button type="button" class="primary" id="next">抽出服务器 →</button>
      <button type="button" id="previous">返回</button>
    </div>
    <div class="component-list" id="components" aria-label="部件选择"></div>
    <p class="boundary" id="boundary"></p>
    <div class="wiki-links" id="wikilinks" aria-label="关联知识库章节"></div>
    <a class="source-link" id="source" href="#" target="_blank" rel="noreferrer">查看厂商资料 ↗</a>
    <a class="source-link" id="source-alt" target="_blank" rel="noreferrer" hidden></a>
  </div>
</aside>
`;

export async function mountHardwareExperience(host, opts) {
  const shadowRoot = host.shadowRoot ?? host.attachShadow({ mode: "open" });
  shadowRoot.replaceChildren();

  const styleEl = document.createElement("style");
  styleEl.id = "hw-core-style";
  styleEl.textContent = hardwareStyles;

  const rootEl = document.createElement("div");
  rootEl.className = "hw-root";
  rootEl.dataset.site = "true";
  if (opts.embedded) {
    rootEl.dataset.embedded = "true";
  }
  rootEl.dataset.theme = opts?.theme === "basalt" ? "basalt" : "porcelain";
  rootEl.innerHTML = HARDWARE_TEMPLATE_HTML;

  shadowRoot.append(styleEl, rootEl);

  const collapseBtn = rootEl.querySelector("#hw-collapse-spec");
  const reopenBtn = rootEl.querySelector("#hw-reopen-spec");
  const setCollapsed = (collapsed) => {
    rootEl.classList.toggle("is-panel-collapsed", collapsed);
    collapseBtn?.setAttribute("aria-expanded", String(!collapsed));
    reopenBtn?.setAttribute("aria-expanded", String(!collapsed));
    rootEl.querySelector(".hw-inspector").inert = collapsed;
  };
  if (!opts.embedded && window.matchMedia("(max-width: 860px) and (max-height: 610px)").matches) {
    setCollapsed(true);
  }
  collapseBtn?.addEventListener("click", () => {
    setCollapsed(true);
    reopenBtn?.focus({preventScroll:true});
  });
  reopenBtn?.addEventListener("click", () => {
    setCollapsed(false);
    collapseBtn?.focus({preventScroll:true});
  });

  const viewer = mountHardwareViewer(shadowRoot, rootEl, opts, styleEl);
  if (opts.embedded) return viewer;

  const slot = document.createElement("div");
  slot.className = "hw-supernode";
  rootEl.querySelector("#modelpicker").after(slot);
  const comparison = createRoot(slot);
  comparison.render(createElement(SupernodeAnalyticalCards, { standalone: true }));
  return {
    ...viewer,
    dispose() {
      // The parent React tree may still be committing its route cleanup.
      queueMicrotask(() => comparison.unmount());
      viewer.dispose();
    },
  };
}
