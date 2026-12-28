import { describe, expect, it } from "vitest";
import {
  createRpgSession,
  evaluateRpgSession,
  formatMathMinus,
  type RpgMechanicSpec,
  stepRpgStation,
} from "./rpgStation";

describe("rpgStation deterministic micro-mechanic engine", () => {
  it("normalizes ASCII minus before numbers and infinity to U+2212 (−)", () => {
    expect(formatMathMinus("score = -12.5 · mask -∞ · P#3")).toBe("score = −12.5 · mask −∞ · P#3");
  });

  it("evaluates tile-slot trap vs correct mortise deterministically", () => {
    const spec: RpgMechanicSpec = {
      kind: "tile-slot",
      trayLabel: "UTF-8 活字盘",
      options: [
        {
          id: "wrong",
          label: "直接拿编号乘权重",
          monoTag: "#9942 × W",
          correct: false,
          readoutMono: "ERR: 编号大小无语义线性比例",
          feedback: "词元编号只是查表行号，直接相乘会把编号倍数当成语义强弱！",
        },
        {
          id: "right",
          label: "按行索引查 Embedding",
          monoTag: "E[#9942] → [1×4096]",
          correct: true,
          readoutMono: "row = #9942 · Δ = -0.18 → 向量就绪",
          feedback: "正确！按行取出学到的稠密向量，才能送入后续线性层。",
        },
      ],
    };

    const s0 = createRpgSession("npc-test", spec);
    const e0 = evaluateRpgSession(spec, s0);
    expect(e0.solved).toBe(false);
    expect(e0.npcPose).toBe("idle");

    const trap = stepRpgStation(spec, s0, { type: "select", index: 0 });
    expect(trap.solved).toBe(false);
    expect(trap.npcPose).toBe("alarm");
    expect(trap.tone).toBe("danger");

    const solved = stepRpgStation(spec, trap.state, { type: "select", index: 1 });
    expect(solved.solved).toBe(true);
    expect(solved.npcPose).toBe("celebrate");
    expect(solved.readoutMono).toContain("−0.18");

    const reset = stepRpgStation(spec, solved.state, { type: "reset" });
    expect(reset.solved).toBe(false);
    expect(reset.state.interactionCount).toBe(0);
  });

  it("cycles valve-tune stops via step/confirm and emits valveIndex propPatch", () => {
    const spec: RpgMechanicSpec = {
      kind: "valve-tune",
      knobLabel: "分块预填充预算阀",
      initialStop: 2,
      stops: [
        {
          id: "256",
          label: "256 词薄片",
          valueMono: "256 tok/step",
          readoutMono: "ITL = 19 ms ≤ 50 ms · 丝滑混排",
          insight: "薄片混排保住老用户吐字不卡顿。",
          tone: "success",
          sweetSpot: true,
        },
        {
          id: "1024",
          label: "1024 词中片",
          valueMono: "1024 tok/step",
          readoutMono: "ITL = 38 ms · 均衡档",
          insight: "吞吐与尾延迟折中。",
          tone: "action",
        },
        {
          id: "8192",
          label: "8192 词整筏",
          valueMono: "8192 tok/step",
          readoutMono: "ITL = 80 ms (+61 ms 阻塞!)",
          insight: "巨筏独占水轮导致同批解码抖动。",
          tone: "danger",
        },
      ],
    };

    const s0 = createRpgSession("npc-wheel", spec);
    expect(s0.selectedIndex).toBe(2);
    const stepLeft = stepRpgStation(spec, s0, { type: "step", delta: 1 });
    expect(stepLeft.state.selectedIndex).toBe(0);
    expect(stepLeft.solved).toBe(true);
    expect(stepLeft.propPatch.valveIndex).toBe(0);
  });

  it("tracks pin-routing crystals, beat-forensic root cause, and cozy-companion purr count", () => {
    const pinSpec: RpgMechanicSpec = {
      kind: "pin-routing",
      boardLabel: "块表寻址架",
      pins: [
        {
          id: "p1",
          label: "P#4",
          routeMono: "L#0 → P#4",
          readoutMono: "0..127",
          feedback: "第一块前缀。",
          crystalsLit: [4],
        },
        {
          id: "p3",
          label: "P#3 (尾块)",
          routeMono: "⌊300/128⌋ = L#2 → P#3 + 44",
          readoutMono: "96 → 97 tok · 0 新块申请",
          feedback: "命中独占尾块余槽！",
          target: true,
          crystalsLit: [4, 1, 3],
        },
      ],
    };
    const pRes = stepRpgStation(pinSpec, createRpgSession("loom", pinSpec), { type: "select", index: 1 });
    expect(pRes.solved).toBe(true);
    expect(pRes.propPatch.crystalsLit).toEqual([4, 1, 3]);

    const forensicSpec: RpgMechanicSpec = {
      kind: "beat-forensic",
      promptMono: "R0–2 EI0002 vs R3 Alloc Failed",
      suspects: [
        {
          id: "r0",
          label: "Rank 0 超时",
          logMono: "12:00:14.8 EI0002",
          readoutMono: "晚于首错 +10.6s · 连锁等待",
          verdict: "这是等待同伴集合通信的次生超时。",
          isRootCause: false,
          highlightRank: 0,
        },
        {
          id: "r3",
          label: "Rank 3 录图越界",
          logMono: "12:00:04.2 ACL Alloc Failed (-6.0 GiB)",
          readoutMono: "余量 4.88 < 6.00 GiB (差 −1.12 GiB)",
          verdict: "锁定首错！Rank 3 录图 OOM 导致其余三卡干等。",
          isRootCause: true,
          highlightRank: 3,
        },
      ],
    };
    const fRes = stepRpgStation(forensicSpec, createRpgSession("tower", forensicSpec), {
      type: "select",
      index: 1,
    });
    expect(fRes.solved).toBe(true);
    expect(fRes.propPatch.highlightRank).toBe(3);
    expect(fRes.readoutMono).toContain("−1.12");

    const catSpec: RpgMechanicSpec = {
      kind: "cozy-companion",
      companionName: "橘猫团子",
      actions: [
        {
          id: "pat",
          label: "挠挠下巴",
          reactionLine: "团子发出呼噜声，像 Sleep Mode 一样秒睡省显存！",
          readoutMono: "Sleep Level 1 · 权重卸载休眠",
        },
      ],
    };
    const cRes = stepRpgStation(catSpec, createRpgSession("cat", catSpec), { type: "confirm" });
    expect(cRes.solved).toBe(true);
    expect(cRes.propPatch.purrHearts).toBe(1);
  });
});
