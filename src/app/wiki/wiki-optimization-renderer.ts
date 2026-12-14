import * as T from "three";
import { INK, type InferenceKit, inferenceSceneKit, V, type Values } from "./inference-scene-kit";
import { span } from "./scene-easing";
import { OFFLOAD_C_DATA, OFFLOAD_DATA, offloadFrame, offloadState } from "./scene-optimization";
import { setWidePolylinePoints } from "./scene-polyline";

const blank = (rows: number, cols: number): Values =>
  Array.from({ length: rows }, () => Array<string>(cols).fill(""));
const curve = (a: T.Vector3, b: T.Vector3) =>
  new T.CubicBezierCurve3(a, V(a.x, (a.y + b.y) / 2, 0.7), V(b.x, (a.y + b.y) / 2, 0.7), b);

function courier(k: InferenceKit, values: Values, color: string, pitch = 0.7, widths?: number[]) {
  const packet = k.matrix("", values, V(0, 0), color, pitch, [], widths);
  const line = k.wire([V(0, 0), V(0, 0)], color);
  return (a: T.Vector3, b: T.Vector3, t: number, active: boolean, next: Values = values) => {
    packet.group.visible = active && t > 0 && t < 1;
    line.visible = active;
    if (!active) return;
    const path = curve(a, b);
    setWidePolylinePoints(line, path.getPoints(40));
    line.material.opacity = t === 1 ? 0.4 : 0.85;
    packet.group.position.copy(path.getPoint(t));
    packet.write(next);
    const clearance = Math.abs(b.x - a.x) > Math.abs(b.y - a.y) ? packet.width : packet.height;
    for (const number of packet.numbers)
      number.style.visibility = packet.group.position.distanceTo(a) > clearance + 0.15 ? "visible" : "hidden";
  };
}
function offloadScene(k: InferenceKit, isBasalt: () => boolean, onThemeSync: (fn: () => void) => void) {
  k.label("NPU 板", V(-3.5, 7), "region");
  k.label("主机板 · CPU 与内存条", V(3.7, 7), "region");
  const devPlane = k.plane("设备显存", V(-3.6, -0.6, -0.3), V(5.9, 7.9, 0.08));
  const cpuPlane = k.plane("CPU 主机内存", V(3.6, -0.6, -0.3), V(5.9, 7.9, 0.08));
  const syncPlanes = () => {
    const color = isBasalt() ? "#232d2a" : "#ebe8df";
    const opacity = isBasalt() ? 0.62 : 0.48;
    for (const plane of [devPlane, cpuPlane]) {
      plane.material.color.set(color);
      plane.material.opacity = opacity;
    }
  };
  syncPlanes();
  onThemeSync(syncPlanes);
  k.ownership(0, V(-3.6, 2.7), "");
  k.ownership(-1, V(3.6, 2.7), "");
  const gpu = [0, 1].map((i) =>
    k.matrix(
      `A · 显存页 ${[2, 7][i]}`,
      OFFLOAD_DATA.slice(i * 2, i * 2 + 2),
      V(-3.6, 1 - i * 2.8),
      INK.blue,
      0.68,
      [`位置 ${i * 2}`, `位置 ${i * 2 + 1}`],
    ),
  );
  const cpu = [0, 1].map((i) => k.matrix(`主机槽 ${i}`, blank(2, 4), V(3.6, 1 - i * 2.8), INK.gold, 0.68));
  cpu.forEach((page, i) => {
    for (let r = 0; r < 2; r++) {
      const label = k.label(
        `位置 ${i * 2 + r}`,
        V(page.width / 2 + 0.18, (0.5 - r) * 0.68, 0.2),
        "row",
        page.group,
      );
      label.style.transform = "translate(0, -50%)";
    }
  });
  for (const page of [...gpu, ...cpu]) {
    page.titlePoint.y = 1.6;
    ["K₀", "K₁", "V₀", "V₁"].forEach((name, c) => {
      k.label(name, V((c - 1.5) * 0.68, 0.96, 0.2), "status", page.group);
    });
  }
  const next = k.matrix("B 的新 K/V", [[4, 5, 6, 7]], V(-3.6, -4.3), INK.green, 0.68, ["位置 4"]);
  k.memory(0, [...gpu, next]);
  k.memory(-1, cpu);
  const deviceLink = k.hardwareTransfer();
  const status = k.label("等待保存完成", V(3.6, -4.1), "status");
  const gpuBanner = k.label("", V(-3.6, -3.55), "subhead");
  const links = [
    courier(k, OFFLOAD_DATA.slice(0, 2), INK.blue, 0.68),
    courier(k, OFFLOAD_DATA.slice(2, 4), INK.blue, 0.68),
  ];
  const makeOverwriteCarrier = () => {
    const group = new T.Group();
    k.root.add(group);
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 4; c++) {
        k.box(V((c - 1.5) * 0.68, (0.5 - r) * 0.68, 0), V(0.58, 0.54, 0.2), INK.gold, group);
      }
    }
    const line = k.wire([V(0, 0), V(0, 0)], INK.gold);
    return (a: T.Vector3, b: T.Vector3, t: number, active: boolean) => {
      group.visible = active && t > 0 && t < 1;
      line.visible = active;
      if (!active) return;
      const path = curve(a, b);
      setWidePolylinePoints(line, path.getPoints(32));
      line.material.opacity = t >= 1 ? 0.35 : 0.88;
      group.position.copy(path.getPoint(t));
    };
  };
  const overwriteLinks = [makeOverwriteCarrier(), makeOverwriteCarrier()];
  return (p: number) => {
    const f = offloadState(p);
    const saving = f.phase === 1 || f.phase === 2,
      loading = f.phase === 5 || f.phase === 6;
    deviceLink(saving ? 0 : -1, saving ? -1 : 0, f.travel, saving || loading, loading ? INK.green : INK.blue);
    k.compute(0, (f.phase === 7 && !f.resumed) || f.overwriting, f.overwriting ? INK.gold : INK.green);
    const cTravel = f.phase === 3 ? span(f.local, 0.32, 0.7) : 0;
    const showC = f.reclaimed && !f.allocated;
    gpuBanner.textContent =
      f.phase === 7
        ? ""
        : f.allocated
          ? "原页 2、7 已被 C 覆盖 → B 另分新页 9、10"
          : showC
            ? "请求 C 已复用覆盖页 2、7（本地前缀已淘汰）"
            : f.overwriting
              ? "A 已归还页 2、7 → 请求 C 正在占用覆写…"
              : "";
    for (let i = 0; i < 2; i++) {
      const rows = OFFLOAD_DATA.slice(i * 2, i * 2 + 2);
      const cRows = OFFLOAD_C_DATA.slice(i * 2, i * 2 + 2);
      const save = f.phase === i + 1,
        load = f.phase === i + 5;
      const cellValues = f.allocated ? (f.loaded[i] ? rows : blank(2, 4)) : showC ? cRows : rows;
      const cellColor = f.loaded[i] ? INK.green : showC ? INK.gold : INK.blue;
      gpu[i]!.write(cellValues, {
        color: cellColor,
        receivingCells: (load && !f.loaded[i]) || f.overwriting ? [0, 1, 2, 3, 4, 5, 6, 7] : [],
      });
      gpu[i]!.names.forEach((lbl, r) => {
        lbl.textContent = showC || f.overwriting ? `C 位置 ${i * 2 + r}` : `位置 ${i * 2 + r}`;
      });
      gpu[i]!.title.textContent = f.allocated
        ? `B · 显存新页 ${[9, 10][i]}`
        : showC
          ? `C 占用 · 页 ${[2, 7][i]}（已覆盖）`
          : f.overwriting
            ? `页 ${[2, 7][i]} · C 占用覆写`
            : f.phase === 3
              ? `A · 显存页 ${[2, 7][i]}（归还中）`
              : `A · 显存页 ${[2, 7][i]}`;
      cpu[i]!.write(f.saved[i] ? rows : blank(2, 4), {
        color: INK.violet,
        receivingCells: save && !f.saved[i] ? [0, 1, 2, 3, 4, 5, 6, 7] : [],
      });
      links[i]!(
        save ? gpu[i]!.group.position : cpu[i]!.group.position,
        save ? cpu[i]!.group.position : gpu[i]!.group.position,
        f.travel,
        save || load,
        rows,
      );
      overwriteLinks[i]!(
        V(-5.85, gpu[i]!.group.position.y + 0.85, 0.35),
        gpu[i]!.group.position,
        cTravel,
        f.overwriting,
      );
    }
    next.group.visible = f.phase === 7;
    next.write([f.resumed ? [4, 5, 6, 7] : ["", "", "", ""]], {
      color: INK.green,
      receivingCells: f.phase === 7 && !f.resumed ? [0, 1, 2, 3] : [],
    });
    status.textContent = f.hostReady
      ? "完整段可复用 · 主机副本仍保留"
      : `${f.saved.filter(Boolean).length} / 2 页到达 · 等待保存完成`;
  };
}

export async function mountOffloadScene(host: HTMLDivElement, signal: AbortSignal) {
  const kit = await inferenceSceneKit(host, 0, signal, 8);
  if (!kit) return null;
  let lastP = 0;
  const themeSyncs: (() => void)[] = [];
  const animate = offloadScene(
    kit,
    () => kit.getPalette().isBasalt,
    (fn) => themeSyncs.push(fn),
  );
  kit.onTheme(() => {
    for (const fn of themeSyncs) fn();
    animate(lastP);
  });
  const update = (p: number) => {
    lastP = p;
    animate(p);
    const f = offloadFrame(p);
    host.dataset.phase = String(f.phase);
    host.dataset.progress = p.toFixed(4);
    host.dataset.landed = String(f.landed);
    host.dataset.result = p === 1 ? "host=ready;gpu=9,10;next=4" : "pending";
    kit.render();
  };
  update(0);
  return { update() {}, animate: update, reset: kit.reset, dispose: kit.dispose };
}
