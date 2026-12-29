import { blocksAtLength } from "../../../../sim/modelspec/kvAdmission";
import { GIB } from "../../../../sim/modelspec/workbenchCapacity";
import {
  type DeploymentHost,
  defaultDie,
  deploymentSnapshot,
  type RuntimeLoad,
} from "../../../../sim/pareto/a3/workbenchSnapshots";
import type { WorkbenchDeploymentReport } from "../../../../sim/pareto/a3/workbenchTrace";
import { placeRulerLabels, rulerSegments } from "../rulerGeometry";
import { type PlateFrameContext, renderMonographPlateSvg } from "./monographPlateFrame";
import {
  escapeXml,
  formatNumber,
  LAYOUT_METRICS,
  type MonographExportPalette,
  safeCoord,
} from "./monographTheme";

const gib = (bytes: number) => (bytes / GIB).toFixed(2);
const fmtInt = (n: number) => Math.round(n).toLocaleString("en-US");

function poolTagStyle(role: DeploymentHost["role"]["role"], p: MonographExportPalette) {
  if (role === "prefill")
    return { text: "PREFILL POOL", bg: p.weightSoft, border: p.weight, ink: p.weightInk };
  if (role === "decode") return { text: "DECODE POOL", bg: p.kvSoft, border: p.kv, ink: p.kvInk };
  return { text: "COLOCATED DIE", bg: p.tokenSoft, border: p.token, ink: p.tokenInk };
}

function parallelStr(role: DeploymentHost["role"]): string {
  const s = role.plan.inputSummary;
  const parts = [`TP${role.tpSize}`];
  if (role.dpSize > 1) parts.push(`DP${role.dpSize}`);
  if (role.ppSize > 1) parts.push(`PP${role.ppSize}`);
  if (s.pcpSize > 1) parts.push(`PCP${s.pcpSize}`);
  if (s.dcpSize > 1) parts.push(`DCP${s.dcpSize}`);
  if (role.enableEp && role.plan.isMoe) parts.push(`EP${s.epWorldSize}`);
  return parts.join(" · ");
}

function renderPoolRulerBlock(
  host: DeploymentHost,
  width: number,
  p: MonographExportPalette,
  yOffset: number,
) {
  const die = defaultDie(host);
  const c = die.capacity;
  const oom = c.budgetGap > 0;
  const trackW = width - 28;
  const { x, domain, segments } = rulerSegments(c, trackW);
  const tag = poolTagStyle(host.role.role, p);

  const labelAnchors = segments
    .filter((s) => s.bytes > 0 && !(oom && s.kind === "reserve"))
    .map((s) => {
      const span = s.right - s.left;
      const prefix =
        s.kind === "weight" ? "权重 " : s.kind === "runtime" ? "运行时 " : s.kind === "kv" ? "KV " : "预留 ";
      const text = `${prefix}${gib(s.bytes)}G`;
      return { key: s.kind, center: (s.left + s.right) / 2, span, width: text.length * 7.2 + 12, text };
    });
  const placed = placeRulerLabels(labelAnchors, trackW, 8, 0);
  const calloutRows = Math.max(0, ...placed.map((l) => l.row + 1));

  const barTop = 62 + calloutRows * 20;
  const barH = 26;
  const cardTop = barTop + barH + 30;
  const blockH = cardTop + 66;

  const hbmGiB = c.hbm / GIB;
  const tickStep = hbmGiB <= 32 ? 8 : hbmGiB <= 64 ? 16 : 32;
  const ticks: number[] = [];
  for (let g = 0; g < hbmGiB; g += tickStep) ticks.push(g * GIB);

  const segColors: Record<string, { fill: string; text: string }> = {
    weight: { fill: p.weight, text: p.inkInverse },
    runtime: { fill: p.runtime, text: p.inkInverse },
    kv: { fill: p.kv, text: p.inkInverse },
    reserve: { fill: p.reserve, text: p.ink2 },
  };

  const barsSvg = segments
    .filter((s) => s.right - s.left > 0.5)
    .map((s) => {
      const col = segColors[s.kind] ?? { fill: p.reserve, text: p.ink };
      return `<rect x="${safeCoord(s.left)}" y="0" width="${safeCoord(Math.max(1, s.right - s.left))}" height="${barH}" fill="${col.fill}" />`;
    })
    .join("");

  const oomSvg = oom
    ? `<rect x="${safeCoord(x(c.budget))}" y="0" width="${safeCoord(Math.max(2, x(c.budgetGap)))}" height="${barH}" fill="url(#hbm-oom-hatch-${p.theme})" stroke="${p.danger}" stroke-width="1" />` +
      `<line x1="${safeCoord(x(c.hbm))}" y1="-6" x2="${safeCoord(x(c.hbm))}" y2="${barH + 6}" stroke="${p.danger}" stroke-width="2" />`
    : `<line x1="${safeCoord(x(c.budget))}" y1="-4" x2="${safeCoord(x(c.budget))}" y2="${barH + 4}" stroke="${p.ink2}" stroke-width="1.2" stroke-dasharray="3 2" />`;

  const labelsSvg = placed
    .map((item) => {
      const anchor = labelAnchors.find((a) => a.key === item.key)!;
      if (item.row < 0) {
        const textFill = item.key === "reserve" ? p.ink2 : "#ffffff";
        return `<text x="${safeCoord(item.x)}" y="${safeCoord(barTop + 17)}" text-anchor="middle" class="mono-tick" fill="${textFill}">${escapeXml(anchor.text)}</text>`;
      }
      const ly = 56 + item.row * 20;
      const clampedX = Math.max(36, Math.min(trackW - 36, item.x));
      return (
        `<path d="M${safeCoord(clampedX)} ${safeCoord(ly + 3)} L${safeCoord(item.center)} ${safeCoord(barTop - 2)}" stroke="${p.lineStrong}" stroke-width="1" fill="none" />` +
        `<text x="${safeCoord(clampedX)}" y="${safeCoord(ly)}" text-anchor="middle" class="mono-tick" fill="${p.ink2}">${escapeXml(anchor.text)}</text>`
      );
    })
    .join("");

  const ticksSvg = ticks
    .filter((b) => x(b) < x(c.budget) - 36)
    .map(
      (b) =>
        `<line x1="${safeCoord(x(b))}" y1="${barH}" x2="${safeCoord(x(b))}" y2="${barH + 5}" stroke="${p.lineStrong}" stroke-width="1" />` +
        `<text x="${safeCoord(x(b))}" y="${barH + 17}" text-anchor="${b === 0 ? "start" : "middle"}" class="mono-tick" fill="${p.inkFaint}">${b / GIB}G</text>`,
    )
    .join("");

  const stage = host.role.plan.fourQuestions.q2Capacity.ppStageSlices?.find(
    (s) => s.stageIndex === die.ppStageIndex,
  );
  const blockSize = stage?.layout.blockSize ?? host.role.blockSizeTokens;
  const refTokens = Math.min(4096, host.role.maxModelLen);
  const blocksPerRef = stage?.layout
    ? blocksAtLength(stage.layout, refTokens)
    : Math.max(1, Math.ceil(refTokens / Math.max(1, blockSize)));
  const perLaneReq = blocksPerRef > 0 ? Math.floor(c.availableBlocks / blocksPerRef) : 0;
  const poolReq = perLaneReq * host.role.dpSize * host.role.instanceCount;
  const reservePct = Math.round((1 - c.budget / Math.max(1, c.hbm)) * 100);

  const cardW = (trackW - 30) / 4;
  const kpis = [
    {
      dot: p.weight,
      label: "WEIGHT · 模型权重",
      val: `${gib(c.weight)} GiB`,
      sub:
        die.weights.routedExpertBytes > 0
          ? `路由专家 ${gib(die.weights.routedExpertBytes)}G · 其余 ${gib(c.weight - die.weights.routedExpertBytes)}G`
          : `静态权重 · ${host.role.plan.inputSummary.weightPrecision.toUpperCase()}`,
    },
    {
      dot: p.runtime,
      label: "RUNTIME · 运行时",
      val: `${gib(c.runtime)} GiB`,
      sub: `激活峰值 + ACLGraph / 缓冲`,
    },
    {
      dot: oom ? p.danger : p.kv,
      label: oom ? "KV DEFICIT · 显存缺口" : "KV CACHE · 可用缓存",
      val: oom ? `缺 ${fmtInt(c.missingBlocks)} 块` : `${gib(c.kv)} GiB`,
      sub: oom
        ? `最低 KV ${gib(c.minimumKv)} GiB · 需减长或增卡`
        : `${fmtInt(c.availableBlocks)} 块 (${blockSize}t) · ${refTokens >= 1024 ? `${refTokens / 1024}K` : refTokens} ≈ ${fmtInt(poolReq)} 条`,
    },
    {
      dot: oom ? p.danger : p.reserve,
      label: oom ? "STATUS · 预算超限" : "RESERVE · 物理预留",
      val: oom ? `+${gib(c.budgetGap)} GiB` : `${gib(c.reserve)} GiB (${reservePct}%)`,
      sub: oom
        ? `物理超出 ${gib(c.physicalOverflow)} GiB · 无法启动`
        : `预算 ${gib(c.budget)} / 物理 ${hbmGiB.toFixed(1)} GiB`,
    },
  ];

  const cardsSvg = kpis
    .map((k, i) => {
      const cx = i * (cardW + 10);
      return [
        `<g transform="translate(${safeCoord(cx)}, ${cardTop})">`,
        `  <rect x="0" y="0" width="${safeCoord(cardW)}" height="54" rx="5" fill="${p.surfaceElevated}" stroke="${p.line}" stroke-width="1" />`,
        `  <rect x="10" y="12" width="7" height="7" rx="1.5" fill="${k.dot}" />`,
        `  <text x="22" y="19" class="mono-eyebrow" fill="${p.inkFaint}">${escapeXml(k.label)}</text>`,
        `  <text x="10" y="36" class="mono-val" fill="${p.ink}">${escapeXml(k.val)}</text>`,
        `  <text x="10" y="49" class="foot-note" fill="${p.inkMuted}">${escapeXml(k.sub)}</text>`,
        `</g>`,
      ].join("");
    })
    .join("");

  const markup = [
    `<g transform="translate(0, ${safeCoord(yOffset)})">`,
    `  <rect x="0" y="0" width="${width}" height="${blockH}" rx="7" fill="${p.surfaceSunken}" stroke="${p.line}" stroke-width="1" />`,
    `  <g transform="translate(14, 14)">`,
    `    <rect x="0" y="0" width="106" height="20" rx="4" fill="${tag.bg}" stroke="${tag.border}" stroke-width="1" />`,
    `    <text x="53" y="13.5" text-anchor="middle" class="mono-eyebrow" fill="${tag.ink}">${tag.text}</text>`,
    `    <text x="118" y="14" class="mono-spec" fill="${p.ink}">${escapeXml(`${host.label} · Card ${die.cardIndex} / Die ${die.dieIndex} (${parallelStr(host.role)})`)}</text>`,
    `    <text x="${trackW}" y="14" text-anchor="end" class="mono-tick" fill="${p.inkMuted}">${escapeXml(`${host.role.instanceCount} 实例 · u=${(c.budget / Math.max(1, c.hbm)).toFixed(2)} · HBM ${hbmGiB.toFixed(1)} GiB`)}</text>`,
    `  </g>`,
    `  <g transform="translate(14, 0)">`,
    `    <g transform="translate(0, ${barTop})">`,
    `      <rect x="0" y="0" width="${trackW}" height="${barH}" rx="3" fill="${p.surfaceElevated}" stroke="${p.lineStrong}" stroke-width="1" />`,
    barsSvg,
    oomSvg,
    ticksSvg,
    `      <text x="${safeCoord(x(c.budget))}" y="${barH + 17}" text-anchor="middle" class="mono-tick" fill="${p.ink2}">预算 ${gib(c.budget)}G</text>`,
    `      <text x="${safeCoord(x(c.hbm))}" y="${barH + 17}" text-anchor="end" class="mono-tick" fill="${oom ? p.dangerInk : p.inkMuted}">${hbmGiB.toFixed(1)}G${domain > c.hbm ? ` (需 ${gib(domain)}G)` : ""}</text>`,
    `    </g>`,
    labelsSvg,
    cardsSvg,
    `  </g>`,
    `</g>`,
  ].join("\n");

  return { markup, height: blockH, kvBytes: c.kv };
}

export function serializeHbmCompositionSvg(
  ctx: PlateFrameContext,
  report: WorkbenchDeploymentReport,
  load: RuntimeLoad,
  baselineReport?: WorkbenchDeploymentReport | null,
): string {
  const p = ctx.palette;
  const innerW = LAYOUT_METRICS[ctx.layout].innerWidth;
  const snap = deploymentSnapshot(report, load);
  const pools: DeploymentHost[] = [];
  if (report.effectiveConfig.topology === "pd") {
    const pHost = snap.hosts.find((h) => h.role.role === "prefill");
    const dHost = snap.hosts.find((h) => h.role.role === "decode");
    if (pHost) pools.push(pHost);
    if (dHost) pools.push(dHost);
  } else if (snap.hosts[0]) {
    pools.push(snap.hosts[0]);
  }

  let cursorY = 0;
  const blocks: string[] = [];
  const kvByRole: Partial<Record<"prefill" | "decode", number>> = {};

  for (const host of pools) {
    const rendered = renderPoolRulerBlock(host, innerW, p, cursorY);
    blocks.push(rendered.markup);
    if (host.role.role === "prefill" || host.role.role === "decode") {
      kvByRole[host.role.role] = rendered.kvBytes;
    }
    cursorY += rendered.height + 16;
  }

  if (kvByRole.prefill && kvByRole.decode && kvByRole.prefill > 0) {
    const ratio = kvByRole.decode / kvByRole.prefill;
    blocks.push(
      `<g transform="translate(0, ${safeCoord(cursorY)})">` +
        `<rect x="0" y="0" width="${innerW}" height="32" rx="5" fill="${p.kvSoft}" stroke="${p.kv}" stroke-width="1" />` +
        `<text x="14" y="20.5" class="mono-spec" fill="${p.kvInk}">非对称 PD 双池 KV 配比：Decode 池单 Die 可用 KV 为 Prefill 池的 ${formatNumber(ratio, 2)}×（${gib(kvByRole.decode)} GiB vs ${gib(kvByRole.prefill)} GiB）</text>` +
        `</g>`,
    );
    cursorY += 44;
  }

  if (baselineReport) {
    const baseSnap = deploymentSnapshot(baselineReport, load);
    const fmtDelta = (label: string, baseHost: DeploymentHost, curHost: DeploymentHost) => {
      const baseDie = defaultDie(baseHost);
      const curDie = defaultDie(curHost);
      const dWeight = (curDie.capacity.weight - baseDie.capacity.weight) / GIB;
      const dKv = (curDie.capacity.kv - baseDie.capacity.kv) / GIB;
      const dBlocks = curDie.capacity.availableBlocks - baseDie.capacity.availableBlocks;
      return `${label}权重 ${dWeight >= 0 ? "+" : ""}${formatNumber(dWeight, 2)} GiB · 可用 KV ${dKv >= 0 ? "+" : ""}${formatNumber(dKv, 2)} GiB · 可用块 ${dBlocks >= 0 ? "+" : ""}${fmtInt(dBlocks)}`;
    };

    const deltaLines: string[] = [];
    if (report.effectiveConfig.topology === "pd" && baselineReport.effectiveConfig.topology === "pd") {
      const baseP = baseSnap.hosts.find((h) => h.role.role === "prefill");
      const curP = pools.find((h) => h.role.role === "prefill");
      const baseD = baseSnap.hosts.find((h) => h.role.role === "decode");
      const curD = pools.find((h) => h.role.role === "decode");
      if (baseP && curP) deltaLines.push(fmtDelta("Prefill 池 ", baseP, curP));
      if (baseD && curD) deltaLines.push(fmtDelta("Decode 池 ", baseD, curD));
    } else {
      const curHost = pools.find((h) => h.role.role === "decode") ?? pools[0] ?? snap.hosts[0];
      const baseHost =
        baseSnap.hosts.find((h) => h.role.role === curHost?.role.role) ??
        baseSnap.hosts.find((h) => h.role.role === "decode") ??
        baseSnap.hosts[0];
      if (baseHost && curHost) {
        deltaLines.push(fmtDelta("", baseHost, curHost));
      }
    }

    if (deltaLines.length > 0) {
      const boxH = deltaLines.length > 1 ? 52 : 32;
      const texts = deltaLines
        .map(
          (line, idx) =>
            `<text x="14" y="${safeCoord(20.5 + idx * 20)}" class="mono-spec" fill="${p.tokenInk}">${idx === 0 ? "A → B 单 Die 显存变化：" : "　　　　　　　　　　　"}${escapeXml(line)}</text>`,
        )
        .join("");
      blocks.push(
        `<g transform="translate(0, ${safeCoord(cursorY)})">` +
          `<rect x="0" y="0" width="${innerW}" height="${boxH}" rx="5" fill="${p.tokenSoft}" stroke="${p.token}" stroke-width="1" />` +
          texts +
          `</g>`,
      );
      cursorY += boxH + 12;
    }
  }

  const defsMarkup = `<pattern id="hbm-oom-hatch-${p.theme}" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="8" height="8" fill="${p.dangerSoft}" /><line x1="0" y1="0" x2="0" y2="8" stroke="${p.danger}" stroke-width="2" /></pattern>`;

  return renderMonographPlateSvg(ctx, {
    plateTag: "PLATE 01 · HBM",
    title: "单 Die HBM 显存结构与 KV 缓存预算标尺",
    subtitle:
      report.effectiveConfig.topology === "pd"
        ? "Prefill / Decode 双池逐项核算（权重 · 运行时 · KV 缓存池 · 物理预留）"
        : "单机混部逐项核算（权重 · 运行时激活/图捕获 · KV 缓存池 · 物理预留）",
    bodyWidth: innerW,
    bodyHeight: Math.max(120, cursorY - 6),
    defsMarkup,
    bodyMarkup: blocks.join("\n"),
    provenanceOverride: "analytical",
    provenanceDetailOverride: "单 Die 物理权重 / 运行时 / KV 显存确定性账本核算（analytical）",
    footnotes: [
      (() => {
        const pQ2 = report.primaryPlan.fourQuestions.q2Capacity;
        const dQ2 =
          report.effectiveConfig.topology === "pd" ? report.decodePlan?.fourQuestions.q2Capacity : null;
        const pBlkTok = pQ2.effectiveBlockSize;
        const pBlkKiB = formatNumber(pQ2.kvBytesPerBlock / 1024, 1);
        if (
          dQ2 &&
          (dQ2.effectiveBlockSize !== pBlkTok || Math.abs(dQ2.kvBytesPerBlock - pQ2.kvBytesPerBlock) > 1)
        ) {
          const dBlkKiB = formatNumber(dQ2.kvBytesPerBlock / 1024, 1);
          return `注：KV 页块 P 池 block_size = ${pBlkTok} tokens（${pBlkKiB} KiB/块），D 池 block_size = ${dQ2.effectiveBlockSize} tokens（${dBlkKiB} KiB/块）；物理显存上限按操作系统可见 HBM 核算。`;
        }
        return `注：KV 页块大小 block_size = ${report.kvCapacity.blockSizeTokens} tokens，单块 ${formatNumber(report.kvCapacity.kvBytesPerBlock / 1024, 1)} KiB；物理显存上限按操作系统可见 HBM 核算。`;
      })(),
    ],
  });
}
