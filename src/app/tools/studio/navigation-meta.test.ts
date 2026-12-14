import { describe, expect, it } from "vitest";
import { resolveStandaloneDiagnosticTask, routePanel } from "./navigation-meta";

describe("navigation-meta · 独立诊断深链闭合白名单分流", () => {
  it("准确命中 4 类独立诊断深链（规避 Studio 1.67 MB 懒加载）", () => {
    const standaloneCases: ReadonlyArray<[string, "命令" | "排障" | "调优" | "案例"]> = [
      ["tab=doctor", "命令"],
      [
        "tab=doctor&topology=pd&hw=A2&dhw=A3&ver=v0.34.0&pcmd=abc&dcmd=def&fromPage=pd-disaggregation",
        "命令",
      ],
      ["tab=doctor&preset=pd-pitfall-mooncake-tp-pp-recompute", "命令"],
      ["tab=doctor&ver=v0.34.0&fromVer=v0.30.0&fromPage=core-cli-params&fromAnchor=静默改写", "命令"],
      ["tab=troubleshoot", "排障"],
      ["tab=troubleshoot&panel=timeline&scenario=kv-preemption-storm&step=1&fromPage=hccl-buffer", "排障"],
      ["tab=troubleshoot&fixture=multi-rank-hccl-rank3-fault&rank=3&line=42", "排障"],
      ["tab=knobs", "调优"],
      ["tab=radar&preset=preset-legacy-docs-minefield&fromPage=ascend-config-system", "调优"],
      [
        "tab=knobs&ver=main&soc=A5&model=engram_moe&graph=FULL_AND_PIECEWISE&tp=8&dp=2&pp=1&pd=prefill&ep=1&sel=none",
        "调优",
      ],
      ["tab=wargame", "案例"],
      ["tab=wargame&case=pd-mooncake-kv-mismatch&fromPage=pd-disaggregation", "案例"],
    ];

    for (const [query, expected] of standaloneCases) {
      const sp = new URLSearchParams(query);
      expect(resolveStandaloneDiagnosticTask(sp, false), query).toBe(expected);
      expect(routePanel(sp), query).toBe(expected);
    }
  });

  it("携带 Studio 部署/模型/负载/task 参数或已有会话时一律返回 null（回退 LazyStudio）", () => {
    const studioCases: ReadonlyArray<string> = [
      "",
      "view=topology",
      "view=check",
      "tab=calculator",
      "tab=calculator&panel=script",
      "tab=plan",
      // 无 tp/pp/dp 的 Studio 部署深链必须走 Studio
      "preset=qwen3-30b-a3b&card=a2-64g&u=0.85&task=doctor",
      "task=doctor",
      "id=deepseek-v3.2&hbm=60&task=troubleshoot",
      "cudagraph=FULL&graphMax=64&task=knobs",
      "task=wargame",
      // 混入模型目录 preset 或 Studio 部署参数
      "tab=doctor&preset=qwen3-30b-a3b",
      "tab=knobs&preset=qwen3-30b-a3b",
      "tab=doctor&card=a2-64g",
      "tab=doctor&topology=colocated",
      "tab=doctor&resume=hardware",
      "tab=troubleshoot&panel=script",
      "tab=troubleshoot&d.card=a3-die64g",
      "tab=wargame&load.qps=4",
      "tab=knobs&tp=8&dp=2",
    ];

    for (const query of studioCases) {
      expect(resolveStandaloneDiagnosticTask(new URLSearchParams(query), false), query).toBeNull();
    }

    // 已有 Studio 会话草稿时，即便纯 tab=doctor 也必须回到 Studio 保留用户工作台会话
    expect(resolveStandaloneDiagnosticTask(new URLSearchParams("tab=doctor"), true)).toBeNull();
  });
});
