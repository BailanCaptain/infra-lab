import { describe, expect, it } from "vitest";
// @ts-expect-error The standalone hardware experience is plain JavaScript.
import { deploymentBlade, nodeForBlade, rankForModule } from "../../../experiences/hardware/deploy-blade.js";

const plan = { nodeCount: 2, ranksPerNode: 8, totalRanks: 16 };

describe("950 部署刀片定位", () => {
  it("Rank 与柜位、模组双向对应，第二个节点从 NPU1 重新开始", () => {
    for (let rank = 0; rank < 16; rank++) {
      const node = Math.floor(rank / 8);
      const at = deploymentBlade(plan, node, rank);
      expect(at.device.slots[1].at).toBe(18 + node);
      expect(at.module).toBe((rank % 8) + 1);
      expect(nodeForBlade(plan, 0, at.selected.index, at.index, at.blade)).toBe(node);
      expect(rankForModule(plan, node, at.module)).toBe(rank);
    }
  });

  it("CPU、共享 IO、整柜和未部署刀片都没有 Rank 归属", () => {
    for (const blade of ["cpu", "io"]) expect(nodeForBlade(plan, 1, 0, 0, blade)).toBeNull();
    for (const index of [-1, 2, 7]) expect(nodeForBlade(plan, 1, 0, index, "npu")).toBeNull();
    expect(nodeForBlade(plan, 1, 1, 0, "npu")).toBeNull();
  });

  it("局部可见设备顺序与叠层一致，未启用的模组不借用相邻节点的 Rank", () => {
    const sparse = { ...plan, ranksPerNode: 2, totalRanks: 4, visibleDevices: [7, 3] };
    expect(deploymentBlade(sparse, 1, 2).module).toBe(8);
    expect(rankForModule(sparse, 1, 4)).toBe(3);
    expect(rankForModule(sparse, 0, 3)).toBeNull();
    const partial = { ...plan, totalRanks: 9 };
    expect(rankForModule(partial, 1, 2)).toBeNull();
  });

  it("超过一列时，反查同一组的柜位仍保留逻辑节点编号", () => {
    const large = { ...plan, nodeCount: 144, totalRanks: 1152 };
    const at = deploymentBlade(large, 138, 1111);
    expect(at).toMatchObject({ selected: { index: 1 }, index: 2, module: 8 });
    expect(nodeForBlade(large, 138, 1, 3, "npu")).toBe(139);
  });
});
