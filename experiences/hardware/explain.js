import { drawDiagram } from "./diagram-kit.js";

// The inspector is a list of clickable locations. Its labels come from the
// same card, drawer and deployment as the scene and its on-canvas pins.
export function hardwareDiagram(host, { level, model, spec, selected, plan }, onPick) {
  const nodes = [];
  const add = (id, label, sub, role = "paper") => nodes.push({ id, label, sub, role });
  const a3 = model === "atlas-800i-a3";
  const gb = model === "gb200-nvl72";
  const accel = ["gpu", "npu"].includes(selected?.kind);
  const rack = gb ? "48U 参考机柜" : "42U 展示机柜";
  const unit = gb ? "计算托盘" : "整机";
  let current, title, note;
  if (level < 2) {
    title = "从机柜到晶粒 · 点击进入";
    const summary = plan ? `本方案 ${plan.nodeCount} 个节点` : `展示 ${spec.slots} 台${unit}`;
    add("level:0", rack, summary, "copper");
    add("level:1", spec.short, `${spec.u}U · ${spec.accelSummary}`);
    add("level:2", unit + "内部", a3 ? "上、下 NPU 抽屉与中间 CPU 抽屉" : "计算、网络、散热与供电", "sage");
    add("level:3", spec.moduleNav, a3 ? "提起顶盖，观察模组内的计算区" : "拆解散热器和封装盖", "gold");
    add("level:4", "计算晶粒与内存", spec.dieShort, "violet");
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
  } else if (level === 3 && accel) {
    title = "部件拆解 · 点击观察";
    if (a3) add("kind:cooling", "抽屉共用冷板", "返回当前抽屉的 LAAC 散热组件");
    else add("cooler", gb ? "GPU 冷板" : "导流罩与散热器", "提起散热组件");
    add("ihs", "封装盖", "抬起顶盖，查看下方的计算与内存区域", "copper");
    add("level:4", spec.chip + " 晶粒与内存", spec.dieShort, "gold");
    add("board", a3 ? "同一抽屉的四个模组" : "载板或转接框", "观察安装位置", "sage");
    note = a3 ? "上下两个模组相对安装，中间由一块冷板带走热量。" : "可连续调节拆解深度，观察部件的相对位置。";
  } else {
    title = "内部部件 · 点击单独观察";
    if (a3) {
      add("drawer:A2", "A2 · 上层 NPU 抽屉", "ACU1、2、5、6 · 后置风扇 ×5", "gold");
      add("drawer:K", "K · CPU 抽屉", `两块基础板 · ${spec.dimmSlots} 槽 · 图示 ${spec.dimm} 根内存`);
      add("drawer:A1", "A1 · 下层 NPU 抽屉", "ACU3、4、7、8 · 后置风扇 ×5", "gold");
      add("kind:network", spec.netShort, spec.netSub, "sage");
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
