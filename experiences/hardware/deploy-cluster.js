import * as THREE from 'three';
import {mountPosition, ports, pruneShell} from './assembly-layout.js';
import {addComputePanel, buildBank, envelopes, faceDepth, phoenixOffsets} from './cabinet-bank.js';
import {is950Model} from './model-catalog.js';
import {SUPERPODS, slotCenter} from './superpod-catalog.js';
import {
  applyArchitecturalClay,
  createChamferedPlinth,
  getMemoryKindForModel,
  resolveDeviceCapacityGiB,
  updateChamferedPlinthTheme,
} from './device-anchors.js';
import { DEPLOY_CARDS } from './deploy-protocol.js';

const NS = 'http://www.w3.org/2000/svg';

// Cabinet coordinates are mm. The macro scene and extracted blades use dm.
const rack950 = SUPERPODS['atlas-950'];
const npuSlots = rack950.compute.filter(slot => slot.part === 'npu');
const [bladeHeight, bladeWidth, bladeDepth] = envelopes.npu.map(mm => mm / 100);
const blade950 = {height:bladeHeight, width:bladeWidth, depth:bladeDepth, rackUnits:1};
const phoenixY = .22;
// Four blind mates on the inside of the rack, matching bladeMates in cabinet-bank.
function phoenixPorts() {
  return phoenixOffsets.map(x => new THREE.Vector3(x / 100, phoenixY, -bladeDepth / 2));
}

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

export function resolveLimitingStageStats(pool) {
  const ppCount = Math.max(1, pool?.pp || 1);
  if (ppCount <= 1 || !Array.isArray(pool?.ppStageBars) || !pool.ppStageBars.length) {
    return {
      ...evaluateStageOomState(pool, getStageBarForPpStage(pool, 0)),
      limitingStageIdx: 0,
      hasMultiplePp: ppCount > 1,
    };
  }
  let worstIdx = 0;
  let worstState = evaluateStageOomState(pool, getStageBarForPpStage(pool, 0));
  for (let s = 1; s < ppCount; s += 1) {
    const bar = getStageBarForPpStage(pool, s);
    if (!bar) continue;
    const st = evaluateStageOomState(pool, bar);
    if (
      (st.isOom && !worstState.isOom) ||
      (st.isOom === worstState.isOom && st.usedGiB > worstState.usedGiB)
    ) {
      worstState = st;
      worstIdx = s;
    }
  }
  return { ...worstState, limitingStageIdx: worstIdx, hasMultiplePp: true };
}

export function computePoolFleetCards(pool) {
  const instCount = Math.max(1, pool?.instanceCount || 1);
  const cardMeta = pool?.cardId && DEPLOY_CARDS[pool.cardId] ? DEPLOY_CARDS[pool.cardId] : null;
  const diesPerCard =
    cardMeta?.dies ??
    (pool?.targetModel === 'atlas-800i-a3' || pool?.targetModel === 'atlas-800-3000' ? 2 : 1);
  const ranksPerNode = Math.max(1, pool?.ranksPerNode || cardMeta?.ranks || 8);
  const ranksPerInstance = Math.max(1, pool?.totalRanks || 1);
  const visible = Array.isArray(pool?.visibleDevices) && pool.visibleDevices.length > 0 ? pool.visibleDevices : null;
  let cardsPerInstance;
  if (visible) {
    const slots = new Set();
    for (let r = 0; r < ranksPerInstance; r += 1) {
      const nodeIdx = Math.floor(r / ranksPerNode);
      const localIdx = r % ranksPerNode;
      const physDev =
        r < visible.length
          ? visible[r]
          : localIdx < visible.length
            ? visible[localIdx]
            : localIdx;
      const safeDev = Number.isInteger(physDev) && physDev >= 0 ? physDev : localIdx;
      slots.add(`${nodeIdx}:${Math.floor(safeDev / diesPerCard)}`);
    }
    cardsPerInstance = Math.max(1, slots.size);
  } else {
    let total = 0;
    let rem = ranksPerInstance;
    while (rem > 0) {
      const nodeRanks = Math.min(ranksPerNode, rem);
      total += Math.max(1, Math.ceil(nodeRanks / diesPerCard));
      rem -= nodeRanks;
    }
    cardsPerInstance = Math.max(1, total);
  }
  return {
    instCount,
    diesPerCard,
    cardsPerInstance,
    totalFleetDies: ranksPerInstance * instCount,
    totalFleetCards: cardsPerInstance * instCount,
  };
}

export function formatPoolTopoBrief(pool) {
  const parts = [`TP${pool.tp}`];
  if (pool.pp > 1) parts.push(`PP${pool.pp}`);
  if (pool.dp > 1) parts.push(`DP${pool.dp}`);
  if (pool.pcp > 1) parts.push(`PCP${pool.pcp}`);
  if (pool.dcp > 1) parts.push(`DCP${pool.dcp}`);
  if (pool.ep) parts.push('EP');
  return parts.join('·');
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
    resources,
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
  const PKT_GEO = new THREE.SphereGeometry(0.068, 10, 8);
  const PORT_GEO = new THREE.SphereGeometry(0.064, 10, 8);
  const BEAD_GEO = new THREE.CylinderGeometry(0.028, 0.028, 0.22, 7);

  const MATS = {
    slotPick: new THREE.MeshBasicMaterial({visible:false}),
    trackBg: new THREE.MeshStandardMaterial({ color: '#262C36', roughness: 0.78, metalness: 0.08 }),
    weight: new THREE.MeshStandardMaterial({ color: '#D48814', roughness: 0.48, metalness: 0.08 }),
    kv: new THREE.MeshStandardMaterial({ color: '#3658D8', roughness: 0.46, metalness: 0.08 }),
    runtime: new THREE.MeshStandardMaterial({ color: '#596270', roughness: 0.56, metalness: 0.06 }),
    oom: new THREE.MeshStandardMaterial({
      color: '#C92A2A',
      roughness: 0.38,
      metalness: 0.08,
      emissive: '#4d130e',
    }),
    okLed: new THREE.MeshStandardMaterial({
      color: '#0B877D',
      roughness: 0.34,
      emissive: '#053a35',
    }),
    warnLed: new THREE.MeshStandardMaterial({
      color: '#D48814',
      roughness: 0.34,
      emissive: '#4f3104',
    }),
    oomLed: new THREE.MeshStandardMaterial({
      color: '#C92A2A',
      roughness: 0.34,
      emissive: '#5e1410',
    }),
    uCollar: new THREE.MeshStandardMaterial({ color: '#111315', roughness: 0.58, metalness: 0.14 }),
    pedestalP: new THREE.MeshStandardMaterial({ color: '#F0EDE6', roughness: 0.88, metalness: 0.03 }),
    pedestalD: new THREE.MeshStandardMaterial({ color: '#F0EDE6', roughness: 0.88, metalness: 0.03 }),
    torBody: new THREE.MeshStandardMaterial({ color: '#2b3934', roughness: 0.56, metalness: 0.2 }),
    tpArc: new THREE.MeshStandardMaterial({
      color: '#3658D8',
      roughness: 0.42,
      metalness: 0.12,
      emissive: '#101d4d',
    }),
    cpArc: new THREE.MeshStandardMaterial({
      color: '#0D7A8C',
      roughness: 0.42,
      metalness: 0.12,
      emissive: '#05262c',
    }),
    ppArc: new THREE.MeshStandardMaterial({
      color: '#C07A10',
      roughness: 0.42,
      metalness: 0.12,
      emissive: '#332004',
    }),
    epArc: new THREE.MeshStandardMaterial({
      color: '#8036A7',
      roughness: 0.42,
      metalness: 0.12,
      emissive: '#220b2e',
    }),
    dpArc: new THREE.MeshStandardMaterial({
      color: '#0B877D',
      roughness: 0.42,
      metalness: 0.12,
      emissive: '#042c28',
    }),
    corridorOk: new THREE.MeshStandardMaterial({
      color: '#8036A7',
      roughness: 0.44,
      metalness: 0.12,
      emissive: '#1D0A28',
    }),
    corridorBlocked: new THREE.MeshStandardMaterial({
      color: '#C92A2A',
      roughness: 0.38,
      metalness: 0.10,
      emissive: '#4d130e',
    }),
    pktKv: new THREE.MeshBasicMaterial({ color: '#3658D8' }),
    pktPp: new THREE.MeshBasicMaterial({ color: '#C07A10' }),
    pktEp: new THREE.MeshBasicMaterial({ color: '#8036A7' }),
    pktTp: new THREE.MeshBasicMaterial({ color: '#3658D8' }),
    pktCp: new THREE.MeshBasicMaterial({ color: '#0D7A8C' }),
    outerFrame: new THREE.LineBasicMaterial({ color: '#7A828C', transparent: true, opacity: 0.38 }),
    uFrame: new THREE.LineDashedMaterial({
      color: '#4E555E',
      dashSize: 0.06,
      gapSize: 0.045,
      transparent: true,
      opacity: 0.86,
    }),
    oomFrame: new THREE.LineBasicMaterial({ color: '#C92A2A', transparent: true, opacity: 0.96 }),
    hoverBox: new THREE.LineBasicMaterial({ color: '#111315', transparent: true, opacity: 1 }),
  };

  let mode = null; // null | 'cluster' | 'pd-overview'
  let pickables = [];
  let cabinetOccluders = [];
  let nodeEntries = []; // { kind:'node'|'pool', id, nodeIdx?, poolRole?, group, halo, tagEl, tickEl, anchorWorld, labelFull, labelCompact, hoverText }
  let animPackets = []; // { curve, mesh, phaseOffset, speed, reverse }
  let staticBadges = []; // { anchorWorld, tagEl, tickEl, halfW }
  let plinthGroups = [];
  let clayShells = [];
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
    cabinetOccluders = [];
    nodeEntries = [];
    animPackets = [];
    staticBadges = [];
    plinthGroups = [];
    clayShells = [];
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
    // Grounded miniature chamfered mineral plinth for the HBM gauge
    const miniPlinth = createChamferedPlinth(colW + 0.42, colD + 0.42, 0.16, activeTheme);
    miniPlinth.position.y = 0.16;
    g.add(miniPlinth);
    plinthGroups.push(miniPlinth);

    const yBase = 0.18;
    let cur = 0;
    const C = stats.C;
    for (const [val, mat] of deploymentBands(stats, MATS)) {
      const lo = Math.min(cur, C);
      const hi = Math.min(cur + val, C);
      cur += val;
      if (hi - lo > 0.004 * C) {
        const h = ((hi - lo) / C) * fullH;
        addBox(g, colW, Math.max(0.025, h - 0.012), colD, mat, 0, yBase + (lo / C) * fullH + h * 0.5, 0, true);
      }
    }
    addEdges(g, colW + 0.03, fullH, colD + 0.03, MATS.outerFrame, 0, yBase + fullH * 0.5, 0, false);
    // Crisp etched 1-u boundary collar at exact geometric B/H
    addBox(g, colW + 0.06, 0.024, colD + 0.06, MATS.uCollar, 0, yBase + stats.u * fullH, 0);
    const remH = Math.max(0.03, (1 - stats.u) * fullH);
    addEdges(
      g,
      colW + 0.04,
      remH,
      colD + 0.04,
      stats.isOom ? MATS.oomFrame : MATS.uFrame,
      0,
      yBase + stats.u * fullH + remH * 0.5,
      0,
      !stats.isOom,
    );
    if (stats.physOverflow) {
      const oomH = Math.min(0.4 * fullH, Math.max(0.1, ((stats.usedGiB - C) / C) * fullH));
      addBox(g, colW + 0.06, oomH, colD + 0.06, MATS.oom, 0, yBase + fullH + 0.03 + oomH * 0.5, 0);
    } else if (stats.isOom) {
      const overLo = stats.budgetGiB;
      const overHi = Math.min(C, Math.max(stats.usedGiB, stats.budgetGiB + 0.05 * C));
      const overH = Math.max(0.06, ((overHi - overLo) / C) * fullH);
      addBox(g, colW + 0.04, overH, colD + 0.04, MATS.oom, 0, yBase + (overLo / C) * fullH + overH * 0.5, 0);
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

  // A free-standing pool needs just the NPU blade exterior. The cabinet
  // builder already draws these same faces on all eight installed blades.
  function makeBladeExterior() {
    const shell = new THREE.Group();
    shell.name = 'atlas-950-npu-blade';
    shell.userData = {...blade950};
    addBox(shell, bladeWidth, bladeHeight - .01, bladeDepth - .02,
      resources.cabinetMats?.plate ?? MATS.torBody, 0, bladeHeight / 2, 0);
    const front = new THREE.Group();
    front.position.set(0, bladeHeight / 2, bladeDepth / 2);
    addComputePanel(front, resources, 'npu');
    const back = new THREE.Group();
    back.position.set(0, phoenixY, -bladeDepth / 2);
    addComputePanel(back, resources, 'mates');
    addComputePanel(back, resources, 'water');
    shell.add(front, back);
    return shell;
  }

  function addCabinet(cabinet) {
    cabinet.traverseVisible((mesh) => {
      if (mesh.isMesh && mesh.material.visible && !mesh.material.transparent) cabinetOccluders.push(mesh);
    });
    macroRoot.add(cabinet);
  }

  function buildCluster(pool, templates, spec) {
    clearMacro();
    if (!pool) return false;
    const blade = is950Model(pool.targetModel);
    if (!blade && (!templates.cabinet || !templates[pool.targetModel])) return false;
    const modelSpec = MODELS[pool.targetModel];
    if (!modelSpec) return false;
    mode = 'cluster';
    macroRoot.visible = true;

    const labelsHost = getLabelsTags();
    const linesSvg = getLabelsLines();
    if (labelsHost) labelsHost.replaceChildren();
    if (linesSvg) linesSvg.replaceChildren();

    const perRackCap = blade ? npuSlots.length : Math.max(1, Math.min(8, modelSpec.slots));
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
      for (const [index, rx] of rackXs.entries()) {
        if (blade) {
          const {root} = buildBank(rack950, resources, {type:'compute', index});
          root.scale.setScalar(.01);
          root.position.x = rx;
          addCabinet(root);
          continue;
        }
        const cab = configure(templates.cabinet.clone(true), true);
        cab.position.set(rx, 0, 0);
        cab.traverse((o) => {
          if (o.userData.kind === 'door') o.visible = false;
        });
        addCabinet(cab);
      }
    }

    const model = blade ? null : templates[pool.targetModel];
    const {height, depth, rackUnits} = blade ? blade950 : model.userData;
    const {network, schematic} = blade ? {network:phoenixPorts()} : ports(model);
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
      const {y: trayY, z: trayZ} = blade ? {
        y: slotCenter(rack950, npuSlots[slotInRack]) / 100 - height / 2,
        z: faceDepth(rack950) / 100 - depth / 2,
      } : mountPosition(templates.cabinet, model, slotInRack);
      rackTopHeights[rIdx] = Math.max(rackTopHeights[rIdx], trayY + height);

      const nodeGroup = new THREE.Group();
      nodeGroup.position.set(rx, trayY, trayZ);
      if (blade && !pool.hideCabinets) {
        // Only this node's front face is selectable. A full-depth hit box
        // would also pick through the vertical interconnects at the rear.
        addBox(nodeGroup, bladeWidth, height, .04, MATS.slotPick, 0, height / 2, depth / 2 + .12);
      } else if (blade) {
        nodeGroup.add(makeBladeExterior());
      } else {
        const shell = retainFullSection ? model.clone(true) : pruneShell(model.clone(true));
        configure(shell, true);
        applyArchitecturalClay(shell, activeTheme);
        clayShells.push(shell);
        nodeGroup.add(shell);
      }

      const hostSlice = Array.isArray(pool.hosts) && pool.hosts[n] ? pool.hosts[n] : null;
      const stats = computeNodeOverviewStats(hostSlice || pool, hostSlice ? 0 : n, spec);
      // Crisp 3D HBM status bar mounted on chassis front-lower bezel strip
      const barY = blade ? height / 2 : Math.min(height * 0.24, 0.42);
      const barH = blade ? .20 : rackUnits >= 8 ? 0.34 : 0.26;
      addNodeHbmBar(nodeGroup, stats, 0.12, barY, depth / 2 + (blade ? .34 : .173), 3.8, barH, 0.09);

      // Hover highlight bounding box around chassis
      const halo = addEdges(
        nodeGroup,
        blade ? bladeWidth : 5.22,
        blade ? height : Math.max(0.75, height + 0.06),
        blade ? .08 : depth + .26,
        MATS.hoverBox,
        0,
        height * 0.5,
        blade ? depth / 2 + .32 : 0,
        false,
      );
      halo.visible = false;

      // A 950 network path starts at an internal Phoenix blind mate.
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
        anchorWorld: new THREE.Vector3(rx + sideDir * 2.68, trayY + height * (blade ? .5 : .52),
          blade ? trayZ + depth / 2 + .32 : 4.35),
        stats,
        hoverText: `Node #${n} (${stats.ppBadge} · ${stats.usedGiB.toFixed(1)}/${stats.C} GiB) · ${blade ? npuSlots[slotInRack].at + ' OU · 点击查看 NPU 刀片' : '点击钻入单机拆解'}`,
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
      const exitZ = face * (blade ? rack950.depth / 200 + .1 : 5.5);
      const bowZ = exitZ + face * (.43 + laneIdx * .54 + (sameRack ? 0 : .75));
      const sideX = sameRack ? a.rx + 3.95 + laneIdx * 0.54 : (a.rx + b.rx) * 0.5;
      const p0 = new THREE.Vector3(a.x, a.y, a.z);
      const p3 = new THREE.Vector3(b.x, b.y, b.z);
      const p1 = new THREE.Vector3(sameRack ? sideX : a.rx, a.y, bowZ);
      const p2 = new THREE.Vector3(sameRack ? sideX : b.rx, b.y, bowZ);
      const curve = new THREE.CatmullRomCurve3([
        p0, new THREE.Vector3(a.x,a.y,exitZ), p1, p2, new THREE.Vector3(b.x,b.y,exitZ), p3,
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
      roceBadge.innerHTML = `<b>${blade ? '柜内 Phoenix 互联示意' : schematic ? '跨机通信示意' : face > 0 ? '前面板跨机互联' : '后面板跨机互联'}</b><span>${uniqueLinkLabels.slice(0, 2).join(' · ')}</span>`;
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
    const available = pool => is950Model(pool.targetModel) || templates[pool.targetModel];
    if (!pModelSpec || !dModelSpec || !available(pPool) || !available(dPool)) {
      return false;
    }
    mode = 'pd-overview';
    macroRoot.visible = true;

    const labelsHost = getLabelsTags();
    const linesSvg = getLabelsLines();
    if (labelsHost) labelsHost.replaceChildren();
    if (linesSvg) linesSvg.replaceChildren();

    const poolConfigs = [
      { role: 'prefill', pool: pPool, spec: pModelSpec, x: -7.5, yaw: 0.14, colX: -3.25, title: 'Prefill 池 (kv_producer)' },
      { role: 'decode', pool: dPool, spec: dModelSpec, x: 7.5, yaw: -0.14, colX: 3.25, title: 'Decode 池 (kv_consumer)' },
    ];

    const poolPortAnchors = {};
    let maxStackTop = 4.2;

    for (const cfg of poolConfigs) {
      const { role, pool, spec, x, yaw, colX, title } = cfg;
      const poolGroup = new THREE.Group();
      poolGroup.position.set(x, 0, 0);
      poolGroup.rotation.y = yaw;

      // Grounded chamfered architectural mineral plinth base (zero busy gridlines)
      const plinthH = 0.28;
      const poolPlinth = createChamferedPlinth(6.2, 10.2, plinthH, activeTheme);
      poolPlinth.position.y = plinthH;
      poolGroup.add(poolPlinth);
      plinthGroups.push(poolPlinth);

      const { instCount, diesPerCard, totalFleetDies, totalFleetCards } = computePoolFleetCards(pool);
      const totalPoolNodes = Math.max(1, pool.nodeCount * instCount);
      const blade = is950Model(pool.targetModel);
      const model = blade ? null : templates[pool.targetModel];
      const {height, rackUnits, depth} = blade ? blade950 : model.userData;
      // The power connector projects 185 mm behind the Phoenix plane.
      // Center the full 965 mm envelope over the plinth.
      const trayZ = blade ? (9.65 - depth) / 2 : 0;
      const maxVisualStack = rackUnits >= 8 ? 2 : 4;
      const visualCount = Math.min(totalPoolNodes, maxVisualStack);
      const stepY = height + 0.22;
      // Show worst / limiting PP stage instead of hardcoded PP stage 0
      const stats = resolveLimitingStageStats(pool);
      const memKind = getMemoryKindForModel(pool.targetModel);
      const capGiB = resolveDeviceCapacityGiB(pool);

      for (let i = 0; i < visualCount; i += 1) {
        const trayY = plinthH + 0.04 + i * stepY;
        const shell = blade ? makeBladeExterior() : pruneShell(model.clone(true));
        shell.position.set(0, trayY, trayZ);
        if (!blade) {
          configure(shell, true);
          applyArchitecturalClay(shell, activeTheme);
          clayShells.push(shell);
        }
        poolGroup.add(shell);

        // Front HBM status LED bar per chassis
        const barY = trayY + (blade ? height / 2 : Math.min(height * 0.22, 0.36));
        addNodeHbmBar(poolGroup, stats, 0.12, barY, trayZ + depth / 2 + (blade ? .34 : .173), 3.6, 0.20, 0.075);
      }

      const stackTop = plinthH + 0.04 + visualCount * stepY;
      maxStackTop = Math.max(maxStackTop, stackTop);

      // Hover halo enclosing the pool's hardware stack
      const halo = addEdges(
        poolGroup,
        5.5,
        Math.max(1.2, stackTop - 0.18),
        blade ? 10.5 : 9.1,
        MATS.hoverBox,
        0,
        0.24 + (stackTop - 0.18) * 0.5,
        0,
        false,
      );
      halo.visible = false;

      // Route three restrained Monograph RDMA streams from the chassis network face smoothly into the center channel
      const {network, schematic} = blade ? {network:phoenixPorts()} : ports(model);
      const sign = role === 'prefill' ? 1 : -1;
      const portMat = pdPlan.pdCrossBlocked ? MATS.corridorBlocked : MATS.corridorOk;
      const anchors = network.length ? network : [schematic];
      poolGroup.updateMatrixWorld(true);
      poolPortAnchors[role] = [-1, 0, 1].map((lane, i) => {
        const index = Math.max(0, Math.floor((anchors.length - 3) / 2)) + i;
        const pin = anchors[index % anchors.length].clone();
        pin.z += trayZ;
        pin.y += plinthH + 0.04 + (visualCount - 1) * stepY;
        const face = Math.sign(pin.z);
        const dot = new THREE.Mesh(PORT_GEO, portMat);
        dot.position.copy(pin);
        dot.userData.ownGeo = false;
        dot.userData.ownMat = false;
        poolGroup.add(dot);
        const exitZ = face * (Math.abs(pin.z) + 0.42 + lane * 0.1);
        const channelY = Math.min(stackTop * 0.52, 2.75) + lane * 0.24;
        const shoulderX = sign * (3.15 + lane * 0.12);
        if (blade) {
          // The three logical streams clear the rear power tongue before
          // curving around the blade, never crossing the blade housing.
          const z = -5.3 + lane * .12;
          return [
            pin, new THREE.Vector3(pin.x, pin.y, z),
            new THREE.Vector3(shoulderX, pin.y, z),
            new THREE.Vector3(sign * 3.55, channelY, lane * .18),
          ].map(point => point.applyMatrix4(poolGroup.matrixWorld));
        }
        return [
          pin,
          new THREE.Vector3(pin.x * 0.35 + shoulderX * 0.65, pin.y * 0.6 + channelY * 0.4, exitZ * 0.72),
          new THREE.Vector3(shoulderX, channelY, face * 1.15),
          new THREE.Vector3(sign * 3.55, channelY, lane * 0.18),
        ].map((point) => point.applyMatrix4(poolGroup.matrixWorld));
      });

      macroRoot.add(poolGroup);

      // Crisp proportional low-profile HBM gauge beside each pool (no ugly towering floor blocks)
      const colH = 1.55;
      addRepresentativeHbmColumn(macroRoot, stats, colX, 0, 3.25, 1.16, 0.72, colH);

      const roleLetter = role === 'prefill' ? 'P' : 'D';
      const topoBrief = formatPoolTopoBrief(pool);
      const poolSkuShort = pool.cardId === '950pr-128g' ? '昇腾 950PR' : MODELS[pool.targetModel].short;
      const isRep = visualCount < totalPoolNodes;
      const form = blade ? (pool.targetModel === 'ascend-950pr' ? '1OU 刀片示意 · ' : '1OU 刀片 · ') : isRep ? '代表机框 · ' : '';
      const fleetTag = `${form}共 ${instCount}${roleLetter} (${totalFleetCards} 卡${diesPerCard > 1 ? ` / ${totalFleetDies} Die` : ''})`;
      const ppLimitTxt = stats.hasMultiplePp ? ` · PP${stats.limitingStageIdx} 瓶颈` : '';
      const entryRef = {
        kind: 'pool',
        id: `pool-${role}`,
        poolRole: role,
        group: poolGroup,
        halo,
        anchorWorld: new THREE.Vector3(x * 0.92, stackTop + 0.72, 0.8),
        stats,
        hoverText: `${title} · ${fleetTag} · ${poolSkuShort} (${topoBrief}) · ${blade ? 'Phoenix 内部互联示意 · 点击查看刀片' : '点击钻入单机内部拆解'}`,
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
        tag.innerHTML = `<span class="macro-pool-line"><i class="macro-dot ${dotCls}"></i><b>${shortRole} · ${fleetTag}</b></span><small>${poolSkuShort} · ${topoBrief} · 点击钻入 →</small>`;
        tag.onclick = (ev) => {
          ev.stopPropagation();
          onDrillPool?.(role);
        };
        labelsHost.append(tag);
        entryRef.tagEl = tag;
        entryRef.tickEl = makeTickEl(linesSvg, role === 'prefill' ? '#0B877D' : '#3658D8');

        // HBM / LPDDR4X comparison callout anchored cleanly below/front of the proportional gauge
        const colBadge = document.createElement('div');
        colBadge.className = `deploy-macro-badge is-hbm${stats.isOom ? ' is-oom' : ''}`;
        colBadge.dataset.testid = `pd-hbm-badge-${role}`;
        const gaugeTitle = `${role === 'prefill' ? 'P' : 'D'} 单 Rank ${memKind}${ppLimitTxt}`;
        colBadge.innerHTML = `<b>${gaugeTitle}</b><span>权重 ${stats.wGiB.toFixed(1)}G · KV ${stats.kvGiB.toFixed(1)}G / ${capGiB}G</span>`;
        labelsHost.append(colBadge);
        staticBadges.push({
          anchorWorld: new THREE.Vector3(colX + (role === 'prefill' ? -0.25 : 0.25), 0.24, 4.15),
          tagEl: colBadge,
          tickEl: makeTickEl(linesSvg, '#7b6a55'),
          halfW: 92,
        });
      }

      nodeEntries.push(entryRef);
    }

    // Center Mooncake / NIXL RDMA KV Transfer Corridor (restrained Monograph curves)
    const isBlocked = Boolean(pdPlan.pdCrossBlocked);
    const pPorts = poolPortAnchors.prefill;
    const dPorts = poolPortAnchors.decode;
    const laneMat = isBlocked ? MATS.corridorBlocked : MATS.corridorOk;
    let corridorMidY = 2.4;

    for (let i = 0; i < 3; i += 1) {
      const p0 = pPorts[i].at(-1);
      const p3 = dPorts[i].at(-1);
      const midY = (p0.y + p3.y) * 0.5 + 0.28 + (i === 1 ? 0.12 : 0);
      if (i === 1) corridorMidY = midY;
      const midZ = (i - 1) * 0.18;
      const p1 = new THREE.Vector3(p0.x + 1.35, midY, midZ);
      const p2 = new THREE.Vector3(p3.x - 1.35, midY, midZ);
      const curve = new THREE.CatmullRomCurve3([...pPorts[i], p1, p2, ...dPorts[i].slice().reverse()]);
      addArcTube(curve, i === 1 ? 0.036 : 0.022, laneMat, isBlocked);
      if (!isBlocked) {
        addPacket(curve, MATS.pktKv, (i * 0.33) % 1, 0.28, false);
        addPacket(curve, MATS.pktKv, (i * 0.33 + 0.5) % 1, 0.28, false);
      }
    }

    if (isBlocked) {
      // Clear 3D red barrier X-gate in the center of the blocked corridor
      const gate = new THREE.Group();
      gate.position.set(0, corridorMidY, 0);
      const bar1 = new THREE.Mesh(UNIT_BOX, MATS.corridorBlocked);
      bar1.scale.set(0.14, 1.35, 0.14);
      bar1.rotation.z = Math.PI * 0.25;
      bar1.userData.ownGeo = false;
      bar1.userData.ownMat = false;
      const bar2 = new THREE.Mesh(UNIT_BOX, MATS.corridorBlocked);
      bar2.scale.set(0.14, 1.35, 0.14);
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
          ? ` · ${pdPlan.singleReqTransferMiB.toFixed(1)} MiB/req`
          : '';
      const corBadge = document.createElement('div');
      corBadge.className = `deploy-macro-corridor${isBlocked ? ' is-blocked' : ''}`;
      corBadge.dataset.testid = 'pd-corridor-badge';
      corBadge.innerHTML = isBlocked
        ? `<b>⛔ RDMA KV 通道阻断 · ${info.connName}</b><span>${info.tpMap} · ${info.blockReason}</span>`
        : `<b>⇄ ${info.connName} · RDMA KV 走廊</b><span>${info.dirLabel}</span><small>${info.tpMap}${xferTxt}</small>`;
      labelsHost.append(corBadge);
      staticBadges.push({
        anchorWorld: new THREE.Vector3(0, corridorMidY + 1.05, -0.3),
        tagEl: corBadge,
        tickEl: makeTickEl(linesSvg, isBlocked ? '#C92A2A' : '#8036A7'),
        halfW: 132,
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
    const [hit] = raycaster.intersectObjects(pickables, false);
    if (!hit) return null;
    // Only test the instanced rack geometry when the ray would select a node.
    if (cabinetOccluders.length) {
      const [blocker] = raycaster.intersectObjects(cabinetOccluders, false);
      if (blocker && blocker.distance < hit.distance) return null;
    }
    return hit.object.userData.macroEntry;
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
    camera.updateMatrixWorld(true);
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
        entry._w = Math.max(el.offsetWidth, el.scrollWidth);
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
        item.entry._w = Math.max(item.el.offsetWidth, item.el.scrollWidth);
        item.entry._h = item.el.offsetHeight;
        item.entry._contentKey = item.contentKey;
      }
    }

    // Step 3 (Pure JS 2D AABB Projection & Repulsion Solve)
    const minTopFor = (x, hw, tagH) =>
      (bRight > bLeft && x + hw + 6 > bLeft && x - hw - 6 < bRight ? bSafeBase : 14) + tagH;

    const vis = [];
    for (const { entry: e, ax, ay } of activeNodes) {
      const halfW = Math.min(186, Math.max(ctx.embedded ? 28 : 64, (e._w || 140) * 0.5));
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
    MATS.weight.color.set(isBasalt ? '#F0A93B' : '#D48814');
    MATS.runtime.color.set(isBasalt ? '#8E99AB' : '#596270');
    MATS.kv.color.set(isBasalt ? '#6C9BFF' : '#3658D8');
    MATS.pedestalP.color.set(isBasalt ? '#1C222E' : '#F0EDE6');
    MATS.pedestalD.color.set(isBasalt ? '#1C222E' : '#F0EDE6');
    MATS.uCollar.color.set(isBasalt ? '#E6E8EC' : '#111315');
    MATS.outerFrame.color.set(isBasalt ? '#666F7D' : '#7A828C');
    MATS.uFrame.color.set(isBasalt ? '#939BA8' : '#4E555E');
    MATS.hoverBox.color.set(isBasalt ? '#E6E8EC' : '#111315');
    MATS.tpArc.color.set(isBasalt ? '#6C9BFF' : '#3658D8');
    MATS.cpArc.color.set(isBasalt ? '#38C9DB' : '#0D7A8C');
    MATS.ppArc.color.set(isBasalt ? '#F0A93B' : '#C07A10');
    MATS.epArc.color.set(isBasalt ? '#BA7CE8' : '#8036A7');
    MATS.dpArc.color.set(isBasalt ? '#38D6C4' : '#0B877D');
    MATS.corridorOk.color.set(isBasalt ? '#BA7CE8' : '#8036A7');
    MATS.pktKv.color.set(isBasalt ? '#6C9BFF' : '#3658D8');
    MATS.pktPp.color.set(isBasalt ? '#F0A93B' : '#C07A10');
    MATS.pktEp.color.set(isBasalt ? '#BA7CE8' : '#8036A7');
    MATS.pktTp.color.set(isBasalt ? '#6C9BFF' : '#3658D8');
    MATS.pktCp.color.set(isBasalt ? '#38C9DB' : '#0D7A8C');
    for (const pg of plinthGroups) updateChamferedPlinthTheme(pg, activeTheme);
    for (const sh of clayShells) applyArchitecturalClay(sh, activeTheme);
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
