import * as THREE from 'three';
import {mountPosition, ports, pruneShell} from './assembly-layout.js';

const NS = 'http://www.w3.org/2000/svg';

export function evaluateStageOomState(pool, stageBar) {
  const C = pool.totalDeviceGiB ?? pool.cardGiB;
  const u = pool.u;
  const budgetGiB = u * C;
  const wGiB = stageBar ? stageBar.wGiB : pool.weightGiB;
  const kvGiB = stageBar ? stageBar.kvGiB : pool.kvGiB;
  const rtGiB = stageBar && Number.isFinite(stageBar.rtGiB) ? stageBar.rtGiB : pool.runtimeGiB;
  const postKvGiB = pool.postKvGiB ?? 0;
  const usedGiB = wGiB + kvGiB + rtGiB;
  const oomStatus = (stageBar && stageBar.oomStatus) || pool.oomStatus || 'fits';
  const explicitHeadroomRisk =
    (oomStatus === 'headroom_risk' || Boolean(pool.headroomRisk)) &&
    !pool.headroomOverflow &&
    oomStatus !== 'headroom_overflow';
  const physOverflow = !explicitHeadroomRisk && usedGiB > C + 0.005;
  const hardBudgetOom = [
    'weights_exceed_budget',
    'weights_plus_activation_exceed_budget',
    'non_kv_exceeds_budget',
    'headroom_overflow',
  ].includes(oomStatus);
  const budgetOverflow =
    !physOverflow &&
    (hardBudgetOom || Boolean(pool.headroomOverflow) || (pool.postKvGiB === undefined ? wGiB + kvGiB : usedGiB - postKvGiB) > budgetGiB + 0.02);
  const isOom = physOverflow || budgetOverflow;
  const isWarn = !isOom && (oomStatus !== 'fits' || explicitHeadroomRisk);
  return { C, u, budgetGiB, wGiB, kvGiB, rtGiB, postKvGiB, usedGiB, oomStatus, physOverflow, isOom, isWarn };
}

// Native hardware shows what is used after graph capture. The workbench
// shows the whole 1-u reserve, including that cost, just like its sidebar.
export function deploymentBands(stats, mats, showReserve = false) {
  const post = stats.postKvGiB ?? 0;
  const bands = [
    [stats.wGiB, mats.weight],
    [Math.max(0, stats.rtGiB - post), mats.runtime],
    [stats.kvGiB, mats.kv],
  ];
  if (showReserve) bands.push([Math.max(0, stats.C - stats.usedGiB + post), mats.reserve]);
  else if (post > 0) bands.push([post, mats.runtime]);
  return bands;
}

export function getStageBarForPpStage(pool, ppStage) {
  if (!pool || !Array.isArray(pool.ppStageBars) || !pool.ppStageBars.length) return null;
  const exact = pool.ppStageBars.find((b) => b.stage === ppStage);
  if (exact) return exact;
  return ppStage >= 0 && ppStage < pool.ppStageBars.length ? pool.ppStageBars[ppStage] : null;
}

export function computeNodeOverviewStats(pool, nodeIdx, spec) {
  const ranksPerNode = Math.max(1, pool.ranksPerNode);
  const rStart = nodeIdx * ranksPerNode;
  const rEnd = Math.min(pool.totalRanks, rStart + ranksPerNode);
  const inner = Math.max(1, pool.tp * pool.pcp);
  const repStride = inner * Math.max(1, pool.pp);
  const stages = new Set();
  const dpReps = new Set();
  for (let r = rStart; r < rEnd; r += 1) {
    stages.add(Math.floor((r % repStride) / inner));
    dpReps.add(Math.floor(r / repStride));
  }
  const sortedStages = [...stages].sort((a, b) => a - b);
  let worstState = evaluateStageOomState(pool, getStageBarForPpStage(pool, sortedStages[0] ?? 0));
  for (const s of sortedStages) {
    const st = evaluateStageOomState(pool, getStageBarForPpStage(pool, s));
    if (
      (st.isOom && !worstState.isOom) ||
      (st.isOom === worstState.isOom && st.usedGiB > worstState.usedGiB)
    ) {
      worstState = st;
    }
  }

  // Layer range across hosted PP stages
  const L = spec?.L || 32;
  const effStages = Math.min(Math.max(1, pool.pp), L);
  const baseL = Math.floor(L / effStages);
  const remL = L % effStages;
  const partsL = Array.from({ length: effStages }, () => baseL);
  for (let i = 2; i < remL + 2; i += 1) partsL[effStages - i] += 1;
  let minL = L;
  let maxL = -1;
  for (const s of sortedStages) {
    if (s < effStages) {
      let l0 = 0;
      for (let k = 0; k < s; k += 1) l0 += partsL[k];
      const l1 = l0 + partsL[s] - 1;
      if (l0 < minL) minL = l0;
      if (l1 > maxL) maxL = l1;
    }
  }
  const layerRangeText = maxL >= minL ? `L${minL}–L${maxL}` : '空流水段';
  const ppBadge =
    pool.pp > 1
      ? sortedStages.length === 1
        ? `PP#${sortedStages[0]} (${layerRangeText})`
        : `PP#${sortedStages[0]}–#${sortedStages[sortedStages.length - 1]} (${layerRangeText})`
      : dpReps.size === 1 && pool.dp > 1
        ? `DP#${[...dpReps][0]}`
        : `R${rStart}–R${Math.max(rStart, rEnd - 1)}`;

  let epBadge = '';
  if (spec?.moe && pool.ep) {
    const epWorld = pool.tp * pool.dp * pool.pcp;
    const totalPhys = spec.nExp + (pool.numRedundantExperts || 0);
    const perRank = Math.ceil(totalPhys / Math.max(1, epWorld));
    epBadge = `EP${epWorld} · ${perRank}专家/卡`;
  }

  return {
    nodeIdx,
    rStart,
    rEnd,
    rankCount: Math.max(0, rEnd - rStart),
    stages: sortedStages,
    dpReps: [...dpReps].sort((a, b) => a - b),
    layerRangeText,
    ppBadge,
    epBadge,
    ...worstState,
  };
}

export function computeInterNodeLinks(pool, renderedNodeCount, spec) {
  const links = [];
  const seen = new Set();
  const addLink = (a, b, kind, label) => {
    if (a === b || a < 0 || b < 0 || a >= renderedNodeCount || b >= renderedNodeCount) return;
    const key = kind === 'pp' ? `${kind}:${a}->${b}` : `${kind}:${Math.min(a, b)}-${Math.max(a, b)}`;
    if (seen.has(key)) return;
    seen.add(key);
    links.push({ fromNode: a, toNode: b, kind, label });
  };
  const rpn = Math.max(1, pool.ranksPerNode);
  const inner = Math.max(1, pool.tp * pool.pcp);
  const repStride = inner * Math.max(1, pool.pp);
  const maxRank = Math.min(pool.totalRanks, renderedNodeCount * rpn);

  if (pool.tp > 1) {
    for (let r = 0; r + 1 < maxRank; r += 1) {
      if (Math.floor(r / pool.tp) === Math.floor((r + 1) / pool.tp)) {
        addLink(Math.floor(r / rpn), Math.floor((r + 1) / rpn), 'tp', '跨机 TP');
      }
    }
  }
  if (pool.pcp > 1) {
    for (let r = 0; r + pool.tp < maxRank; r += 1) {
      if (Math.floor(r / inner) === Math.floor((r + pool.tp) / inner)) {
        addLink(Math.floor(r / rpn), Math.floor((r + pool.tp) / rpn), 'pcp', '跨机 PCP');
      }
    }
  }
  if (pool.pp > 1) {
    for (let r = 0; r + inner < maxRank; r += inner) {
      if (r % inner === 0 && Math.floor(r / repStride) === Math.floor((r + inner) / repStride)) {
        addLink(Math.floor(r / rpn), Math.floor((r + inner) / rpn), 'pp', 'PP P2P 激活');
      }
    }
  }
  if (pool.dp > 1) {
    const isActiveMoeFlat = Boolean(spec?.moe && !pool.ep);
    const kind = pool.ep || isActiveMoeFlat ? 'ep' : 'dp';
    const lbl = pool.ep ? '跨机 EP All-to-All' : isActiveMoeFlat ? '跨机 MoE DP 通信' : '跨机 DP 组';
    for (let r = 0; r + repStride < maxRank; r += inner) {
      addLink(Math.floor(r / rpn), Math.floor((r + repStride) / rpn), kind, lbl);
    }
  }
  return links;
}

export function describePdConnector(connector, isBlocked, prefill, decode, spec, kvHeadMergeRatio) {
  const connName = connector || 'MooncakeConnectorV1';
  const isPush = connName === 'MooncakeLayerwiseConnector';
  const isNixl = connName === 'NixlConnector';
  const isPureMla = Boolean(spec?.mla && !spec?.kda);
  const dirLabel = isPush
    ? 'kv_producer → kv_consumer（P 逐层推送 · D 预分配块）'
    : isNixl
      ? 'kv_producer → kv_consumer（D 主动 RDMA 拉取 · 动态心跳租约）'
      : 'kv_producer → kv_consumer（D 主动 RDMA 拉取 · P 延迟释块）';
  const tpP = prefill.tp;
  const tpD = decode.tp;
  let ratioText = '';
  if (isPureMla) {
    ratioText = 'MLA 1:1 潜向量直拉';
  } else if (!isNixl && tpP % tpD !== 0) {
    ratioText = '不整除';
  } else {
    const hKv = Math.max(1, spec?.nKv || Math.max(tpP, tpD));
    const rHead =
      Number.isFinite(kvHeadMergeRatio) && kvHeadMergeRatio > 0
        ? kvHeadMergeRatio
        : Math.min(tpP, hKv) / Math.max(1, Math.min(tpD, hKv));
    ratioText = rHead === 1 ? 'KV 头 1:1 直连' : `KV 头 ${Number(rHead.toFixed(2))}:1 合并`;
  }
  const tpMap = `TP_P=${tpP} → TP_D=${tpD} (${ratioText})`;
  let blockReason = '';
  if (isBlocked) {
    const reasons = [];
    if (!isNixl && !isPureMla && tpP % tpD !== 0) reasons.push(`TP_P(${tpP}) % TP_D(${tpD}) ≠ 0`);
    if (decode.pp > 1) reasons.push(`PP_D=${decode.pp} ≠ 1`);
    if (!isNixl && decode.pcp > 1) reasons.push(`PCP_D=${decode.pcp} ≠ 1`);
    if (!isNixl && ((prefill.pp > 1 && prefill.pcp > 1) || (decode.pp > 1 && decode.pcp > 1))) {
      reasons.push('PP>1 与 PCP>1 互斥');
    }
    if (!reasons.length) reasons.push('存在跨池配置/精度/块长阻断项');
    blockReason = reasons.join(' · ');
  }
  return { connName, isPush, isNixl, dirLabel, tpMap, blockReason };
}

export function createDeployMacroController(ctx) {
  const {
    scene,
    camera,
    MODELS,
    configure,
    disposeGroup,
    onDrillNode,
    onDrillPool,
    getStageEl,
    getBannerEl,
    getLabelsRoot,
    getLabelsTags,
    getLabelsLines,
  } = ctx;

  const macroRoot = new THREE.Group();
  macroRoot.name = 'deploy-macro-root';
  macroRoot.visible = false;
  scene.add(macroRoot);

  const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
  const PKT_GEO = new THREE.SphereGeometry(0.11, 10, 8);
  const PORT_GEO = new THREE.SphereGeometry(0.085, 10, 8);
  const BEAD_GEO = new THREE.CylinderGeometry(0.042, 0.042, 0.24, 7);

  const MATS = {
    trackBg: new THREE.MeshStandardMaterial({ color: '#1b2421', roughness: 0.72, metalness: 0.14 }),
    weight: new THREE.MeshStandardMaterial({ color: '#c78300', roughness: 0.42, metalness: 0.14 }),
    kv: new THREE.MeshStandardMaterial({ color: '#4c65b6', roughness: 0.44, metalness: 0.12 }),
    runtime: new THREE.MeshStandardMaterial({ color: '#9a4b86', roughness: 0.46, metalness: 0.12 }),
    oom: new THREE.MeshStandardMaterial({
      color: '#b54237',
      roughness: 0.36,
      metalness: 0.10,
      emissive: '#4d130e',
    }),
    okLed: new THREE.MeshStandardMaterial({
      color: '#0e9c8c',
      roughness: 0.3,
      emissive: '#064a42',
    }),
    warnLed: new THREE.MeshStandardMaterial({
      color: '#d99316',
      roughness: 0.3,
      emissive: '#5a3a05',
    }),
    oomLed: new THREE.MeshStandardMaterial({
      color: '#d4483b',
      roughness: 0.3,
      emissive: '#6e1610',
    }),
    uCollar: new THREE.MeshStandardMaterial({ color: '#17211f', roughness: 0.52, metalness: 0.2 }),
    pedestalP: new THREE.MeshStandardMaterial({ color: '#e6ede9', roughness: 0.78, metalness: 0.1 }),
    pedestalD: new THREE.MeshStandardMaterial({ color: '#e6e8f0', roughness: 0.78, metalness: 0.1 }),
    torBody: new THREE.MeshStandardMaterial({ color: '#2b3934', roughness: 0.56, metalness: 0.2 }),
    tpArc: new THREE.MeshStandardMaterial({
      color: '#3658d8',
      roughness: 0.34,
      metalness: 0.16,
      emissive: '#122059',
    }),
    cpArc: new THREE.MeshStandardMaterial({
      color: '#0d7a8c',
      roughness: 0.34,
      metalness: 0.16,
      emissive: '#052d34',
    }),
    ppArc: new THREE.MeshStandardMaterial({
      color: '#c07a10',
      roughness: 0.35,
      metalness: 0.15,
      emissive: '#3d2604',
    }),
    epArc: new THREE.MeshStandardMaterial({
      color: '#8f3ab8',
      roughness: 0.32,
      metalness: 0.16,
      emissive: '#2b0f3b',
    }),
    dpArc: new THREE.MeshStandardMaterial({
      color: '#0b877d',
      roughness: 0.36,
      metalness: 0.14,
      emissive: '#04332f',
    }),
    corridorOk: new THREE.MeshStandardMaterial({
      color: '#8f3ab8',
      roughness: 0.30,
      metalness: 0.18,
      emissive: '#2b0f3b',
    }),
    corridorBlocked: new THREE.MeshStandardMaterial({
      color: '#c92a2a',
      roughness: 0.34,
      metalness: 0.12,
      emissive: '#58140f',
    }),
    pktKv: new THREE.MeshBasicMaterial({ color: '#3658d8' }),
    pktPp: new THREE.MeshBasicMaterial({ color: '#c07a10' }),
    pktEp: new THREE.MeshBasicMaterial({ color: '#8f3ab8' }),
    pktTp: new THREE.MeshBasicMaterial({ color: '#3658d8' }),
    pktCp: new THREE.MeshBasicMaterial({ color: '#0d7a8c' }),
    outerFrame: new THREE.LineBasicMaterial({ color: '#8a928f', transparent: true, opacity: 0.45 }),
    uFrame: new THREE.LineDashedMaterial({
      color: '#66716d',
      dashSize: 0.08,
      gapSize: 0.06,
      transparent: true,
      opacity: 0.9,
    }),
    oomFrame: new THREE.LineBasicMaterial({ color: '#c92a2a', transparent: true, opacity: 0.96 }),
    hoverBox: new THREE.LineBasicMaterial({ color: '#2c3137', transparent: true, opacity: 1 }),
  };

  let mode = null; // null | 'cluster' | 'pd-overview'
  let pickables = [];
  let nodeEntries = []; // { kind:'node'|'pool', id, nodeIdx?, poolRole?, group, halo, tagEl, tickEl, anchorWorld, labelFull, labelCompact, hoverText }
  let animPackets = []; // { curve, mesh, phaseOffset, speed, reverse }
  let staticBadges = []; // { anchorWorld, tagEl, tickEl, halfW }
  let hoveredEntry = null;
  let animPhase = 0;
  let activeTheme = 'porcelain';
  let layoutEpoch = 0;
  let lastProjectKey = '';
  let cameraPose = {
    pos: new THREE.Vector3(24, 18, 34),
    target: new THREE.Vector3(0, 8, 0),
    rearPos: new THREE.Vector3(-18, 16, -34),
    rearTarget: new THREE.Vector3(0, 8, -2),
    shadowSpan: 22,
    near: 0.6,
    far: 160,
  };

  function clearMacro() {
    clearHover();
    disposeGroup(macroRoot);
    pickables = [];
    nodeEntries = [];
    animPackets = [];
    staticBadges = [];
    mode = null;
    macroRoot.visible = false;
    layoutEpoch += 1;
    lastProjectKey = '';
  }

  function addBox(parent, w, h, d, mat, x, y, z, castShadow = false) {
    const m = new THREE.Mesh(UNIT_BOX, mat);
    m.scale.set(w, h, d);
    m.position.set(x, y, z);
    m.castShadow = castShadow;
    m.receiveShadow = true;
    m.userData.ownGeo = false;
    m.userData.ownMat = false;
    parent.add(m);
    return m;
  }

  function addEdges(parent, w, h, d, mat, x, y, z, dashed = false) {
    const b = new THREE.BoxGeometry(w, h, d);
    const eg = new THREE.EdgesGeometry(b);
    b.dispose();
    const ls = new THREE.LineSegments(eg, mat);
    ls.position.set(x, y, z);
    ls.frustumCulled = false;
    ls.userData.ownGeo = true;
    ls.userData.ownMat = false;
    if (dashed) ls.computeLineDistances();
    parent.add(ls);
    return ls;
  }

  function addNodeHbmBar(parent, stats, x, y, z, barW, barH, barD) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    addBox(g, barW + 0.10, barH + 0.08, barD, MATS.trackBg, 0, 0, 0);
    const leftX = -barW * 0.5;
    let cur = 0;
    const C = stats.C;
    for (const [val, mat] of deploymentBands(stats, MATS)) {
      const lo = Math.min(cur, C);
      const hi = Math.min(cur + val, C);
      cur += val;
      if (hi - lo > 0.005 * C) {
        const segW = ((hi - lo) / C) * barW;
        addBox(g, Math.max(0.04, segW - 0.02), barH * 0.72, barD * 0.85, mat, leftX + (lo / C) * barW + segW * 0.5, 0, 0.03);
      }
    }
    // u threshold tick
    addBox(g, 0.045, barH + 0.12, barD + 0.05, MATS.uCollar, leftX + stats.u * barW, 0, 0.04);
    if (stats.isOom) {
      addBox(g, 0.18, barH * 0.9, barD + 0.06, MATS.oom, leftX + barW + 0.10, 0, 0.04);
    }
    // Status beacon LED on left side of bar
    const ledMat = stats.isOom ? MATS.oomLed : stats.isWarn ? MATS.warnLed : MATS.okLed;
    addBox(g, 0.14, barH * 0.85, barD + 0.06, ledMat, leftX - 0.16, 0, 0.04);
    parent.add(g);
    return g;
  }

  function addRepresentativeHbmColumn(parent, stats, x, y, z, colW, colD, fullH) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    const pedMat = stats.isOom ? MATS.oom : MATS.trackBg;
    addBox(g, colW + 0.24, 0.14, colD + 0.24, pedMat, 0, 0.07, 0, true);
    const yBase = 0.16;
    let cur = 0;
    const C = stats.C;
    for (const [val, mat] of deploymentBands(stats, MATS)) {
      const lo = Math.min(cur, C);
      const hi = Math.min(cur + val, C);
      cur += val;
      if (hi - lo > 0.004 * C) {
        const h = ((hi - lo) / C) * fullH;
        addBox(g, colW, Math.max(0.03, h - 0.015), colD, mat, 0, yBase + (lo / C) * fullH + h * 0.5, 0, true);
      }
    }
    addEdges(g, colW + 0.05, fullH, colD + 0.05, MATS.outerFrame, 0, yBase + fullH * 0.5, 0, false);
    addBox(g, colW + 0.12, 0.05, colD + 0.12, MATS.uCollar, 0, yBase + stats.u * fullH, 0);
    const remH = Math.max(0.08, (1 - stats.u) * fullH);
    addEdges(
      g,
      colW + 0.08,
      remH,
      colD + 0.08,
      stats.isOom ? MATS.oomFrame : MATS.uFrame,
      0,
      yBase + stats.u * fullH + remH * 0.5,
      0,
      !stats.isOom,
    );
    if (stats.physOverflow) {
      const oomH = Math.min(0.42 * fullH, Math.max(0.16, ((stats.usedGiB - C) / C) * fullH));
      addBox(g, colW + 0.10, oomH, colD + 0.10, MATS.oom, 0, yBase + fullH + 0.04 + oomH * 0.5, 0);
    } else if (stats.isOom) {
      const overLo = stats.budgetGiB;
      const overHi = Math.min(C, Math.max(stats.usedGiB, stats.budgetGiB + 0.05 * C));
      const overH = Math.max(0.09, ((overHi - overLo) / C) * fullH);
      addBox(g, colW + 0.06, overH, colD + 0.06, MATS.oom, 0, yBase + (overLo / C) * fullH + overH * 0.5, 0);
    }
    parent.add(g);
    return g;
  }

  function addArcTube(curve, radius, mat, dashed = false) {
    if (dashed) {
      const count = 16;
      const im = new THREE.InstancedMesh(BEAD_GEO, mat, count);
      const up = new THREE.Vector3(0, 1, 0);
      const q = new THREE.Quaternion();
      const s = new THREE.Vector3(1, 1, 1);
      const m4 = new THREE.Matrix4();
      for (let i = 0; i < count; i += 1) {
        const t = (i + 0.5) / count;
        const pt = curve.getPointAt(t);
        const tan = curve.getTangentAt(t).normalize();
        q.setFromUnitVectors(up, tan);
        m4.compose(pt, q, s);
        im.setMatrixAt(i, m4);
      }
      im.instanceMatrix.needsUpdate = true;
      im.userData.ownGeo = false;
      im.userData.ownMat = false;
      macroRoot.add(im);
      return im;
    }
    const geo = new THREE.TubeGeometry(curve, 26, radius, 8, false);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.userData.ownGeo = true;
    mesh.userData.ownMat = false;
    macroRoot.add(mesh);
    return mesh;
  }

  function addPacket(curve, mat, phaseOffset, speed = 0.24, reverse = false) {
    const mesh = new THREE.Mesh(PKT_GEO, mat);
    mesh.userData.ownGeo = false;
    mesh.userData.ownMat = false;
    macroRoot.add(mesh);
    animPackets.push({ curve, mesh, phaseOffset, speed, reverse });
    return mesh;
  }

  function resolveTickStroke(stroke, isBasalt) {
    if (!stroke || stroke === '#7b6a55') return isBasalt ? '#b3a38d' : '#7b6a55';
    if (stroke === '#936300') return isBasalt ? '#e2a93b' : '#936300';
    return stroke;
  }

  function makeTickEl(linesSvg, stroke) {
    if (!linesSvg) return null;
    const p = document.createElementNS(NS, 'path');
    p.dataset.baseStroke = stroke || '#7b6a55';
    p.setAttribute('fill', 'none');
    p.setAttribute('stroke', resolveTickStroke(stroke, activeTheme === 'basalt'));
    p.setAttribute('stroke-width', '1.3');
    p.setAttribute('stroke-dasharray', '3 2');
    linesSvg.append(p);
    return p;
  }

  function buildCluster(pool, templates, spec) {
    clearMacro();
    if (!pool || !templates.cabinet || !templates[pool.targetModel]) return false;
    const modelSpec = MODELS[pool.targetModel];
    if (!modelSpec) return false;
    mode = 'cluster';
    macroRoot.visible = true;

    const labelsHost = getLabelsTags();
    const linesSvg = getLabelsLines();
    if (labelsHost) labelsHost.replaceChildren();
    if (linesSvg) linesSvg.replaceChildren();

    const perRackCap = Math.max(1, Math.min(8, modelSpec.slots));
    const maxRenderNodes = Math.min(pool.nodeCount, Math.min(8, perRackCap * 2));
    const hasSplitRack =
      Boolean(pool.twoPoolRacks) ||
      (typeof pool.splitAt === 'number' && pool.splitAt > 0 && pool.splitAt < maxRenderNodes);
    const racksToRender = hasSplitRack
      ? 2
      : Math.min(2, Math.max(1, Math.ceil(maxRenderNodes / perRackCap)));
    const totalRacksNeeded = Math.ceil(pool.nodeCount / perRackCap);
    const rackSpacing = 8.0;
    const rackXs = racksToRender === 1 ? [0] : [-rackSpacing * 0.5, rackSpacing * 0.5];

    if (!pool.hideCabinets) {
      for (const rx of rackXs) {
        const cab = configure(templates.cabinet.clone(true), true);
        cab.position.set(rx, 0, 0);
        cab.traverse((o) => {
          if (o.userData.kind === 'door') o.visible = false;
        });
        macroRoot.add(cab);
      }
    }

    const model = templates[pool.targetModel];
    const {network, schematic} = ports(model);
    const port = network[Math.floor(network.length/2)] ?? schematic;
    const face = Math.sign(port.z);
    const nodePorts = [];
    const rackTopHeights = rackXs.map(() => 2.5);
    const retainFullSection = pool.detailPolicy === 'fullSectionCapable' || Boolean(pool.section22);

    for (let n = 0; n < maxRenderNodes; n += 1) {
      const rIdx = hasSplitRack
        ? n < pool.splitAt
          ? 0
          : 1
        : Math.min(racksToRender - 1, Math.floor(n / perRackCap));
      const slotInRack = hasSplitRack
        ? rIdx
          ? n - pool.splitAt
          : n
        : n % perRackCap;
      const rx = rackXs[rIdx];
      const {y: trayY, z: trayZ} = mountPosition(templates.cabinet, model, slotInRack);
      rackTopHeights[rIdx] = Math.max(rackTopHeights[rIdx], trayY + model.userData.height);

      const nodeGroup = new THREE.Group();
      nodeGroup.position.set(rx, trayY, trayZ);
      const shell = retainFullSection ? model.clone(true) : pruneShell(model.clone(true));
      configure(shell, true);
      nodeGroup.add(shell);

      const hostSlice = Array.isArray(pool.hosts) && pool.hosts[n] ? pool.hosts[n] : null;
      const stats = computeNodeOverviewStats(hostSlice || pool, hostSlice ? 0 : n, spec);
      // Crisp 3D HBM status bar mounted on chassis front-lower bezel strip
      const barY = Math.min(model.userData.height * 0.24, 0.42);
      const barH = model.userData.rackUnits >= 8 ? 0.34 : 0.26;
      addNodeHbmBar(nodeGroup, stats, 0.12, barY, model.userData.depth/2 + .173, 3.8, barH, 0.09);

      // Hover highlight bounding box around chassis
      const halo = addEdges(
        nodeGroup,
        5.22,
        Math.max(0.75, model.userData.height + 0.06),
        model.userData.depth+.26,
        MATS.hoverBox,
        0,
        model.userData.height * 0.5,
        0,
        false,
      );
      halo.visible = false;

      // Mark the model's actual network face (a logical zone on the 950DT carrier).
      const portDot = new THREE.Mesh(PORT_GEO, stats.isOom ? MATS.oomLed : MATS.epArc);
      portDot.position.copy(port);
      portDot.position.z += face * .033;
      portDot.userData.ownGeo = false;
      portDot.userData.ownMat = false;
      nodeGroup.add(portDot);

      macroRoot.add(nodeGroup);

      const sideDir = racksToRender > 1 ? (rIdx === 0 ? -1 : 1) : -1;
      const entryRef = {
        kind: 'node',
        id: `node-${n}`,
        nodeIdx: n,
        sideDir,
        group: nodeGroup,
        halo,
        anchorWorld: new THREE.Vector3(rx + sideDir * 2.68, trayY + model.userData.height * 0.52, 4.35),
        stats,
        hoverText: `Node #${n} (${stats.ppBadge} · ${stats.usedGiB.toFixed(1)}/${stats.C} GiB) · 点击钻入单机拆解`,
      };

      nodeGroup.traverse((m) => {
        if (m.isMesh) {
          m.userData.macroEntry = entryRef;
          pickables.push(m);
        }
      });

      if (labelsHost) {
        const tag = document.createElement('button');
        tag.type = 'button';
        tag.className = `deploy-macro-tag${stats.isOom ? ' is-oom' : stats.isWarn ? ' is-warn' : ''}`;
        tag.dataset.testid = `cluster-node-tag-${n}`;
        tag.dataset.node = String(n);
        const dotCls = stats.isOom ? 'is-oom' : stats.isWarn ? 'is-warn' : 'is-ok';
        const epSub = stats.epBadge ? ` · ${stats.epBadge}` : '';
        tag.innerHTML = `<i class="macro-dot ${dotCls}"></i><b>Node #${n}</b><span>${stats.ppBadge}${epSub}</span><small>${stats.usedGiB.toFixed(1)}/${stats.C}G</small>`;
        tag.onclick = (ev) => {
          ev.stopPropagation();
          onDrillNode?.(n);
        };
        labelsHost.append(tag);
        entryRef.tagEl = tag;
        entryRef.tickEl = makeTickEl(linesSvg, stats.isOom ? '#b54237' : '#58695f');
      }

      nodeEntries.push(entryRef);
      nodePorts.push({
        nodeIdx: n,
        rackIdx: rIdx,
        rx,
        x: rx + port.x,
        y: trayY + port.y,
        z: trayZ + port.z + face * .033,
      });
    }

    // Give the arcs clearance on the same side as the network interface.
    // Workbench instances represent independent service workers or explicit live conduits, not static teaching rack arcs.
    const suppressArcs = Boolean(pool.suppressInterNodeLinks || pool.workbenchMode);
    const links = suppressArcs ? [] : computeInterNodeLinks(pool, maxRenderNodes, spec);
    let primaryArcApex = null;
    const uniqueLinkLabels = [];
    links.forEach((lk, idx) => {
      const a = nodePorts[lk.fromNode];
      const b = nodePorts[lk.toNode];
      if (!a || !b) return;
      if (!uniqueLinkLabels.includes(lk.label)) uniqueLinkLabels.push(lk.label);
      const sameRack = a.rackIdx === b.rackIdx;
      const laneIdx = idx % 3;
      const bowZ = face * (5.93 + laneIdx * .54 + (sameRack ? 0 : .75));
      const sideX = sameRack ? a.rx + 3.95 + laneIdx * 0.54 : (a.rx + b.rx) * 0.5;
      const p0 = new THREE.Vector3(a.x, a.y, a.z);
      const p3 = new THREE.Vector3(b.x, b.y, b.z);
      const p1 = new THREE.Vector3(sameRack ? sideX : a.rx, a.y, bowZ);
      const p2 = new THREE.Vector3(sameRack ? sideX : b.rx, b.y, bowZ);
      const curve = new THREE.CatmullRomCurve3([
        p0, new THREE.Vector3(a.x,a.y,face*5.5), p1, p2, new THREE.Vector3(b.x,b.y,face*5.5), p3,
      ]);
      if (!primaryArcApex) primaryArcApex = curve.getPointAt(0.5);
      const mat =
        lk.kind === 'tp'
          ? MATS.tpArc
          : lk.kind === 'pcp'
            ? MATS.cpArc
            : lk.kind === 'pp'
              ? MATS.ppArc
              : lk.kind === 'dp'
                ? MATS.dpArc
                : MATS.epArc;
      const radius = lk.kind === 'pp' ? 0.105 : 0.085;
      addArcTube(curve, radius, mat, lk.kind === 'dp');
      if (lk.kind !== 'dp') {
        const pktMat =
          lk.kind === 'tp'
            ? MATS.pktTp
            : lk.kind === 'pcp'
              ? MATS.pktCp
              : lk.kind === 'pp'
                ? MATS.pktPp
                : MATS.pktEp;
        addPacket(curve, pktMat, (idx * 0.23) % 1, 0.28, false);
      }
    });

    if (primaryArcApex && uniqueLinkLabels.length && labelsHost) {
      const roceBadge = document.createElement('div');
      roceBadge.className = 'deploy-macro-badge';
      roceBadge.dataset.testid = 'cluster-roce-badge';
      roceBadge.innerHTML = `<b>${schematic ? '跨机通信示意' : face > 0 ? '前面板跨机互联' : '后面板跨机互联'}</b><span>${uniqueLinkLabels.slice(0, 2).join(' · ')}</span>`;
      labelsHost.append(roceBadge);
      staticBadges.push({
        anchorWorld: primaryArcApex.clone().add(new THREE.Vector3(0.45, 0.25, 0.1)),
        sideDir: 1,
        tagEl: roceBadge,
        tickEl: makeTickEl(linesSvg, '#9a4b86'),
        halfW: 78,
      });
    }

    // Folded cluster summary badge when cluster > rendered nodes
    if (pool.nodeCount > maxRenderNodes && labelsHost) {
      const badge = document.createElement('div');
      badge.className = 'deploy-macro-badge';
      badge.dataset.testid = 'cluster-scale-badge';
      badge.innerHTML = `<b>×${pool.nodeCount} 节点 (${totalRacksNeeded} 柜)</b><span>展示前 ${maxRenderNodes} 台节点 · 其余节点可用顶栏直跳</span>`;
      labelsHost.append(badge);
      staticBadges.push({
        anchorWorld: new THREE.Vector3(rackXs[rackXs.length - 1], 19.3, 1.5),
        tagEl: badge,
        tickEl: makeTickEl(linesSvg, '#936300'),
        halfW: 112,
      });
    }

    const populatedTop = Math.max(...rackTopHeights, 3.0);
    if (racksToRender > 1) {
      cameraPose = {
        pos: new THREE.Vector3(25.5, 17.8, 38.5),
        target: new THREE.Vector3(0, 10.8, -0.2),
        rearPos: new THREE.Vector3(-26.5, 17.2, -36.5),
        rearTarget: new THREE.Vector3(0, 9.8, -2.2),
        topDist: 44,
        shadowSpan: 26,
        near: 0.6,
        far: 185,
      };
    } else if (maxRenderNodes <= 4 && populatedTop <= 10.5) {
      // 2-4 nodes: slight 3/4 oblique view framing populated slots + front HBM + network indicators with generous top headroom
      cameraPose = {
        pos: new THREE.Vector3(21.5, 14.8, 33.5),
        target: new THREE.Vector3(0.9, 10.6, -0.3),
        rearPos: new THREE.Vector3(-22.5, 14.5, -29.5),
        rearTarget: new THREE.Vector3(0.5, Math.max(4.5, populatedTop * 0.65 + 1.2), -2.5),
        topDist: 38,
        shadowSpan: 22,
        near: 0.6,
        far: 175,
      };
    } else {
      cameraPose = {
        pos: new THREE.Vector3(22.5, 15.6, 35.0),
        target: new THREE.Vector3(0.8, 10.8, -0.3),
        rearPos: new THREE.Vector3(-23.5, 15.5, -31.5),
        rearTarget: new THREE.Vector3(0.5, 9.2, -2.5),
        topDist: 40,
        shadowSpan: 22,
        near: 0.6,
        far: 180,
      };
    }
    if (face > 0) {
      cameraPose.rearPos.z = -cameraPose.rearPos.z;
      cameraPose.rearTarget.z = -cameraPose.rearTarget.z;
    }
    return true;
  }

  function buildPdOverview(pdPlan, templates, spec) {
    clearMacro();
    if (!pdPlan?.prefill || !pdPlan?.decode) return false;
    const pPool = pdPlan.prefill;
    const dPool = pdPlan.decode;
    const pModelSpec = MODELS[pPool.targetModel];
    const dModelSpec = MODELS[dPool.targetModel];
    if (!pModelSpec || !dModelSpec || !templates[pPool.targetModel] || !templates[dPool.targetModel]) {
      return false;
    }
    mode = 'pd-overview';
    macroRoot.visible = true;

    const labelsHost = getLabelsTags();
    const linesSvg = getLabelsLines();
    if (labelsHost) labelsHost.replaceChildren();
    if (linesSvg) linesSvg.replaceChildren();

    const poolConfigs = [
      { role: 'prefill', pool: pPool, spec: pModelSpec, x: -7.8, yaw: 0.16, colX: -3.55, pedMat: MATS.pedestalP, title: 'Prefill 池 (kv_producer)' },
      { role: 'decode', pool: dPool, spec: dModelSpec, x: 7.8, yaw: -0.16, colX: 3.55, pedMat: MATS.pedestalD, title: 'Decode 池 (kv_consumer)' },
    ];

    const poolPortAnchors = {};
    let maxStackTop = 4.2;

    for (const cfg of poolConfigs) {
      const { role, pool, spec, x, yaw, colX, pedMat, title } = cfg;
      const poolGroup = new THREE.Group();
      poolGroup.position.set(x, 0, 0);
      poolGroup.rotation.y = yaw;

      // Ground hardware plinth base
      addBox(poolGroup, 5.9, 0.28, 9.6, pedMat, 0, 0.14, 0, true);

      const totalPoolNodes = Math.max(1, pool.nodeCount * Math.max(1, pool.instanceCount || 1));
      const {height, rackUnits} = templates[pool.targetModel].userData;
      const maxVisualStack = rackUnits >= 8 ? 2 : 4;
      const visualCount = Math.min(totalPoolNodes, maxVisualStack);
      const stepY = height + 0.26;
      const stats = evaluateStageOomState(pool, getStageBarForPpStage(pool, 0));

      for (let i = 0; i < visualCount; i += 1) {
        const trayY = 0.32 + i * stepY;
        const shell = pruneShell(templates[pool.targetModel].clone(true));
        shell.position.set(0, trayY, 0);
        configure(shell, true);
        poolGroup.add(shell);

        // Front HBM status LED bar per chassis
        const barY = trayY + Math.min(height * 0.22, 0.36);
        addNodeHbmBar(poolGroup, stats, 0.12, barY, shell.userData.depth/2 + .173, 3.6, 0.22, 0.08);
      }

      const stackTop = 0.32 + visualCount * stepY;
      maxStackTop = Math.max(maxStackTop, stackTop);

      // Hover halo enclosing the pool's hardware stack
      const halo = addEdges(
        poolGroup,
        5.5,
        Math.max(1.2, stackTop - 0.18),
        9.1,
        MATS.hoverBox,
        0,
        0.24 + (stackTop - 0.18) * 0.5,
        0,
        false,
      );
      halo.visible = false;

      // Route the three logical streams around the chassis from actual
      // network sockets, or from the explicitly schematic zone on 950DT.
      // A stream is not a count of physical cables or required ports.
      const {network, schematic} = ports(templates[pool.targetModel]);
      const sign = role === 'prefill' ? 1 : -1;
      const portMat = pdPlan.pdCrossBlocked ? MATS.corridorBlocked : MATS.corridorOk;
      const anchors = network.length ? network : [schematic];
      poolGroup.updateMatrixWorld(true);
      poolPortAnchors[role] = [-1, 0, 1].map((lane, i) => {
        const index = Math.max(0, Math.floor((anchors.length - 3) / 2)) + i;
        const pin = anchors[index % anchors.length].clone();
        pin.y += .32 + (visualCount - 1) * stepY;
        const face = Math.sign(pin.z);
        const dot = new THREE.Mesh(PORT_GEO, portMat);
        dot.position.copy(pin);
        dot.userData.ownGeo = false;
        dot.userData.ownMat = false;
        poolGroup.add(dot);
        const z = face * (Math.abs(pin.z) + .73 + lane * .163);
        const y = Math.min(stackTop * .55, 2.8) + lane * .32;
        const x = sign * (3.08 + lane * .17);
        return [
          pin, new THREE.Vector3(pin.x, pin.y, z), new THREE.Vector3(x, pin.y, z),
          new THREE.Vector3(x, y, face * 2.45), new THREE.Vector3(sign * 3.4, y, 0),
        ].map(point => point.applyMatrix4(poolGroup.matrixWorld));
      });

      macroRoot.add(poolGroup);

      // Representative single-Rank 3D HBM comparison column beside each pool
      const colH = 3.1;
      addRepresentativeHbmColumn(macroRoot, stats, colX, 0.02, 3.15, 0.92, 0.92, colH);

      const instCount = Math.max(1, pool.instanceCount || 1);
      const roleLetter = role === 'prefill' ? 'P' : 'D';
      const topoBrief = `TP${pool.tp}${pool.pp > 1 ? `·PP${pool.pp}` : ''}${pool.dp > 1 ? `·DP${pool.dp}` : ''}${pool.ep ? '·EP' : ''}`;
      const entryRef = {
        kind: 'pool',
        id: `pool-${role}`,
        poolRole: role,
        group: poolGroup,
        halo,
        anchorWorld: new THREE.Vector3(x, stackTop + 0.85, 1.2),
        stats,
        hoverText: `${title} · ×${instCount}${roleLetter} ${spec.short} (${topoBrief}) · 点击钻入单机内部拆解`,
      };

      poolGroup.traverse((m) => {
        if (m.isMesh) {
          m.userData.macroEntry = entryRef;
          pickables.push(m);
        }
      });

      if (labelsHost) {
        const tag = document.createElement('button');
        tag.type = 'button';
        tag.className = `deploy-macro-tag is-pool-card is-pool-${role}${stats.isOom ? ' is-oom' : stats.isWarn ? ' is-warn' : ''}`;
        tag.dataset.testid = `pd-pool-tag-${role}`;
        const dotCls = stats.isOom ? 'is-oom' : stats.isWarn ? 'is-warn' : 'is-ok';
        const shortRole = role === 'prefill' ? 'Prefill 池 (P)' : 'Decode 池 (D)';
        tag.innerHTML = `<span class="macro-pool-line"><i class="macro-dot ${dotCls}"></i><b>${shortRole} · ×${instCount}${roleLetter}</b></span><small>${spec.short} · ${topoBrief} · 点击钻入 →</small>`;
        tag.onclick = (ev) => {
          ev.stopPropagation();
          onDrillPool?.(role);
        };
        labelsHost.append(tag);
        entryRef.tagEl = tag;
        entryRef.tickEl = makeTickEl(linesSvg, role === 'prefill' ? '#0B877D' : '#3658D8');

        // HBM comparison callout anchored cleanly below/front of the representative column
        const colBadge = document.createElement('div');
        colBadge.className = `deploy-macro-badge is-hbm${stats.isOom ? ' is-oom' : ''}`;
        colBadge.dataset.testid = `pd-hbm-badge-${role}`;
        colBadge.innerHTML = `<b>${role === 'prefill' ? 'P 单 Rank HBM' : 'D 单 Rank HBM'}</b><span>权重 ${stats.wGiB.toFixed(1)}G · KV ${stats.kvGiB.toFixed(1)}G/${stats.C}G</span>`;
        labelsHost.append(colBadge);
        staticBadges.push({
          anchorWorld: new THREE.Vector3(colX + (role === 'prefill' ? -0.35 : 0.35), 0.25, 4.15),
          tagEl: colBadge,
          tickEl: makeTickEl(linesSvg, '#7b6a55'),
          halfW: 78,
        });
      }

      nodeEntries.push(entryRef);
    }

    // Center Mooncake / NIXL RDMA KV Transfer Corridor
    const isBlocked = Boolean(pdPlan.pdCrossBlocked);
    const pPorts = poolPortAnchors.prefill;
    const dPorts = poolPortAnchors.decode;
    const laneMat = isBlocked ? MATS.corridorBlocked : MATS.corridorOk;
    let corridorMidY = 2.4;

    for (let i = 0; i < 3; i += 1) {
      const p0 = pPorts[i].at(-1);
      const p3 = dPorts[i].at(-1);
      const midY = (p0.y + p3.y) * 0.5 + 0.45 + (i === 1 ? 0.16 : 0);
      if (i === 1) corridorMidY = midY;
      const p1 = new THREE.Vector3(p0.x + 1.8, midY, p0.z + (i - 1) * 0.25);
      const p2 = new THREE.Vector3(p3.x - 1.8, midY, p3.z + (i - 1) * 0.25);
      const curve = new THREE.CatmullRomCurve3([...pPorts[i], p1, p2, ...dPorts[i].reverse()]);
      addArcTube(curve, i === 1 ? 0.082 : 0.056, laneMat, isBlocked);
      if (!isBlocked) {
        addPacket(curve, MATS.pktKv, (i * 0.33) % 1, 0.32, false);
        addPacket(curve, MATS.pktKv, (i * 0.33 + 0.5) % 1, 0.32, false);
      }
    }

    if (isBlocked) {
      // Clear 3D red barrier X-gate in the center of the blocked corridor
      const gate = new THREE.Group();
      gate.position.set(0, corridorMidY, 0);
      const bar1 = new THREE.Mesh(UNIT_BOX, MATS.corridorBlocked);
      bar1.scale.set(0.18, 1.55, 0.18);
      bar1.rotation.z = Math.PI * 0.25;
      bar1.userData.ownGeo = false;
      bar1.userData.ownMat = false;
      const bar2 = new THREE.Mesh(UNIT_BOX, MATS.corridorBlocked);
      bar2.scale.set(0.18, 1.55, 0.18);
      bar2.rotation.z = -Math.PI * 0.25;
      bar2.userData.ownGeo = false;
      bar2.userData.ownMat = false;
      gate.add(bar1, bar2);
      macroRoot.add(gate);
    }

    if (labelsHost) {
      const info = describePdConnector(pdPlan.connector, isBlocked, pPool, dPool, spec, pdPlan.kvHeadMergeRatio);
      const xferTxt =
        Number.isFinite(pdPlan.singleReqTransferMiB) && pdPlan.singleReqTransferMiB > 0
          ? ` · 单请求 ≈ ${pdPlan.singleReqTransferMiB.toFixed(1)} MiB`
          : '';
      const corBadge = document.createElement('div');
      corBadge.className = `deploy-macro-corridor${isBlocked ? ' is-blocked' : ''}`;
      corBadge.dataset.testid = 'pd-corridor-badge';
      corBadge.innerHTML = isBlocked
        ? `<b>⛔ RDMA KV 通道阻断 · ${info.connName}</b><span>${info.tpMap} · ${info.blockReason}</span>`
        : `<b>⇄ ${info.connName} · RDMA KV 走廊</b><span>${info.dirLabel}</span><small>${info.tpMap}${xferTxt}</small>`;
      labelsHost.append(corBadge);
      staticBadges.push({
        anchorWorld: new THREE.Vector3(0, corridorMidY + 1.15, -0.35),
        tagEl: corBadge,
        tickEl: makeTickEl(linesSvg, isBlocked ? '#b54237' : '#087f73'),
        halfW: 118,
      });
    }

    const tallBoost = Math.max(0, maxStackTop - 6.2);
    const midY = Math.max(3.6, maxStackTop * 0.54 + 0.9);
    const camZ = 31.8 + tallBoost * 1.25;
    const camY = midY + 10.4 + tallBoost * 0.55;
    cameraPose = {
      pos: new THREE.Vector3(0.4, camY, camZ),
      target: new THREE.Vector3(0, midY, 0.3),
      rearPos: new THREE.Vector3(-1.5, midY + 9.5, -(camZ - 1.2)),
      rearTarget: new THREE.Vector3(0, midY, 0),
      topDist: 34 + tallBoost * 1.15,
      shadowSpan: 24,
      near: 0.5,
      far: 165,
    };
    return true;
  }

  function clearHover() {
    if (hoveredEntry) {
      if (hoveredEntry.halo) hoveredEntry.halo.visible = false;
      if (hoveredEntry.tagEl) hoveredEntry.tagEl.classList.remove('is-hover');
      hoveredEntry = null;
    }
  }

  function setHoverEntry(entry) {
    if (hoveredEntry === entry) return false;
    clearHover();
    hoveredEntry = entry;
    if (entry) {
      if (entry.halo) entry.halo.visible = true;
      if (entry.tagEl) entry.tagEl.classList.add('is-hover');
    }
    return true;
  }

  function raycastMacro(raycaster) {
    if (!mode || !pickables.length) return null;
    const hits = raycaster.intersectObjects(pickables, false);
    for (const h of hits) {
      if (h.object?.userData?.macroEntry) return h.object.userData.macroEntry;
    }
    return null;
  }

  const _projVec = new THREE.Vector3();
  let lastLabelsViewBox = '';
  let lastSizeModeKey = '';

  function invalidateLabelSizes() {
    lastSizeModeKey = '';
    lastProjectKey = '';
    for (const e of nodeEntries) {
      e._w = -1;
      e._h = -1;
    }
    for (const b of staticBadges) {
      b._w = -1;
      b._h = -1;
    }
  }

  if (typeof document !== 'undefined' && document.fonts?.ready) {
    document.fonts.ready.then(() => {
      if (!ctx.viewerDisposed) invalidateLabelSizes();
    });
  }

  function projectLabels() {
    const root = getLabelsRoot();
    if (!mode || !root) return;
    const stageEl = getStageEl();
    if (!stageEl) return;

    // Step 1 & 2 (Invalidate + Batched Read Phase BEFORE any DOM style writes)
    const rect = stageEl.getBoundingClientRect();
    const w = rect.width || 1;
    const h = rect.height || 1;
    const dpr = typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1;
    const bannerEl = getBannerEl();
    const bannerHidden = !bannerEl || bannerEl.hidden;
    const sizeModeKey = `${layoutEpoch}:${Math.round(w)}x${Math.round(h)}@${dpr}`;
    if (sizeModeKey !== lastSizeModeKey) {
      lastSizeModeKey = sizeModeKey;
      for (const e of nodeEntries) { e._w = -1; e._h = -1; }
      for (const b of staticBadges) { b._w = -1; b._h = -1; }
    }
    const projKey = `${sizeModeKey}:${bannerHidden ? 1 : 0}:${camera.position.x.toFixed(4)},${camera.position.y.toFixed(4)},${camera.position.z.toFixed(4)}:${camera.quaternion.x.toFixed(4)},${camera.quaternion.y.toFixed(4)},${camera.quaternion.z.toFixed(4)},${camera.quaternion.w.toFixed(4)}:${camera.fov.toFixed(2)}:${camera.aspect.toFixed(4)}`;
    if (projKey === lastProjectKey && !root.hidden) return;
    lastProjectKey = projKey;

    let bLeft = -1;
    let bRight = -1;
    let bSafeBase = 14;
    if (!bannerHidden) {
      const br = bannerEl.getBoundingClientRect();
      const relBottom = br.bottom - rect.top;
      const relTop = br.top - rect.top;
      if (relBottom > 4 && relTop < h * 0.45) {
        bLeft = br.left - rect.left;
        bRight = br.right - rect.left;
        bSafeBase = Math.min(h * 0.42, relBottom + 12);
      }
    }

    // Pure JS frustum check first to identify visible items without writing DOM styles.
    camera.updateMatrixWorld();
    const hiddenNodes = [];
    const activeNodes = [];
    for (const e of nodeEntries) {
      if (!e.tagEl) continue;
      _projVec.copy(e.anchorWorld).project(camera);
      if (_projVec.z > 1) {
        hiddenNodes.push(e);
        continue;
      }
      activeNodes.push({
        entry: e,
        ax: (_projVec.x * 0.5 + 0.5) * w,
        ay: (-_projVec.y * 0.5 + 0.5) * h,
      });
    }
    const hiddenBadges = [];
    const activeBadges = [];
    for (const b of staticBadges) {
      if (ctx.embedded) {
        hiddenBadges.push(b);
        continue;
      }
      _projVec.copy(b.anchorWorld).project(camera);
      if (_projVec.z > 1) {
        hiddenBadges.push(b);
        continue;
      }
      activeBadges.push({
        entry: b,
        ax: (_projVec.x * 0.5 + 0.5) * w,
        ay: (-_projVec.y * 0.5 + 0.5) * h,
      });
    }

    // Batch-measure only uncached/changed labels (zero reads on steady-state 60fps orbit frames).
    const needReveal = [];
    const rootWasHidden = root.hidden;
    const collectMeasure = (entry) => {
      const el = entry.tagEl;
      const contentKey = el.textContent ?? '';
      if (entry._w > 0 && entry._h > 0 && entry._contentKey === contentKey) return;
      if (rootWasHidden || el.style.display === 'none') {
        needReveal.push({ entry, el, contentKey });
      } else {
        entry._w = el.offsetWidth;
        entry._h = el.offsetHeight;
        entry._contentKey = contentKey;
      }
    };
    for (const item of activeNodes) collectMeasure(item.entry);
    for (const item of activeBadges) collectMeasure(item.entry);

    if (needReveal.length > 0) {
      if (rootWasHidden) root.hidden = false;
      for (const item of needReveal) {
        item.el.style.visibility = 'hidden';
        item.el.style.display = '';
      }
      for (const item of needReveal) {
        item.entry._w = item.el.offsetWidth;
        item.entry._h = item.el.offsetHeight;
        item.entry._contentKey = item.contentKey;
      }
    }

    // Step 3 (Pure JS 2D AABB Projection & Repulsion Solve)
    const minTopFor = (x, hw, tagH) =>
      (bRight > bLeft && x + hw + 6 > bLeft && x - hw - 6 < bRight ? bSafeBase : 14) + tagH;

    const vis = [];
    for (const { entry: e, ax, ay } of activeNodes) {
      const halfW = Math.min(168, Math.max(ctx.embedded ? 28 : 54, (e._w || 140) * 0.5));
      const tagH = Math.max(30, (e._h || 28) + 6);
      const sideOff = e.sideDir ? e.sideDir * (halfW + 18) : 0;
      vis.push({ el: e.tagEl, tickEl: e.tickEl, ax, ay, tx: ax + sideOff, ty: ay - (e.sideDir ? 0 : 10), halfW, tagH, sideDir: e.sideDir || 0 });
    }
    for (const { entry: b, ax, ay } of activeBadges) {
      const halfW = Math.min(150, b._w > 0 ? b._w * 0.5 : b.halfW || 72);
      const tagH = Math.max(36, (b._h || 34) + 8);
      const sideOff = b.sideDir ? b.sideDir * (halfW + 16) : 0;
      vis.push({ el: b.tagEl, tickEl: b.tickEl, ax, ay, tx: ax + sideOff, ty: ay - (b.sideDir ? 0 : 10), halfW, tagH, sideDir: b.sideDir || 0 });
    }

    for (const v of vis) {
      const mt = minTopFor(v.tx, v.halfW, v.tagH);
      if (v.ty < mt) v.ty = mt;
    }

    vis.sort((a, b) => a.ay - b.ay || a.ax - b.ax);
    for (let pass = 0; pass < 14; pass += 1) {
      for (let i = 0; i < vis.length; i += 1) {
        for (let j = i + 1; j < vis.length; j += 1) {
          const a = vis[i];
          const b = vis[j];
          const minX = a.halfW + b.halfW + 8;
          const minY = Math.max(a.tagH, b.tagH);
          const dx = b.tx - a.tx;
          const dy = b.ty - a.ty;
          if (Math.abs(dx) < minX && Math.abs(dy) < minY) {
            const pushY = (minY - Math.abs(dy)) * 0.55 + 2;
            if (a.ty <= b.ty) {
              a.ty -= pushY * 0.45;
              b.ty += pushY * 0.55;
            } else {
              b.ty -= pushY * 0.45;
              a.ty += pushY * 0.55;
            }
            const ma = minTopFor(a.tx, a.halfW, a.tagH);
            const mb = minTopFor(b.tx, b.halfW, b.tagH);
            if (a.ty < ma) {
              a.ty = ma;
              b.ty = Math.max(b.ty, ma + minY);
            }
            if (b.ty < mb) b.ty = mb;
          }
        }
      }
    }

    // Step 4 (Batched DOM Write Phase)
    const linesSvg = getLabelsLines();
    const nextVb = `0 0 ${w} ${h}`;
    if (linesSvg && nextVb !== lastLabelsViewBox) {
      linesSvg.setAttribute('viewBox', nextVb);
      lastLabelsViewBox = nextVb;
    }
    if (root.hidden) root.hidden = false;

    for (const e of hiddenNodes) {
      if (e.tagEl.style.display !== 'none') e.tagEl.style.display = 'none';
      if (e.tagEl.style.visibility === 'hidden') e.tagEl.style.visibility = '';
      if (e.tickEl) e.tickEl.setAttribute('d', '');
    }
    for (const b of hiddenBadges) {
      if (b.tagEl.style.display !== 'none') b.tagEl.style.display = 'none';
      if (b.tagEl.style.visibility === 'hidden') b.tagEl.style.visibility = '';
      if (b.tickEl) b.tickEl.setAttribute('d', '');
    }

    for (const v of vis) {
      const cx = THREE.MathUtils.clamp(v.tx, v.halfW + 8, Math.max(v.halfW + 8, w - v.halfW - 8));
      const cy = THREE.MathUtils.clamp(v.ty, minTopFor(cx, v.halfW, v.tagH), Math.max(v.tagH + 10, h - 10));
      if (v.el.style.display === 'none') v.el.style.display = '';
      if (v.el.style.visibility === 'hidden') v.el.style.visibility = '';
      v.el.style.left = `${cx.toFixed(1)}px`;
      v.el.style.top = `${cy.toFixed(1)}px`;
      if (v.tickEl) {
        if (Math.hypot(cx - v.ax, cy - v.ay) > 10) {
          const lx = v.sideDir ? cx - v.sideDir * Math.max(12, v.halfW - 2) : cx;
          const ly = v.sideDir ? cy - v.tagH * 0.42 : cy + 2;
          v.tickEl.setAttribute('d', `M${v.ax.toFixed(1)},${v.ay.toFixed(1)} L${lx.toFixed(1)},${ly.toFixed(1)}`);
        } else {
          v.tickEl.setAttribute('d', '');
        }
      }
    }
  }

  function tick(dtSec, reducedMotion) {
    if (!mode || !animPackets.length) return false;
    if (reducedMotion) {
      for (const pk of animPackets) {
        const u = (pk.phaseOffset + 0.35) % 1;
        pk.curve.getPointAt(pk.reverse ? 1 - u : u, pk.mesh.position);
      }
      return false;
    }
    animPhase = (animPhase + dtSec) % 1000;
    for (const pk of animPackets) {
      const u = (animPhase * pk.speed + pk.phaseOffset) % 1;
      const eased = u * u * (3 - 2 * u);
      pk.curve.getPointAt(pk.reverse ? 1 - eased : eased, pk.mesh.position);
      const s = 0.72 + 0.35 * Math.sin(u * Math.PI);
      pk.mesh.scale.setScalar(s);
    }
    return true;
  }

  function setTheme(theme) {
    const isBasalt = theme === 'basalt';
    activeTheme = isBasalt ? 'basalt' : 'porcelain';
    MATS.pedestalP.color.set(isBasalt ? '#22312b' : '#e6ede9');
    MATS.pedestalD.color.set(isBasalt ? '#222a36' : '#e6e8f0');
    MATS.uCollar.color.set(isBasalt ? '#eae7df' : '#17211f');
    MATS.outerFrame.color.set(isBasalt ? '#687771' : '#8a928f');
    MATS.uFrame.color.set(isBasalt ? '#98a49f' : '#66716d');
    MATS.hoverBox.color.set(isBasalt ? '#e6e8ec' : '#2c3137');
    MATS.tpArc.color.set(isBasalt ? '#7293ff' : '#3658d8');
    MATS.cpArc.color.set(isBasalt ? '#38c9db' : '#0d7a8c');
    MATS.ppArc.color.set(isBasalt ? '#f0b24a' : '#c07a10');
    MATS.epArc.color.set(isBasalt ? '#cc7aff' : '#8f3ab8');
    MATS.dpArc.color.set(isBasalt ? '#38d6c4' : '#0b877d');
    MATS.corridorOk.color.set(isBasalt ? '#cc7aff' : '#8f3ab8');
    MATS.pktKv.color.set(isBasalt ? '#7293ff' : '#3658d8');
    MATS.pktPp.color.set(isBasalt ? '#f0b24a' : '#c07a10');
    MATS.pktEp.color.set(isBasalt ? '#cc7aff' : '#8f3ab8');
    MATS.pktTp.color.set(isBasalt ? '#7293ff' : '#3658d8');
    MATS.pktCp.color.set(isBasalt ? '#38c9db' : '#0d7a8c');
    const linesSvg = getLabelsLines();
    if (linesSvg) {
      for (const p of linesSvg.querySelectorAll('path')) {
        p.setAttribute('stroke', resolveTickStroke(p.dataset.baseStroke, isBasalt));
      }
    }
    layoutEpoch += 1;
    lastProjectKey = '';
  }

  function dispose() {
    clearMacro();
    scene.remove(macroRoot);
    UNIT_BOX.dispose();
    PKT_GEO.dispose();
    PORT_GEO.dispose();
    BEAD_GEO.dispose();
    for (const m of Object.values(MATS)) m.dispose();
  }

  return {
    root: macroRoot,
    get nodes() {
      return nodeEntries;
    },
    get mode() {
      return mode;
    },
    get cameraPose() {
      return cameraPose;
    },
    get hasAnimation() {
      return Boolean(mode && animPackets.length > 0);
    },
    buildCluster,
    buildPdOverview,
    clear: clearMacro,
    clearHover,
    setHoverEntry,
    raycastMacro,
    projectLabels,
    invalidateLabelSizes,
    tick,
    setTheme,
    dispose,
  };
}
