import * as T from "three";
import { INK, type InferenceKit, inferenceSceneKit, V, type Values } from "./inference-scene-kit";
import { span } from "./scene-easing";
import { CLAY_SPECS, getMonographPalette } from "./scene-engine/monographPalette";
import {
  ATTENTION,
  ATTENTION_OUTPUT,
  ATTENTION_TOTAL,
  inferenceFrame,
  KV_BLOCKS,
  kvOwnership,
  kvRow,
  kvSlot,
  numberText,
  pdStageStatus,
} from "./scene-inference";
import { setWidePolylinePoints } from "./scene-polyline";
import { epTransferPath } from "./wiki-parallel-strategy-renderer";

const blank = (rows: number, cols: number): Values =>
  Array.from({ length: rows }, () => Array<string>(cols).fill(""));

function attentionScene(k: InferenceKit) {
  const q = k.matrix("Q7 · 查询 / 4 通道", [ATTENTION.query], V(-1.4, 2), INK.blue, 0.64);
  const keys = k.matrix(
    "K · 用来匹配",
    ATTENTION.keys,
    V(-4.8, -1.5),
    INK.gold,
    0.58,
    Array.from({ length: 8 }, (_, i) => `位置${i}`),
    [1.16, 0.58, 0.58, 0.58],
  );
  const vals = k.matrix("V · 取回的内容", ATTENTION.values, V(-1.4, -1.5), INK.blue, 0.58);
  const weights = k.matrix(
    "原始份数",
    ATTENTION.mass.map((x) => [x]),
    V(2, -1.5),
    INK.violet,
    0.58,
    [],
    [1.1],
  );
  const total = k.matrix("总份数", [[8]], V(4.7, 0.25), INK.violet, 0.85);
  const out = k.matrix("注意力输出 O · 4 通道", [ATTENTION_OUTPUT], V(-3.8, -6.55), INK.green, 0.94);
  out.titlePoint.y = -0.76;
  const incoming = k.matrix("当前行 × 占比", blank(1, 4), V(3.8, -5.05), INK.green, 0.94);
  incoming.titlePoint.set(0, -0.76, 0.3);
  const sumIntake = k.matrix("本行已到达", blank(1, 4), V(-3.8, -5.05), INK.green, 0.94);
  sumIntake.titlePoint.set(0, -0.76, 0.3);
  let focusChannel = 0;
  let lastP = 0;
  out.cells.forEach((cell, c) => {
    k.pick(cell, () => {
      focusChannel = c;
      step(lastP);
      k.render();
    });
  });
  const equation = k.label("同一位置的 K、V 在同一行", V(0, -8.15), "equation");
  const contribution = k.transfer([ATTENTION_OUTPUT], INK.green, 1.05);
  const readLine = k.wire([V(0, 0), V(0, 0)], INK.green);
  const readBead = k.box(V(0, 0), V(0.15, 0.15, 0.15), INK.green);
  const match = k.wire([V(0, 0), V(0, 0)], INK.gold);
  const overview = k.label("单头注意力逻辑展开 · 位置 7 查询历史 0..7", V(0, 8.15), "region");
  const singleOwner = k.ownership(0, V(-4.8, 1.35), "本卡 NPU 0");
  k.memory(0, [q, keys, vals, weights, out]);
  const step = (p: number) => {
    lastP = p;
    const f = inferenceFrame(0, p);
    const row = Math.min(7, Math.floor(f.local * 8));
    q.group.position.set(-1.4, 2, 0);
    overview.textContent = "单头注意力逻辑展开 · 位置 7 查询历史 0..7";
    singleOwner.line.visible = true;
    singleOwner.caption.style.visibility = "visible";
    keys.write(ATTENTION.keys, { focus: f.phase === 1 ? row : undefined });
    vals.write(ATTENTION.values, { focus: f.phase === 3 ? row : undefined });
    weights.title.textContent = f.phase >= 2 ? "占比 · 总和 1" : "原始份数";
    weights.write(
      ATTENTION.mass.map((x, i) => [
        f.phase === 0 || (f.phase === 1 && i > row) ? "" : f.phase >= 2 ? (i % 2 ? "3/16" : "1/16") : x,
      ]),
      { focus: f.phase === 1 || f.phase === 3 ? row : undefined },
    );
    total.write([[f.phase >= 2 ? ATTENTION_TOTAL : ""]]);
    const rowLocal = f.local * 8 - row;
    const weighted = ATTENTION.values[row]!.map((x) => (x * ATTENTION.mass[row]!) / ATTENTION_TOTAL);
    incoming.group.visible = f.phase === 3;
    incoming.title.textContent = "当前行 × 占比";
    incoming.write([f.phase === 3 && rowLocal >= 0.2 ? weighted : ["", "", "", ""]]);
    sumIntake.group.visible = f.phase === 3;
    sumIntake.write([rowLocal >= 0.65 ? weighted : ["", "", "", ""]]);
    const arrived = rowLocal >= 0.78;
    const written = f.phase > 3 ? 8 : f.phase === 3 ? row + Number(arrived) : 0;
    k.compute(0, f.phase === 1 || (f.phase === 3 && written < 8));
    const sum = Array.from({ length: 4 }, (_, c) =>
      ATTENTION.values
        .slice(0, written)
        .reduce((s, v, i) => s + (v[c]! * ATTENTION.mass[i]!) / ATTENTION_TOTAL, 0),
    );
    out.write([written ? sum : ["", "", "", ""]], {
      focusCell: written === 8 ? focusChannel : undefined,
    });
    contribution(
      incoming.group.position.clone(),
      sumIntake.group.position.clone(),
      span(rowLocal, 0.3, 0.65),
      f.phase === 3 && rowLocal >= 0.3,
      [weighted],
    );
    readLine.visible = f.phase === 3 && rowLocal < 0.3;
    readBead.visible = f.phase === 3 && rowLocal > 0 && rowLocal < 0.2;
    if (f.phase === 3) {
      const path = epTransferPath(vals.rowPoint(row, 1), incoming.group.position.clone(), 0.7);
      setWidePolylinePoints(readLine, path.getPoints(40));
      readBead.position.copy(path.getPoint(Math.min(1, rowLocal / 0.2)));
    }
    match.visible = f.phase === 1;
    // Selection rather than a flying Q copy: the query remains at its source.
    match.position.set(0, 0, 0);
    if (f.phase === 1) {
      const a = q.rowPoint(0),
        b = keys.rowPoint(row, 1);
      // A short corner remains outside the K grid.
      const points = [a, V(-3.25, a.y, 0.3), V(-3.25, b.y, 0.3), b];
      setWidePolylinePoints(match, points);
    }
    const oFull = numberText(ATTENTION_OUTPUT[focusChannel]!);
    equation.textContent = [
      "Q 找谁 · K 管匹配 · V 给内容",
      "Q·K ÷ √4 → exp → 非负份数",
      "总份数 Z = 8：0.5÷8 = 1/16；1.5÷8 = 3/16",
      written === 8
        ? `通道 ${focusChannel} 输出 = ${oFull} · 整表 O = [25, 15, 12.5, 7.5]（点击任一通道切换）`
        : "同列相加，得到一行四通道上下文",
    ][f.phase]!;
  };
  return step;
}

function cacheScene(k: InferenceKit, isBasalt: () => boolean, onThemeSync: (fn: () => void) => void) {
  // Decouple hardware bird's-eye depth from numerical matrix reading planes (~10 deg off face-on, orbit <= 17 deg).
  const readingTilt = -0.345;
  const positions = k.compactCache
    ? [V(1.65, 0.35, 3.65), V(-2.25, 1.85, -1.5), V(2.25, 1.85, -1.5)]
    : [V(0, 0.75, 2.35), V(-4.35, 1.35, -1.1), V(4.35, 1.35, -1.1)];
  const table = k.matrix(
    "这条请求的块表 · 记地址",
    [KV_BLOCKS.map((id) => `块 ${id}`)],
    V(k.compactCache ? -1.0 : -3.2, 4.75, -4.2),
    INK.gold,
    0.88,
    [],
    [1.8, 1.8, 1.8],
  );
  const r2 = k.matrix(
    "请求 B 的块表",
    [["块 7"]],
    V(k.compactCache ? 2.8 : 3.5, 4.75, -4.2),
    INK.violet,
    0.88,
    [],
    [1.8],
  );
  k.label("位置", V(-2.55, -1.32, 0.16), "row", table.group);
  const ranges = ["0–3", "4–7", "8–11"].map((range, i) =>
    k.label(range, V((i - 1) * 1.8, -1.32, 0.16), "status", table.group),
  );
  const groupPositions = [4, 5, 6, 7].map((position, i) => {
    const label = k.label(String(position), V((i - 1.5) * 0.48, -1.32, 0.16), "status", table.group);
    if (position === 6) {
      label.dataset.highlight = "true";
      label.style.padding = "1px 3px";
    }
    return label;
  });
  const sharedRange = k.label("位置 0–3", V(0, -1.32, 0.16), "status", r2.group);
  const row = k.matrix(
    "新数据 · 位置 6",
    [kvRow(6)],
    V(k.compactCache ? -2.25 : -4.35, k.compactCache ? -0.95 : -1.05, k.compactCache ? 5.1 : 5.05),
    INK.blue,
    0.76,
  );
  row.write([kvRow(6)], { color: INK.blue, highlightCells: [0, 1, 2, 3] });
  for (const m of [table, r2]) m.titlePoint.set(0, 1.18, 0.3);
  row.titlePoint.set(0, -0.92, 0.22);
  const pools = KV_BLOCKS.map((id, i) => {
    const m = k.matrix(
      `显存块 ${id}`,
      Array.from({ length: 4 }, (_, j) => kvRow(i * 4 + j)),
      positions[i]!,
      INK.blue,
      0.76,
      Array.from({ length: 4 }, (_, j) => String(i * 4 + j)),
    );
    m.titlePoint.set(0, 2.35, 0.42);
    return m;
  });
  for (const m of [table, r2, row, ...pools]) m.group.rotation.x = readingTilt;
  const backingOffset = V(0, -Math.sin(-readingTilt) * 0.22, -Math.cos(-readingTilt) * 0.22);
  const floors = positions.map((point) => {
    const tray = k.box(
      point.clone().add(backingOffset),
      V(3.35, 3.38, 0.24),
      isBasalt() ? CLAY_SPECS.substrate.basalt : CLAY_SPECS.substrate.porcelain,
    );
    tray.rotation.x = readingTilt;
    return tray;
  });
  const channelNames = ["K₀", "K₁", "V₀", "V₁"];
  const rowHeaders = channelNames.map((name, c) =>
    k.label(name, V((c - 1.5) * 0.76, 0.78, 0.16), "status", row.group),
  );
  const targetHeaders = channelNames.map((name, c) =>
    k.label(name, V((c - 1.5) * 0.76, 1.88, 0.16), "status", pools[1]!.group),
  );
  const positionHeader = k.label("位置", V(-1.75, 1.88, 0.16), "row", pools[1]!.group);
  const slotFormula = k.label("", V(k.compactCache ? 0 : 3.65, k.compactCache ? 6.15 : 4.65, -4.2), "status");
  k.label("同一张 NPU", k.compactCache ? V(0, -3.9, 5.8) : V(0, -4.1, 6.5), "hardware");
  const poolWidth = k.compactCache ? 4.7 : 6.35;
  const poolFront = k.compactCache ? 6.1 : 4.55;
  const poolCorners = [
    V(-poolWidth, -0.85, -3.2),
    V(poolWidth, -0.85, -3.2),
    V(poolWidth, -0.85, poolFront),
    V(-poolWidth, -0.85, poolFront),
  ];
  const poolFloor = k.box(
    V(0, -0.9, (poolFront - 3.2) / 2),
    V(poolWidth * 2, 0.06, poolFront + 3.2),
    isBasalt() ? CLAY_SPECS.pcb.basalt : CLAY_SPECS.pcb.porcelain,
  );
  onThemeSync(() => {
    poolFloor.material.color.set(isBasalt() ? CLAY_SPECS.pcb.basalt : CLAY_SPECS.pcb.porcelain);
  });
  poolFloor.material.opacity = 0.22;
  poolFloor.material.depthWrite = false;
  const boundary = k.wire([...poolCorners, poolCorners[0]!], INK.outline);
  boundary.material.linewidth = 1.4;
  boundary.material.opacity = 0.56;
  k.label("显存中的缓存池 · 放大示意", V(k.compactCache ? 1.65 : 4.15, -0.82, poolFront + 0.45), "name");
  // Expansion posts terminate on the same pool boundary that encloses all three blocks.
  poolCorners.forEach((corner) => {
    k.wire([V(Math.sign(corner.x) * 3, -2.65, Math.sign(corner.z) * 2.2), corner], INK.outline, true);
  });
  k.root.updateMatrixWorld(true);
  const mapPath = (from: ReturnType<typeof V>, to: ReturnType<typeof V>, side: number) =>
    new T.CubicBezierCurve3(
      from,
      from.clone().add(V(side * 0.6, 1.4, 0.4)),
      to.clone().add(V(side * 0.5, 1.8, -0.6)),
      to,
    );
  // Sharing adds one reference to the existing block, never a second copy of its data.
  const referenceRail = k.compactCache ? -4.1 : -6.4;
  const originalPath = new T.CatmullRomCurve3([
    table.cells[0]!.getWorldPosition(V(0, 0)).add(V(0, 0.2, 0)),
    V(referenceRail, 3.8, -4.6),
    V(referenceRail, 1.2, 2.8),
    pools[0]!.rowPoint(3, -1),
  ]);
  const original = k.wire(originalPath.getPoints(40), INK.gold, true);
  const referencePath = k.compactCache
    ? new T.CatmullRomCurve3([
        r2.rowPoint(0, 1),
        V(4.1, 3.8, -3.5),
        V(4.1, 1.2, 2.8),
        pools[0]!.rowPoint(3, 1),
      ])
    : mapPath(r2.rowPoint(0, -1), pools[0]!.rowPoint(0, 1), 1);
  const shared = k.wire(referencePath.getPoints(40), INK.violet, true);
  const addressPath = new T.CubicBezierCurve3(
    row.group.localToWorld(V(-1.65, 0, 0.3)),
    V(k.compactCache ? -4.5 : -7, 3.5, 4),
    V(k.compactCache ? -4.5 : -7, 5, -4.6),
    table.cells[1]!.getWorldPosition(V(0, 0)).add(V(0, 0.2, 0)),
  );
  const toBlock = mapPath(table.cells[1]!.getWorldPosition(V(0, 0)), pools[1]!.rowPoint(0, 1), 0);
  const lookupPath = {
    getPoint: (t: number) =>
      t < 0.5
        ? toBlock.getPoint(t * 2)
        : pools[1]!.rowPoint(0, 1).lerp(pools[1]!.rowPoint(2, 1), (t - 0.5) * 2),
  };
  const lookupLine = k.wire(addressPath.getPoints(40), INK.gold);
  const probe = k.box(V(0, 0), V(0.24, 0.24, 0.24), INK.blue);
  const target = pools[1]!.group.localToWorld(V(0, -0.38, 0));
  const source = row.group.position.clone();
  const delivery = new T.CubicBezierCurve3(
    source,
    source.clone().add(V(0, 0.75, -1.5)),
    target.clone().add(V(0, -0.35, 1.3)),
    target,
  );
  const writeLine = k.wire(delivery.getPoints(56), INK.blue);
  const frameCorners = [
    V(-1.57, 0.37, 0.18),
    V(1.57, 0.37, 0.18),
    V(1.57, -0.37, 0.18),
    V(-1.57, -0.37, 0.18),
    V(-1.57, 0.37, 0.18),
  ];
  const receiver = k.wire(
    frameCorners.map((point) => pools[1]!.group.localToWorld(point.clone().add(V(0, -0.38, 0)))),
    INK.rose,
  );
  pools[1]!.title.classList.add("status");
  const reveal = (path: { getPoint: (t: number) => T.Vector3 }, amount: number) =>
    Array.from({ length: 41 }, (_, i) => path.getPoint((i / 40) * Math.max(0.0001, amount)));
  return (p: number) => {
    const f = inferenceFrame(1, p),
      own = kvOwnership(p);
    const locating = f.phase === 1 && f.travel >= 0.5;
    const handoffDone = f.phase > 2 || (f.phase === 2 && f.landed);
    const writing = f.phase === 2 && !handoffDone;
    const wrote = handoffDone;
    const sharing = f.phase >= 3;
    const lookupRow = Math.max(0, (f.travel - 0.5) * 4);
    table.write([KV_BLOCKS.map((id) => `块 ${id}`)], {
      empty: !own.r1,
      focusCell: sharing ? undefined : 1,
    });
    table.title.textContent = sharing
      ? own.r1
        ? "请求 A 的块表"
        : "请求 A 已结束"
      : "这条请求的块表 · 记地址";
    const expandedRange = !sharing && (f.phase > 0 || f.landed);
    ranges[1]!.style.visibility = expandedRange ? "hidden" : "visible";
    groupPositions.forEach((label) => {
      label.style.visibility = expandedRange ? "visible" : "hidden";
    });
    r2.title.textContent = f.phase === 5 && f.landed ? "请求 B 已结束" : "请求 B 的块表";
    r2.write([[own.r2 ? "块 7" : ""]], { color: INK.violet });
    const arrival = f.phase === 3 ? span(f.local, 0.18, 0.38) : Number(sharing);
    r2.group.visible = arrival > 0;
    r2.cells.forEach((cell) => {
      cell.material.opacity *= arrival;
    });
    [r2.title, sharedRange, ...r2.numbers].forEach((label) => {
      label.style.opacity = String(arrival);
    });
    row.group.visible = f.phase < 2 || writing;
    row.group.position.copy(f.phase === 2 ? delivery.getPoint(f.travel) : source);
    row.write([kvRow(6)], { color: INK.blue, highlightCells: [0, 1, 2, 3] });
    row.title.textContent = writing ? "位置 6 · 新 KV 行" : "新数据 · 位置 6";
    row.titlePoint.set(0, -0.92, 0.22);
    rowHeaders.forEach((h) => {
      h.style.visibility = f.phase < 2 ? "visible" : "hidden";
    });
    row.numbers.forEach((n) => {
      n.style.visibility = row.group.visible ? "visible" : "hidden";
    });
    slotFormula.style.visibility = !sharing ? "visible" : "hidden";
    slotFormula.textContent =
      f.phase === 0
        ? "p = 6 → 6 ÷ 4 = 第 1 组（位置 4–7）"
        : f.phase === 1
          ? `查块表[1] = 块 2 · 偏移 6 mod 4 = 2`
          : `块 2 × 4 + 偏移 2 = slot ${kvSlot(6)}`;
    writeLine.visible = writing;
    receiver.visible = locating || f.phase === 2;
    setWidePolylinePoints(
      receiver,
      frameCorners.map((point) =>
        pools[1]!.group.localToWorld(
          point.clone().add(V(0, f.phase === 1 ? 1.14 - lookupRow * 0.76 : -0.38, 0)),
        ),
      ),
    );
    original.visible = sharing && own.r1;
    original.material.opacity = 0.9;
    original.material.linewidth = f.phase === 4 ? 3.2 : 2.4;
    setWidePolylinePoints(
      original,
      reveal(originalPath, f.phase === 3 ? span(f.local, 0, 0.25) : f.phase === 4 ? 1 - f.travel : 1),
    );
    const mono = getMonographPalette(isBasalt());
    receiver.material.color.set(mono.focus);
    const probeToken = f.phase === 0 ? INK.gold : INK.blue;
    const probeInk = f.phase === 0 ? mono.roles.weight.ink : mono.roles.kv.ink;
    probe.visible = f.phase < 2 && !f.landed;
    probe.material.color.set(probeInk);
    probe.position.copy((f.phase === 0 ? addressPath : lookupPath).getPoint(f.travel));
    lookupLine.visible = f.phase < 2;
    lookupLine.userData.roleToken = probeToken;
    lookupLine.material.color.set(probeInk);
    lookupLine.material.linewidth = 3.2;
    setWidePolylinePoints(lookupLine, reveal(f.phase === 0 ? addressPath : lookupPath, f.travel));
    shared.visible = (f.phase === 3 && f.local > 0.25) || own.r2;
    shared.material.linewidth = f.phase === 3 || f.phase === 5 ? 3.2 : 2.4;
    shared.material.opacity = 0.9;
    setWidePolylinePoints(
      shared,
      reveal(referencePath, f.phase === 3 ? span(f.local, 0.25, 0.9) : f.phase === 5 ? 1 - f.travel : 1),
    );
    targetHeaders.forEach((label) => {
      label.style.visibility = wrote && !sharing ? "visible" : "hidden";
    });
    positionHeader.style.visibility = f.phase > 0 && !sharing ? "visible" : "hidden";
    pools.forEach((m, i) => {
      const values = Array.from({ length: 4 }, (_, j) =>
        i * 4 + j < (wrote ? 7 : 6) ? kvRow(i * 4 + j) : ["", "", "", ""],
      );
      m.write(values, {
        color: INK.blue,
        receivingCells: i === 1 && (locating || writing) ? [8, 9, 10, 11] : [],
        highlightCells: i === 1 && wrote && !sharing ? [8, 9, 10, 11] : undefined,
      });
      m.names.forEach((label, j) => {
        label.style.visibility = i === 1 && f.phase > 0 && !sharing ? "visible" : "hidden";
        const selected = f.phase === 1 ? Math.round(lookupRow) === j : j === 2;
        label.style.fontWeight = selected ? "700" : "500";
        label.style.color = selected ? mono.ink : mono.secondary;
      });
      floors[i]!.material.color.set(
        own.refs[i]
          ? isBasalt()
            ? CLAY_SPECS.substrate.basalt
            : CLAY_SPECS.substrate.porcelain
          : isBasalt()
            ? CLAY_SPECS.chassis.basalt
            : CLAY_SPECS.chassis.porcelain,
      );
      const ownerText =
        own.refs[i] === 2
          ? "A、B 共用"
          : own.refs[i]
            ? `${i === 0 && own.r2 ? "B" : "A"} 在用`
            : "空闲 · 可再分配";
      m.title.textContent = `显存块 ${KV_BLOCKS[i]}${sharing ? `\n${ownerText}` : ""}`;
      m.title.style.whiteSpace = "pre";
    });
  };
}

function pdScene(k: InferenceKit, isBasalt: () => boolean, onThemeSync: (fn: () => void) => void) {
  const data = [
    Array.from({ length: 2 }, (_, j) => kvRow(j)),
    Array.from({ length: 2 }, (_, j) => kvRow(j + 2)),
  ];
  k.label("P · prefill 实例", V(-4, 7.75), "hardware");
  k.label("D · decode 实例", V(4, 7.75), "hardware");
  const srcPlane = k.plane("源显存 · 传输期间保留", V(-4, -1.65, -0.35), V(6.3, 6.5, 0.16));
  const dstPlane = k.plane("目的显存 · 先分配再接收", V(4, -1.65, -0.35), V(6.3, 6.5, 0.16));
  const syncPlanes = () => {
    const color = isBasalt() ? CLAY_SPECS.chassis.basalt : CLAY_SPECS.chassis.porcelain;
    const opacity = isBasalt() ? 0.56 : 0.44;
    for (const plane of [srcPlane, dstPlane]) {
      plane.material.color.set(color);
      plane.material.opacity = opacity;
    }
  };
  syncPlanes();
  onThemeSync(syncPlanes);
  const sources = [7, 12].map((b, i) =>
    k.matrix(`P #${b}`, data[i]!, V(-4, i ? -3.35 : -0.8), INK.blue, 0.75, [`p${i * 2}`, `p${i * 2 + 1}`]),
  );
  const dests = [3, 5].map((b, i) =>
    k.matrix(`D #${b}`, blank(2, 4), V(4, i ? -3.35 : -0.8), INK.blue, 0.75),
  );
  dests.forEach((m, i) => {
    for (let r = 0; r < 2; r++) {
      const label = k.label(`p${i * 2 + r}`, V(m.width / 2 + 0.18, (0.5 - r) * 0.75, 0.3), "row", m.group);
      label.style.transform = "translate(0, -50%)";
    }
  });
  const packets = data.map((d) => k.transfer(d, INK.blue, 0.75));
  const ack = k.transfer([["完成"]], INK.green, 0.85);
  const sourceStatus = k.label("源块：保持占用", V(-4, -5.55), "status");
  const destStatus = k.label("目的块：尚未分配", V(4, -5.55), "status");
  const meaning = k.label("两边块号独立，内容按位置一一对应", V(0, -6.5), "equation");
  k.ownership(0, V(-4, 1.95), "P 的源缓存");
  k.ownership(1, V(4, 1.95), "D 的目的缓存");
  k.memory(0, sources);
  k.memory(1, dests);
  const deviceLink = k.hardwareTransfer();
  return (p: number) => {
    const f = inferenceFrame(2, p),
      state = pdStageStatus(p);
    deviceLink(
      f.phase === 4 ? 1 : 0,
      f.phase === 4 ? 0 : 1,
      f.travel,
      f.phase >= 2 && f.phase <= 4,
      f.phase === 4 ? INK.green : INK.blue,
    );
    k.compute(0, false);
    k.compute(1, state.recomputing || state.resumed, INK.green);
    sources.forEach((m, i) => {
      m.write(data[i]!, { color: state.released ? INK.muted : INK.blue });
    });
    dests.forEach((m, i) => {
      m.group.visible = state.allocated || f.phase === 1;
      m.write(state.received[i] ? data[i]! : blank(2, 4), {
        color: INK.blue,
        receivingCells: f.phase === 2 + i && !state.received[i] ? [0, 1, 2, 3, 4, 5, 6, 7] : [],
      });
    });
    packets.forEach((move, i) => {
      move(sources[i]!.group.position.clone(), dests[i]!.group.position.clone(), f.travel, f.phase === 2 + i);
    });
    ack(V(4, -4.65), V(-4, -4.65), f.travel, f.phase === 4);
    sourceStatus.textContent = state.released ? "源块：已归还" : "源块：保持占用";
    destStatus.textContent = state.resumed
      ? "p3 重算完成 · 继续 decode"
      : state.recomputing
        ? "正在重算末位 p3…"
        : state.queued
          ? "两块就绪 · 重新入队待调度"
          : state.received.every(Boolean)
            ? "两块已到达 · 发送确认"
            : state.allocated
              ? "块 3、5 已分配 · 等待历史"
              : f.phase === 1
                ? "正在申请块 3、5…"
                : "目的块：尚未分配";
    meaning.textContent =
      f.phase === 4
        ? "D → P 完成信号；到达后才释放源块"
        : f.phase === 5
          ? "D 使用本地副本，P 可以继续服务其他请求"
          : "P #7 → D #3；P #12 → D #5";
  };
}

export async function mountInferenceScene(host: HTMLDivElement, kind: number, signal: AbortSignal) {
  const kit = await inferenceSceneKit(host, kind, signal);
  if (!kit) return null;
  let lastProgress = 0;
  const isBasalt = () => kit.getPalette().isBasalt;
  const themeSyncs: (() => void)[] = [];
  const onThemeSync = (fn: () => void) => {
    themeSyncs.push(fn);
  };
  const update =
    kind === 1
      ? cacheScene(kit, isBasalt, onThemeSync)
      : kind === 0
        ? attentionScene(kit)
        : pdScene(kit, isBasalt, onThemeSync);
  const animate = (p: number) => {
    lastProgress = p;
    update(p);
    const frame = inferenceFrame(kind, p);
    host.dataset.phase = String(frame.phase);
    host.dataset.progress = p.toFixed(4);
    host.dataset.result =
      kind === 1 && (frame.phase > 2 || (frame.phase === 2 && frame.landed))
        ? `slot=${kvSlot(6)};refs=${kvOwnership(p).refs.join(",")}`
        : p === 1
          ? [ATTENTION_OUTPUT.join(","), `slot=${kvSlot(6)};refs=0,0,0`, "P=released;D=ready"][kind]!
          : "pending";
    kit.render();
  };
  kit.onTheme(() => {
    for (const fn of themeSyncs) fn();
    update(lastProgress);
  });
  animate(0);
  return {
    update() {},
    animate,
    reset: kit.reset,
    dispose: kit.dispose,
  };
}
