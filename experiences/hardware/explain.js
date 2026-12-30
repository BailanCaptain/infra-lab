import { drawDiagram } from "./diagram-kit.js";

// The inspector is a list of clickable locations. Its labels come from the
// same card, drawer and deployment as the scene and its on-canvas pins.
export function hardwareDiagram(host, { level, model, spec, selected, plan, plate, pod, offerPod }, onPick) {
  const nodes = [];
  const add = (id, label, sub, role = "paper", code) => nodes.push({ id, label, sub, role, code });
  const a3 = model === "atlas-800i-a3";
  const gb = model === "gb200-nvl72";
  const accel = ["gpu", "npu"].includes(selected?.kind);
  const blade = model === "ascend-950dt" || model === "ascend-950pr";
  const rack = blade ? "44OU 液冷计算柜" : gb ? "48U 参考机柜" : "42U 展示机柜";
  const unit = blade ? "NPU 计算刀片" : gb ? "计算托盘" : "整机";
  let current, title, note;
  if (pod) {
    title = "384 超节点 · 从整列到晶粒";
    add("row", "384 超节点整列", "16 座计算柜 + 4 座总线设备柜", "paper", "00");
    add("scope", pod.selected?"返回整排":"查看所在计算柜", "42U 教学机柜 · 每柜展示 3 台 10U 服务器", "copper", "01");
    add("fabric", "总线设备柜", "4 座示例柜 · 每柜 14 台 LingQu 630 V1", "sage", "01");
    add("level:1", "抽出一台 800I A3", "8 个 NPU 模组 · 16 个逻辑设备", "gold", "02");
    add("level:2", "展开三抽屉内部", "上下 A2 / A1 NPU 抽屉与中层 K 抽屉", "sage", "03");
    add("level:3", "NPU 模组与共用冷板", "拆解上下对置模组与 LAAC 液冷板", "gold", "04");
    add("level:4", "双设备封装晶粒 (Die)", "计算区、128 GB 显存与片上数据流", "violet", "05");
    current = pod.selected ? "scope" : "row";
    note = pod.selected ? "单击柜中任一服务器即可直接抽出拆解。" : "选择服务器与平面追踪 8 路光纤。点击中间任一柜可抽出总线设备。";
  } else if (level < 2) {
    title = "从机柜到晶粒 · 点击直达";
    const summary = plan ? `本方案 ${plan.nodeCount} 个节点` : `展示 ${spec.slots} 台${unit}`;
    if (offerPod) add("scope", "384 超节点整列 (同款 42U×20)", "16 座同款 42U 计算柜 + 4 座总线柜", "sage", "00");
    add("level:0", rack, summary, "copper", "01");
    add("level:1", spec.short, blade ? `1OU · 8 颗 ${spec.sku}` : `${spec.u}U · ${spec.accelSummary}`, "paper", "02");
    add("level:2", unit + "内部", blade ? "四组双模组与共用冷板" : a3 ? "上、下 NPU 抽屉与中间 CPU 抽屉" : "计算、网络、散热与供电", "sage", "03");
    add("level:3", spec.moduleNav, a3 ? "提起顶盖，观察模组内的计算区" : "拆解散热器和封装盖", "gold", "04");
    add("level:4", "计算晶粒与内存", spec.dieShort, "violet", "05");
    current = `level:${level}`;
    note = gb
      ? "18 个计算托盘通过 9 个交换托盘组成 72 个 GPU 的 NVLink 域。"
      : "机柜中的台数用于比较尺度。选择一级可直接跳转到对应视图。";
  } else if (level === 4) {
    title = "封装与板卡 · 点击定位标注";
    spec.dieCallouts.forEach(({ title, sub }, i) =>
      add(`die:${i}`, title, sub, ["gold", "violet", "sage", "copper"][i]),
    );
    add("level:3", "返回" + spec.moduleNav, "观察部件拆解");
    note = "晶粒、内存区域与连接点示意功能分工。数据流省略部分片内缓冲与搬运步骤。";
  } else if (a3 && level === 3 && ["io", "riser"].includes(selected?.kind)) {
    title = "前置 IO 框 · 3 个转接模组";
    add("kind:io", "整个 IO 框", "前面板管理口、硬盘与 PCIe 槽位");
    add("kind:drives", "10 个盘位", "下方 2 个 SATA，上方 8 个 NVMe");
    add("riser:1", "下层 · Riser 1", "槽 1、2 · 全高半长", "gold");
    add("riser:2", "中层 · Riser 2", "槽 3、4 · 半高半长", "gold");
    add("riser:3", "上层 · Riser 3", "槽 5 · 全高全长双槽卡", "gold");
    if (selected.kind === "riser") current = "riser:" + Math.ceil(selected.activeSlots[0] / 2);
    else current = "kind:io";
    note = "白皮书图 6-44 画出六个位置。按 6.7.2 节的配置表，Riser 3 仅支持槽 5，全机最多五张 PCIe 卡。";
  } else if (level === 3 && plate) {
    title = plate.drawer + " 抽屉 · 共用冷板";
    if (plate.onlyPlate) {
      plate.pairs.forEach((pair, i) => add(`pair:${i}`, pair.title, "查看这对模组与冷板", "gold"));
    } else {
      plate.selected.members.forEach(({source,sign}, i) => {
        const {acu,slot} = source.userData;
        add(`member:${i}`, `ACU${acu} · ${sign>0?"上层":"下层"}`, `Slot ${slot} · 单独开盖`, "gold");
      });
      add("pair:-1", "仅看散热组件", "冷板、泵、散热排与储液罐", "copper");
    }
    add("drawer:" + plate.drawer, "查看整个抽屉", "恢复风扇、托架与抽屉外壳", "sage");
    note = "拆解距离用于看清接触面。实际维护顺序请以对应用户指南为准。";
  } else if (level === 3 && accel) {
    title = "部件拆解 · 点击观察";
    if (a3) add("kind:cooling", "抽屉共用冷板", "拆开当前模组与同一冷板另一侧的模组");
    else add("cooler", gb ? "GPU 冷板" : "导流罩与散热器", "提起散热组件");
    add("ihs", "封装盖", "抬起顶盖，查看下方的计算与内存区域", "copper");
    add("level:4", spec.chip + " 晶粒与内存", spec.dieShort, "gold");
    add("board", a3 ? "同一抽屉的四个模组" : "载板或转接框", "观察安装位置", "sage");
    note = a3 ? "上下两个模组相对安装，中间由一块冷板带走热量。" : "可连续调节拆解深度，观察部件的相对位置。";
  } else {
    title = "内部部件 · 点击单独观察";
    if (a3) {
      if (level === 3 && selected?.drawer && selected.drawer !== "K") {
        add("kind:cooling", "拆解共用冷板", "查看同一块冷板两侧的 ACU", "copper");
      }
      add("drawer:A2", "A2 · 上层 NPU 抽屉", "ACU1、2、5、6 · 后置风扇 ×5", "gold");
      add("drawer:K", "K · CPU 抽屉", `两块基础板 · ${spec.dimmSlots} 槽 · 图示 ${spec.dimm} 根内存`);
      add("drawer:A1", "A1 · 下层 NPU 抽屉", "ACU3、4、7、8 · 后置风扇 ×5", "gold");
      add("kind:network", spec.netShort, spec.netSub, "sage");
      add("kind:io", "前置 IO 框", "三个转接模组 · 最多五张 PCIe 卡");
      add("kind:psu", `电源 ×${spec.psu}`, spec.psuSub, "copper");
      note = "A1 和 A2 是机内抽屉编号。选择下方的 ACU 可单独观察 NPU 模组。";
    } else {
      add(
        gb ? "kind:cpu" : "kind:host",
        gb ? "Grace CPU ×2" : `CPU ×${spec.cpu} 与主存`,
        gb ? "板载 LPDDR5X" : `${spec.dimmSlots} 个主机内存槽`,
      );
      add("kind:network", spec.netShort, spec.netSub, "sage");
      add(`kind:${spec.chip.toLowerCase()}`, spec.accelNodeLabel, spec.interconnectShort, "gold");
      add(gb ? "kind:bus" : "kind:psu", gb ? "直流母排取电" : `电源 ×${spec.psu}`, spec.psuSub, "copper");
      if (gb) add("kind:cooling", spec.coolingLabel, "CPU/GPU 冷板直冷，网卡与存储辅助风冷");
      else add("kind:fans", `风扇 ×${spec.fan}`, "机箱风道与散热");
      note = "同类部件可在部件列表中逐一选择。";
    }
    if (level === 3 && selected)
      current = selected.drawer ? "drawer:" + selected.drawer : "kind:" + selected.kind;
  }
  drawDiagram(host, { title, note, nodes, selected: current ? { id: current } : null, onPick });
}
