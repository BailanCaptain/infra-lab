import * as T from "three";
import { INK, type InferenceKit, inferenceSceneKit, V } from "./inference-scene-kit";
import { span } from "./scene-easing";
import { CLAY_SPECS, getMonographPalette } from "./scene-engine/monographTokens";
import { inferenceFrame, KV_BLOCKS, kvOwnership, kvRow, kvSlot } from "./scene-inference";
import { setWidePolylinePoints } from "./scene-polyline";

function cacheScene(k: InferenceKit, isBasalt: () => boolean, onThemeSync: (fn: () => void) => void) {
  // Decouple hardware bird's-eye depth from numerical matrix reading planes (~10 deg off face-on, orbit <= 17 deg).
  const readingTilt = -0.345;
  const positions = [V(0, 0.75, 2.35), V(-4.35, 1.35, -1.1), V(4.35, 1.35, -1.1)];
  const table = k.matrix(
    "这条请求的块表 · 记地址",
    [KV_BLOCKS.map((id) => `块 ${id}`)],
    V(-3.2, 4.75, -4.2),
    INK.gold,
    0.88,
    [],
    [1.8, 1.8, 1.8],
  );
  const r2 = k.matrix("请求 B 的块表", [["块 7"]], V(3.5, 4.75, -4.2), INK.violet, 0.88, [], [1.8]);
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
  const row = k.matrix("新数据 · 位置 6", [kvRow(6)], V(-4.35, -1.05, 5.05), INK.blue, 0.76);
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
  const slotFormula = k.label("", V(3.65, 4.65, -4.2), "status");
  k.label("同一张 NPU", V(0, -4.1, 6.5), "hardware");
  const poolWidth = 6.35;
  const poolFront = 4.55;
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
  k.label("显存中的缓存池 · 放大示意", V(4.15, -0.82, poolFront + 0.45), "name");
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
  const referenceRail = -6.4;
  const originalPath = new T.CatmullRomCurve3([
    table.cells[0]!.getWorldPosition(V(0, 0)).add(V(0, 0.2, 0)),
    V(referenceRail, 3.8, -4.6),
    V(referenceRail, 1.2, 2.8),
    pools[0]!.rowPoint(3, -1),
  ]);
  const original = k.wire(originalPath.getPoints(40), INK.gold, true);
  const referencePath = mapPath(r2.rowPoint(0, -1), pools[0]!.rowPoint(0, 1), 1);
  const shared = k.wire(referencePath.getPoints(40), INK.violet, true);
  const addressPath = new T.CubicBezierCurve3(
    row.group.localToWorld(V(-1.65, 0, 0.3)),
    V(-7, 3.5, 4),
    V(-7, 5, -4.6),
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

export async function mountInferenceScene(host: HTMLDivElement, kind: number, signal: AbortSignal) {
  const kit = await inferenceSceneKit(host, kind, signal);
  if (!kit) return null;
  let lastProgress = 0;
  const isBasalt = () => kit.getPalette().isBasalt;
  const themeSyncs: (() => void)[] = [];
  const onThemeSync = (fn: () => void) => {
    themeSyncs.push(fn);
  };
  // Sections 0 (Attention) and 2 (P/D) are migrated 2D DOM/SVG scenes; WebGL mounts only PagedAttention cache (kind === 1).
  const update = cacheScene(kit, isBasalt, onThemeSync);
  const animate = (p: number) => {
    lastProgress = p;
    update(p);
    const frame = inferenceFrame(1, p);
    host.dataset.phase = String(frame.phase);
    host.dataset.progress = p.toFixed(4);
    host.dataset.result =
      frame.phase > 2 || (frame.phase === 2 && frame.landed)
        ? `slot=${kvSlot(6)};refs=${kvOwnership(p).refs.join(",")}`
        : p === 1
          ? `slot=${kvSlot(6)};refs=0,0,0`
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
    setGpuTier: kit.setGpuTier,
    dispose: kit.dispose,
  };
}
