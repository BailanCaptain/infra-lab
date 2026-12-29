import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import type { Hit } from "../../content/wiki/retrieve";
import { buildHardwareDeployHrefFromCommand } from "../model/hardwareDeployOverlay";
import {
  getQuickPresetHardwareHref,
  getQuickTpHardwareHref,
  QUICK_PRESET_3D_HREFS,
  QUICK_TP_3D_HREFS,
} from "../model/quickSearchDeployHrefs";
import {
  buildQuickDoctorSingleShareRoute,
  decodeDoctorCommandParam,
  MAX_DOCTOR_COMMAND_CHARS,
  MAX_WORKBENCH_SHARE_URL_CHARS,
} from "../tools/quickDoctorLink";
import { buildDoctorShareLink } from "../tools/workbenchHandoff";
import * as QuickSearchModule from "./QuickSearch";

describe("Wiki 快捷搜索状态机与视图（Task 751 第 2 短轮）", () => {
  it("识别 Cmd+K 与 Ctrl+K 组合键，排除多余修饰键", () => {
    const { isQuickSearchShortcut } = QuickSearchModule;
    expect(
      isQuickSearchShortcut({ key: "k", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false }),
    ).toBe(true);
    expect(
      isQuickSearchShortcut({ key: "K", metaKey: false, ctrlKey: true, altKey: false, shiftKey: false }),
    ).toBe(true);
    expect(
      isQuickSearchShortcut({ key: "k", metaKey: false, ctrlKey: true, altKey: true, shiftKey: false }),
    ).toBe(false);
    expect(
      isQuickSearchShortcut({ key: "k", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false }),
    ).toBe(false);
  });

  it("支持上下循环选择、Enter 跳转、中文输入法组合期防误触发，以及 Esc/遮罩关闭归还焦点", async () => {
    const { createQuickSearchController } = QuickSearchModule;
    const navigated: string[] = [];
    let focusRestored = 0;
    const hits: Hit[] = [
      { id: "kv-cache", title: "KV Cache", summary: "缓存 K 与 V。", evidence: "C", score: 10, how: "exact" },
      {
        id: "enable-super-kernel-ce990e186bfa",
        title: "enable_super_kernel",
        summary: "Super Kernel 优化开关。",
        evidence: "C",
        score: 8,
        how: "keyword",
      },
    ];
    const ctl = createQuickSearchController({
      search: async () => hits,
      getPages: () => [
        { id: "kv-cache", type: "concept" },
        { id: "enable-super-kernel-ce990e186bfa", type: "param" },
      ],
      onNavigate: (id) => navigated.push(id),
      onRestoreFocus: () => {
        focusRestored++;
      },
    });

    ctl.openSearch();
    expect(ctl.getState()).toMatchObject({ open: true, query: "", status: "idle", items: [] });

    await ctl.setQuery("super");
    expect(ctl.getState().status).toBe("ready");
    expect(ctl.getState().items.map((x) => `${x.id}:${x.typeLabel}`)).toEqual([
      "kv-cache:概念",
      "enable-super-kernel-ce990e186bfa:参数",
    ]);
    expect(ctl.getState().selectedIndex).toBe(0);

    // 中文 IME 组合输入期间按 Enter / ArrowDown / Escape 均不得触发跳转、切项或关闭弹层
    const prevent = vi.fn();
    expect(ctl.handleKeyDown({ key: "Enter", isComposing: true, preventDefault: prevent })).toBe(false);
    expect(ctl.handleKeyDown({ key: "Enter", keyCode: 229, preventDefault: prevent })).toBe(false);
    expect(ctl.handleKeyDown({ key: "ArrowDown", isComposing: true, preventDefault: prevent })).toBe(false);
    expect(ctl.handleKeyDown({ key: "Escape", isComposing: true, preventDefault: prevent })).toBe(false);
    expect(navigated).toEqual([]);
    expect(ctl.getState().open).toBe(true);
    expect(ctl.getState().selectedIndex).toBe(0);

    // ArrowDown 移到第 2 项，再按 ArrowDown 回绕到第 1 项，ArrowUp 回绕到最后一项
    ctl.handleKeyDown({ key: "ArrowDown", preventDefault: prevent });
    expect(ctl.getState().selectedIndex).toBe(1);
    ctl.handleKeyDown({ key: "ArrowDown", preventDefault: prevent });
    expect(ctl.getState().selectedIndex).toBe(0);
    ctl.handleKeyDown({ key: "ArrowUp", preventDefault: prevent });
    expect(ctl.getState().selectedIndex).toBe(1);

    // Enter 跳转至选中页并关闭弹层（路由跳转由页面接管焦点，不把焦点拉回旧触发按钮）
    ctl.handleKeyDown({ key: "Enter", preventDefault: prevent });
    expect(navigated).toEqual(["enable-super-kernel-ce990e186bfa"]);
    expect(ctl.getState().open).toBe(false);
    expect(focusRestored).toBe(0);

    // 重新打开后按 Escape 关闭，焦点归还触发前元素
    ctl.openSearch();
    expect(ctl.getState().query).toBe("");
    ctl.handleKeyDown({ key: "Escape", preventDefault: prevent });
    expect(ctl.getState().open).toBe(false);
    expect(focusRestored).toBe(1);

    // 遮罩点击关闭同样归还焦点
    ctl.openSearch();
    ctl.closeSearch({ restoreFocus: true });
    expect(focusRestored).toBe(2);
  });

  it("异步旧查询晚返回不得覆盖新查询或清空状态，且索引加载失败后支持原词重试恢复", async () => {
    const { createQuickSearchController, QuickSearchDialog } = QuickSearchModule;
    let resolveSlow!: (value: Hit[]) => void;
    let failNext = false;
    const search = vi.fn((q: string) => {
      if (failNext) {
        failNext = false;
        return Promise.reject(new Error("检索索引块加载失败"));
      }
      if (q === "slow") {
        return new Promise<Hit[]>((resolve) => {
          resolveSlow = resolve;
        });
      }
      return Promise.resolve<Hit[]>(
        q === "nomatch"
          ? []
          : [
              {
                id: "rope-page",
                title: "RoPE 旋转编码",
                summary: "位置编码。",
                evidence: "C",
                score: 5,
                how: "keyword",
              },
            ],
      );
    });

    const ctl = createQuickSearchController({
      search,
      getPages: () => [{ id: "rope-page", type: "concept" }],
      onNavigate: () => {},
    });

    ctl.openSearch();
    const slowPromise = ctl.setQuery("slow");
    expect(ctl.getState().status).toBe("loading");
    await ctl.setQuery("rope");
    expect(ctl.getState().items.map((x) => x.id)).toEqual(["rope-page"]);

    // 慢查询晚返回：不得覆盖新查询 "rope" 的结果
    resolveSlow([
      { id: "stale-page", title: "旧结果", summary: "不应出现", evidence: "I", score: 99, how: "exact" },
    ]);
    await slowPromise;
    expect(ctl.getState().items.map((x) => x.id)).toEqual(["rope-page"]);

    // 无结果状态渲染清晰提示
    await ctl.setQuery("nomatch");
    expect(ctl.getState()).toMatchObject({ status: "ready", items: [] });
    const emptyHtml = renderToStaticMarkup(
      createElement(QuickSearchDialog, {
        state: ctl.getState(),
        onQueryChange: () => {},
        onSelectIndex: () => {},
        onPickItem: () => {},
        onRetry: () => {},
        onClose: () => {},
        onInputKeyDown: () => {},
      }),
    );
    expect(emptyHtml).toContain("未找到与「nomatch」匹配的页面");

    // 索引加载失败 -> 显示可重试按钮 -> 点击重试后恢复为正常命中结果
    failNext = true;
    await ctl.setQuery("w8a8");
    expect(ctl.getState().status).toBe("error");
    expect(ctl.getState().error).toContain("检索索引块加载失败");
    const errHtml = renderToStaticMarkup(
      createElement(QuickSearchDialog, {
        state: ctl.getState(),
        onQueryChange: () => {},
        onSelectIndex: () => {},
        onPickItem: () => {},
        onRetry: () => {},
        onClose: () => {},
        onInputKeyDown: () => {},
      }),
    );
    expect(errHtml).toContain('data-testid="wiki-quick-search-retry"');

    await ctl.retry();
    expect(ctl.getState().status).toBe("ready");
    expect(ctl.getState().items.map((x) => x.id)).toEqual(["rope-page"]);
  });

  it("P2-3: 新查询或快照刷新进入 loading 期间必须清空旧结果并禁止 Enter/点击误跳旧条目", async () => {
    const { createQuickSearchController, QuickSearchDialog } = QuickSearchModule;
    const navigated: string[] = [];
    let resolveNew!: (value: Hit[]) => void;
    let resolveRefresh!: (value: Hit[]) => void;
    let refreshSlow = false;

    const ctl = createQuickSearchController({
      search: (q: string) => {
        if (q === "old") {
          return Promise.resolve([
            { id: "old-page", title: "Old Page", summary: "旧命中", evidence: "C", score: 9, how: "exact" },
          ]);
        }
        if (q === "new" && !refreshSlow) {
          return new Promise<Hit[]>((resolve) => {
            resolveNew = resolve;
          });
        }
        return new Promise<Hit[]>((resolve) => {
          resolveRefresh = resolve;
        });
      },
      getPages: () => [
        { id: "old-page", type: "concept" },
        { id: "new-page", type: "feature" },
      ],
      onNavigate: (id) => navigated.push(id),
    });

    ctl.openSearch();
    await ctl.setQuery("old");
    expect(ctl.getState().status).toBe("ready");
    expect(ctl.getState().items.map((x) => x.id)).toEqual(["old-page"]);

    // 发起慢查询 "new"：进入 loading 时不得残留上一轮 "old-page"
    const pendingNew = ctl.setQuery("new");
    expect(ctl.getState()).toMatchObject({
      open: true,
      query: "new",
      status: "loading",
      items: [],
      selectedIndex: 0,
    });

    const prevent = vi.fn();
    expect(ctl.handleKeyDown({ key: "ArrowDown", preventDefault: prevent })).toBe(false);
    expect(ctl.handleKeyDown({ key: "ArrowUp", preventDefault: prevent })).toBe(false);
    expect(ctl.handleKeyDown({ key: "Enter", preventDefault: prevent })).toBe(false);
    ctl.selectIndex(0);
    ctl.pickItem(0);
    expect(navigated).toEqual([]);
    expect(ctl.getState().open).toBe(true);

    // 视图层防御：即便传入非 ready 状态，也不得渲染旧 listbox 选项
    const loadingHtml = renderToStaticMarkup(
      createElement(QuickSearchDialog, {
        state: {
          open: true,
          query: "new",
          status: "loading",
          items: [
            {
              id: "old-page",
              title: "Old Page",
              type: "concept",
              typeLabel: "概念",
              summary: "旧命中",
              evidence: "C",
              how: "exact",
            },
          ],
          selectedIndex: 0,
          error: "",
        },
        onQueryChange: () => {},
        onSelectIndex: () => {},
        onPickItem: () => {},
        onRetry: () => {},
        onClose: () => {},
        onInputKeyDown: () => {},
      }),
    );
    expect(loadingHtml).not.toContain('data-testid="wiki-quick-search-item"');
    expect(loadingHtml).toContain('aria-expanded="false"');

    // "new" 解析后恢复可选择与跳转能力
    resolveNew([
      { id: "new-page", title: "New Page", summary: "新命中", evidence: "C", score: 10, how: "exact" },
    ]);
    await pendingNew;
    expect(ctl.getState().status).toBe("ready");
    expect(ctl.getState().items.map((x) => x.id)).toEqual(["new-page"]);

    // 快照热更新触发重查进入 loading 时，同样清空旧项并阻止旧跳转
    refreshSlow = true;
    ctl.onSnapshotChanged();
    expect(ctl.getState()).toMatchObject({
      open: true,
      query: "new",
      status: "loading",
      items: [],
      selectedIndex: 0,
    });
    expect(ctl.handleKeyDown({ key: "Enter", preventDefault: prevent })).toBe(false);
    ctl.pickItem(0);
    expect(navigated).toEqual([]);

    resolveRefresh([
      { id: "new-page", title: "New Page", summary: "刷新后命中", evidence: "C", score: 10, how: "exact" },
    ]);
    await Promise.resolve();
    await Promise.resolve();
    expect(ctl.getState().status).toBe("ready");
    expect(ctl.handleKeyDown({ key: "Enter", preventDefault: prevent })).toBe(true);
    expect(navigated).toEqual(["new-page"]);
  });

  it("P2-1 & P2-2: 弹层容器仅接管 Escape 与 Tab/Shift+Tab 焦点环绕，不劫持独立按钮 Enter/Space", () => {
    const { nextModalFocusIndex, handleModalDialogKeyDown } = QuickSearchModule;
    expect(typeof nextModalFocusIndex).toBe("function");
    expect(typeof handleModalDialogKeyDown).toBe("function");

    // 2 个可聚焦控件（输入框 + Esc 关闭按钮）严格环绕
    expect(nextModalFocusIndex(2, 0, false)).toBe(1);
    expect(nextModalFocusIndex(2, 1, false)).toBe(0);
    expect(nextModalFocusIndex(2, 0, true)).toBe(1);
    expect(nextModalFocusIndex(2, 1, true)).toBe(0);
    // 焦点意外落到容器外（-1）时拉回模态框内首/尾控件
    expect(nextModalFocusIndex(2, -1, false)).toBe(0);
    expect(nextModalFocusIndex(2, -1, true)).toBe(1);

    // 3 个可聚焦控件（错误态：输入框 + Esc 关闭按钮 + 重试加载按钮）严格环绕
    expect(nextModalFocusIndex(3, 0, false)).toBe(1);
    expect(nextModalFocusIndex(3, 1, false)).toBe(2);
    expect(nextModalFocusIndex(3, 2, false)).toBe(0);
    expect(nextModalFocusIndex(3, 0, true)).toBe(2);

    // 独立按钮（如「关闭快捷搜索」「重试加载」）冒泡上来的 Enter / Space 不被 dialog 劫持
    const prevent = vi.fn();
    const focusedIndices: number[] = [];
    let closed = 0;

    expect(
      handleModalDialogKeyDown({
        key: "Enter",
        focusableCount: 2,
        activeFocusIndex: 1,
        preventDefault: prevent,
        focusAt: (idx: number) => focusedIndices.push(idx),
        onClose: () => {
          closed++;
        },
      }),
    ).toBe(false);
    expect(
      handleModalDialogKeyDown({
        key: " ",
        focusableCount: 3,
        activeFocusIndex: 2,
        preventDefault: prevent,
        focusAt: (idx: number) => focusedIndices.push(idx),
        onClose: () => {
          closed++;
        },
      }),
    ).toBe(false);
    expect(prevent).not.toHaveBeenCalled();
    expect(closed).toBe(0);

    // Tab / Shift+Tab 在模态框内强制环绕并阻止浏览器默认逃逸到滚动容器或 BODY
    expect(
      handleModalDialogKeyDown({
        key: "Tab",
        shiftKey: false,
        focusableCount: 2,
        activeFocusIndex: 1,
        preventDefault: prevent,
        focusAt: (idx: number) => focusedIndices.push(idx),
        onClose: () => {
          closed++;
        },
      }),
    ).toBe(true);
    expect(focusedIndices).toEqual([0]);
    expect(prevent).toHaveBeenCalledTimes(1);

    // Escape 从模态框内任意控件（含按钮）均可关闭弹层
    expect(
      handleModalDialogKeyDown({
        key: "Escape",
        focusableCount: 2,
        activeFocusIndex: 1,
        preventDefault: prevent,
        focusAt: (idx: number) => focusedIndices.push(idx),
        onClose: () => {
          closed++;
        },
      }),
    ).toBe(true);
    expect(closed).toBe(1);
  });

  it("WS2: 对明确报错特征码、CLI 参数与预设模型提供 1–2 条带「工具/3D」徽章的可点选直达项，绝不自动强跳", async () => {
    const { createQuickSearchController, matchQuickSearchActionItems, QuickSearchDialog } = QuickSearchModule;
    const navigated: string[] = [];

    for (const q of [
      "507015",
      "EI0002",
      "EI0006",
      "107030",
      "HCCL",
      "OOM",
      "ACLGraph",
      "--gpu-memory-utilization",
      "--tensor-parallel-size",
      "--max-num-batched-tokens",
      "vllm serve",
      "Qwen3-8B",
      "Qwen3-32B",
      "Qwen3-30B-A3B",
      "DeepSeek-V3",
    ]) {
      const actions = matchQuickSearchActionItems(q);
      expect(actions.length, q).toBeGreaterThanOrEqual(1);
      expect(actions.length, q).toBeLessThanOrEqual(2);
      for (const item of actions) {
        expect(item.route, q).toMatch(/^\/(?:tools|hardware|model|wiki\/)/);
        if (item.route?.startsWith("/wiki/")) {
          expect(["concept", "feature"], q).toContain(item.type);
          expect(["概念", "特性"], q).toContain(item.typeLabel);
        } else {
          expect(["工具", "3D"], q).toContain(item.typeLabel);
        }
      }
    }

    const ctl = createQuickSearchController({
      search: async (q) =>
        q === "--gpu-memory-utilization"
          ? [
              {
                id: "gpu-memory-utilization",
                title: "gpu_memory_utilization",
                summary: "显存预算比例参数。",
                evidence: "C",
                score: 20,
                how: "exact",
              },
            ]
          : [],
      getPages: () => [{ id: "gpu-memory-utilization", type: "param" }],
      onNavigate: (target) => navigated.push(target),
    });

    ctl.openSearch();
    // 1. 输入 EI0006：仅展示候选列表，绝不自动跳转，且跳往正式知识页 cann-hccl 并标记为「概念」而非「工具」
    await ctl.setQuery("EI0006");
    expect(navigated).toEqual([]);
    expect(ctl.getState().open).toBe(true);
    expect(ctl.getState().items[0]?.type).toBe("concept");
    expect(ctl.getState().items[0]?.typeLabel).toBe("概念");
    expect(ctl.getState().items[0]?.route).toBe("/wiki/cann-hccl");

    // 用户显式按 Enter 后才跳转至目标知识页路由
    const prevent = vi.fn();
    expect(ctl.handleKeyDown({ key: "Enter", preventDefault: prevent })).toBe(true);
    expect(navigated).toEqual(["/wiki/cann-hccl"]);
    expect(ctl.getState().open).toBe(false);

    // 2. 精确命中参数页（--gpu-memory-utilization）时：参数页保持第 0 项，工具动作项紧随第 1 项并渲染工具动作徽章
    ctl.openSearch();
    await ctl.setQuery("--gpu-memory-utilization");
    expect(ctl.getState().items.map((x) => `${x.typeLabel}:${x.route ?? x.id}`)).toEqual([
      "参数:gpu-memory-utilization",
      "工具:/tools",
    ]);
    const toolHtml = renderToStaticMarkup(
      createElement(QuickSearchDialog, {
        state: ctl.getState(),
        onQueryChange: () => {},
        onSelectIndex: () => {},
        onPickItem: () => {},
        onRetry: () => {},
        onClose: () => {},
        onInputKeyDown: () => {},
      }),
    );
    expect(toolHtml).toContain('data-testid="wiki-quick-search-action-badge"');

    // 3. 预设模型 DeepSeek-V3 提供算账台（工具）与 3D 硬件分片（3D）双入口
    await ctl.setQuery("DeepSeek-V3");
    expect(ctl.getState().items.map((x) => x.typeLabel)).toEqual(["工具", "3D"]);
    ctl.pickItem(1);
    expect(navigated.at(-1)).toMatch(/^\/hardware\?vendor=ascend&model=atlas-800i-a3&level=2&deploy=/);
  });

  it("Red-Team #1: QuickSearch 处理 vllm serve 命令时必须脱敏 --api-key / Token / IP，绝不将明文密钥编入 URL", async () => {
    const { createQuickSearchController, matchQuickSearchActionItems } = QuickSearchModule;
    const rawCmd =
      "HF_TOKEN=hf_SecretToken9999999999 vllm serve Qwen/Qwen3-8B --api-key SECRET -tp 2 --host 10.20.30.40";
    const items = matchQuickSearchActionItems(rawCmd);
    expect(items.length).toBeGreaterThanOrEqual(1);

    for (const item of items) {
      const route = item.route ?? "";
      expect(route).not.toContain("SECRET");
      expect(route).not.toContain("hf_SecretToken9999999999");
      expect(route).not.toContain("10.20.30.40");
      const qIdx = route.indexOf("?");
      if (qIdx >= 0) {
        const sp = new URLSearchParams(route.slice(qIdx + 1));
        const cmdB64 = sp.get("cmd");
        if (cmdB64) {
          const pad = "=".repeat((4 - (cmdB64.length % 4)) % 4);
          const decoded = Buffer.from(cmdB64.replace(/-/g, "+").replace(/_/g, "/") + pad, "base64").toString(
            "utf8",
          );
          expect(decoded).not.toContain("SECRET");
          expect(decoded).not.toContain("hf_SecretToken9999999999");
          expect(decoded).not.toContain("10.20.30.40");
          expect(decoded).toContain("[REDACTED]");
        }
      }
    }

    const navigated: string[] = [];
    const ctl = createQuickSearchController({
      search: async () => [],
      getPages: () => [],
      onNavigate: (target) => navigated.push(target),
    });
    ctl.openSearch();
    await ctl.setQuery("vllm serve Qwen/Qwen3-8B --api-key SECRET");
    expect(ctl.handleKeyDown({ key: "Enter", preventDefault: () => {} })).toBe(true);
    expect(navigated).toHaveLength(1);
    expect(navigated[0]).not.toContain("SECRET");
    const sp = new URLSearchParams(navigated[0]!.split("?")[1] ?? "");
    const cmdParam = sp.get("cmd") ?? "";
    const decodedNav = Buffer.from(
      cmdParam.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (cmdParam.length % 4)) % 4),
      "base64",
    ).toString("utf8");
    expect(decodedNav).not.toContain("SECRET");
    expect(decodedNav).toContain("--api-key [REDACTED]");
  });

  it("Red-Team #2: 普通 Wiki 词条检索（如「HCCL 超时原理」）保持 Wiki 命中排首不劫持 Enter，且拒绝将蒸馏模型误判为 DeepSeek-V3/Qwen3", async () => {
    const { createQuickSearchController, matchQuickSearchActionItems } = QuickSearchModule;
    const navigated: string[] = [];

    // 1. 蒸馏与非预设变体绝不误报为 256 专家 MLA DeepSeek-V3 或 Qwen3-32B/8B
    for (const nonMatchingModel of [
      "DeepSeek-R1-Distill-Qwen-32B",
      "deepseek-ai/DeepSeek-R1-Distill-Llama-8B",
      "deepseek-ai/DeepSeek-R1-0528-Qwen3-8B",
      "Qwen/Qwen2.5-32B-Instruct",
      "Qwen/Qwen3-VL-8B-Instruct",
      "deepseek-ai/DeepSeek-V2-Lite",
    ]) {
      expect(matchQuickSearchActionItems(nonMatchingModel), nonMatchingModel).toEqual([]);
    }

    // 2. 有 Wiki 页面命中时（即使非 exact 标题匹配，如 "HCCL 超时原理"），Wiki 页面始终排在最前，按 Enter 打开 cann-hccl
    const ctl = createQuickSearchController({
      search: async (q) =>
        q === "HCCL 超时原理"
          ? [
              {
                id: "cann-hccl",
                title: "CANN HCCL 集合通信",
                summary: "昇腾集合通信库与超时排查。",
                evidence: "C",
                score: 14,
                how: "keyword",
              },
              {
                id: "hccl-buffer",
                title: "HCCL 通信域显存缓冲",
                summary: "HCCL_BUFFSIZE 与通信域分配机制。",
                evidence: "C",
                score: 11,
                how: "related",
              },
            ]
          : [],
      getPages: () => [
        { id: "cann-hccl", type: "concept" },
        { id: "hccl-buffer", type: "param" },
      ],
      onNavigate: (target) => navigated.push(target),
    });

    ctl.openSearch();
    await ctl.setQuery("HCCL 超时原理");
    expect(ctl.getState().items.map((x) => x.id)).toEqual([
      "cann-hccl",
      "hccl-buffer",
      "action:fault-hccl",
      "action:hw3d-hccl",
    ]);
    expect(ctl.handleKeyDown({ key: "Enter", preventDefault: () => {} })).toBe(true);
    expect(navigated).toEqual(["cann-hccl"]);
  });

  it("P2-9: --tensor-parallel-size 显式档位（2 / 16）透传至部署算账台与 3D 硬件快捷入口，仅在省略数值时默认 TP=4", () => {
    const { matchQuickSearchActionItems } = QuickSearchModule;
    const decodeOverlay = (route: string) => {
      const sp = new URLSearchParams(route.split("?")[1] ?? "");
      const raw = sp.get("deploy") ?? "";
      const padded = raw.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (raw.length % 4)) % 4);
      return JSON.parse(Buffer.from(padded, "base64").toString("utf8")) as { tp?: number };
    };

    for (const [query, expectedTp] of [
      ["--tensor-parallel-size 2", 2],
      ["--tensor-parallel-size 16", 16],
      ["-tp 8", 8],
      ["--tensor-parallel-size 8？", 8],
      ["--tensor-parallel-size", 4],
    ] as const) {
      const items = matchQuickSearchActionItems(query);
      expect(
        items.map((x) => x.id),
        query,
      ).toEqual(["action:calc-tp", "action:hw3d-tp"]);
      expect(items[0]?.route, query).toBe(`/tools?tp=${expectedTp}`);
      expect(decodeOverlay(items[1]?.route ?? "").tp, query).toBe(expectedTp);
    }

    // Round-2 & Round-3 P2-7: 显式越界或非整数 TP（如 128、0、abc、中文数字「八」）绝不静默改写为 TP=4，仅保留推理工作台体检入口
    for (const invalidTpQuery of [
      "--tensor-parallel-size 128",
      "-tp 0",
      "-tp abc",
      "-tp 八",
      "--tensor-parallel-size 八",
      "--tp=99",
      "--tensor-parallel-size=默认8",
      "--tensor-parallel-size=.",
      "--tensor-parallel-size .",
      "--tensor-parallel-size=",
      "--tensor-parallel-size ?8",
    ]) {
      const items = matchQuickSearchActionItems(invalidTpQuery);
      expect(
        items.map((x) => x.id),
        invalidTpQuery,
      ).toEqual(["action:doctor-check-cmd"]);
      expect(items[0]?.route, invalidTpQuery).toContain("stage=deploy");
      expect(items[0]?.route, invalidTpQuery).not.toContain("tab=doctor");
      expect(items[0]?.route, invalidTpQuery).not.toContain("tp=4");
    }
  });

  it("Omnibox > 指令模式：支持 > theme / basalt / porcelain 双极主题切换与工作台直达（不触发知识库检索）", async () => {
    const { createQuickSearchController, matchQuickSearchCommands, QuickSearchDialog } = QuickSearchModule;
    const searchSpy = vi.fn(async () => []);
    const navigated: string[] = [];
    const themeCalls: string[] = [];
    let focusRestored = 0;

    // 1. 纯 > 列出主题切换与单一推理工作台入口
    expect(matchQuickSearchCommands(">").length).toBe(4);

    const ctl = createQuickSearchController({
      search: searchSpy,
      getPages: () => [],
      onNavigate: (target) => navigated.push(target),
      onApplyTheme: (mode) => {
        themeCalls.push(mode);
      },
      onRestoreFocus: () => {
        focusRestored += 1;
      },
    });

    // 2. > theme / > basalt / > porcelain 执行主题切换并归还焦点，绝不触发路由跳转
    for (const [cmd, expectedMode] of [
      ["> theme", "toggle"],
      ["> basalt", "basalt"],
      ["> porcelain", "porcelain"],
    ] as const) {
      ctl.openSearch();
      await ctl.setQuery(cmd);
      expect(ctl.getState().status, cmd).toBe("ready");
      expect(ctl.getState().items[0]?.typeLabel, cmd).toBe("指令");
      expect(ctl.handleKeyDown({ key: "Enter", preventDefault: () => {} }), cmd).toBe(true);
      expect(themeCalls.at(-1), cmd).toBe(expectedMode);
      expect(ctl.getState().open, cmd).toBe(false);
    }
    expect(searchSpy).not.toHaveBeenCalled();
    expect(navigated).toEqual([]);
    expect(focusRestored).toBe(3);

    // 3. > tools / > workbench 直达统一推理工作台路由 /tools
    for (const [cmd, expectedRoute] of [
      ["> tools", "/tools"],
      ["> workbench", "/tools"],
    ] as const) {
      ctl.openSearch();
      await ctl.setQuery(cmd);
      expect(ctl.getState().items[0]?.route, cmd).toBe(expectedRoute);
      expect(ctl.handleKeyDown({ key: "Enter", preventDefault: () => {} }), cmd).toBe(true);
      expect(navigated.at(-1), cmd).toBe(expectedRoute);
    }

    // 4. SSR 渲染指令徽章与未命中指令提示
    ctl.openSearch();
    await ctl.setQuery("> tools");
    const cmdHtml = renderToStaticMarkup(
      createElement(QuickSearchDialog, {
        state: ctl.getState(),
        onQueryChange: () => {},
        onSelectIndex: () => {},
        onPickItem: () => {},
        onRetry: () => {},
        onClose: () => {},
        onInputKeyDown: () => {},
      }),
    );
    expect(cmdHtml).toContain('data-testid="wiki-quick-search-command-badge"');
    expect(cmdHtml).toContain("指令");
    expect(cmdHtml).not.toContain('data-testid="wiki-quick-search-intent-card"');
  });

  it("Omnibox 智能意图识别：命中 vllm serve/--tensor-parallel-size 或 EI0002/HCCL/Traceback 时顶部浮现脱敏一键直达卡", () => {
    const { detectOmniboxIntent, QuickSearchDialog } = QuickSearchModule;

    // 1. CLI 参数与 vllm serve 命令 -> 推理工作台动作卡（含密钥与 IP 脱敏）
    const cmdCard = detectOmniboxIntent(
      "HF_TOKEN=hf_Secret999 vllm serve Qwen/Qwen3-32B --tensor-parallel-size 4 --api-key TOPSECRET --host 10.1.2.3",
    );
    expect(cmdCard?.kind).toBe("doctor");
    expect(cmdCard?.title).toBe("带入推理工作台体检 →");
    expect(cmdCard?.route).toContain("stage=deploy");
    expect(cmdCard?.route).not.toContain("tab=doctor");
    expect(cmdCard?.route).not.toContain("TOPSECRET");
    expect(cmdCard?.route).not.toContain("hf_Secret999");
    expect(cmdCard?.route).not.toContain("10.1.2.3");

    const tpCard = detectOmniboxIntent("--tensor-parallel-size 8");
    expect(tpCard?.kind).toBe("doctor");
    expect(tpCard?.title).toBe("带入推理工作台体检 →");

    // 2. EI0002 / HCCL / Traceback -> 推理排障总纲动作卡
    for (const errInput of [
      "EI0002",
      "HCCL timeout",
      "Traceback (most recent call last):\n  RuntimeError: EI0002 notify wait timeout host 10.2.3.4",
    ]) {
      const errCard = detectOmniboxIntent(errInput);
      expect(errCard?.kind, errInput).toBe("fault");
      expect(errCard?.title, errInput).toBe("打开推理排障总纲 →");
      expect(errCard?.route, errInput).toBe("/wiki/inference-troubleshooting");
    }

    // 3. 普通词条不误浮现意图卡
    expect(detectOmniboxIntent("RoPE 旋转位置编码")).toBeNull();

    // 4. QuickSearchDialog 顶部渲染一键直达动作卡
    const intentHtml = renderToStaticMarkup(
      createElement(QuickSearchDialog, {
        state: {
          open: true,
          query: "Traceback (most recent call last): EI0002 HCCL",
          status: "ready",
          items: [],
          selectedIndex: 0,
          error: "",
        },
        onQueryChange: () => {},
        onSelectIndex: () => {},
        onPickItem: () => {},
        onRetry: () => {},
        onClose: () => {},
        onInputKeyDown: () => {},
      }),
    );
    expect(intentHtml).toContain('data-testid="wiki-quick-search-intent-card"');
    expect(intentHtml).toContain('data-intent-kind="fault"');
    expect(intentHtml).toContain("打开推理排障总纲 →");
  });

  it("ux-13 五类范围标签（全部/知识篇章/昇腾参数/故障签名/工作台动作）与结构化 KNOB / CANN 故障签名索引", async () => {
    const { createQuickSearchController, matchUnifiedCatalogKnobs, matchFaultSignatures, QuickSearchDialog } =
      QuickSearchModule;
    const navigated: string[] = [];

    // 1. Unified Ascend Catalog structured knob matching
    const hcclKnobs = matchUnifiedCatalogKnobs("HCCL_BUFFSIZE", 5);
    expect(hcclKnobs.length).toBeGreaterThanOrEqual(1);
    expect(hcclKnobs[0]).toMatchObject({
      type: "knob",
      typeLabel: "KNOB",
      title: "HCCL_BUFFSIZE",
    });
    expect(hcclKnobs[0]?.route).toMatch(/^\/wiki\//);
    expect(hcclKnobs[0]?.route).not.toContain("tab=knobs");

    // 2. Structured CANN / HCCL fault signature matching
    const faultHits = matchFaultSignatures("EZ9999", 5);
    expect(faultHits[0]).toMatchObject({
      type: "fault",
      typeLabel: "EZ9999",
      meta: "ROOT CAUSE",
    });
    expect(matchFaultSignatures("507018")[0]?.typeLabel).toBe("507018");
    expect(matchFaultSignatures("EL0004")[0]?.typeLabel).toBe("EL0004");

    // 3. Scope tab switching in controller (knobs / faults / actions / articles)
    const ctl = createQuickSearchController({
      search: async () => [
        {
          id: "acl-graph",
          title: "ACLGraph",
          summary: "静态图捕获机制",
          evidence: "C",
          score: 10,
          how: "exact",
        },
      ],
      getPages: () => [{ id: "acl-graph", type: "feature" }],
      onNavigate: (target) => navigated.push(target),
    });

    ctl.openSearch();
    expect(ctl.getState().scope).toBe("all");

    ctl.setScope("knobs");
    expect(ctl.getState().scope).toBe("knobs");
    expect(ctl.getState().status).toBe("ready");
    expect(ctl.getState().items.length).toBeGreaterThanOrEqual(5);
    expect(ctl.getState().items.every((it) => it.type === "knob")).toBe(true);

    await ctl.setQuery("weight_nz_mode");
    expect(ctl.getState().items[0]?.title).toContain("weight_nz_mode");

    ctl.setScope("faults");
    await ctl.setQuery("EI0002");
    expect(ctl.getState().items[0]).toMatchObject({ type: "fault", typeLabel: "EI0002", meta: "CASCADE" });
    ctl.pickItem(0);
    expect(navigated[0]).toBe("/wiki/inference-troubleshooting");

    // 4. SSR renders all 5 scope tabs + KNOB / FAULT badges
    ctl.openSearch("EZ9999", "faults");
    const html = renderToStaticMarkup(
      createElement(QuickSearchDialog, {
        state: ctl.getState(),
        onQueryChange: () => {},
        onScopeChange: () => {},
        onSelectIndex: () => {},
        onPickItem: () => {},
        onRetry: () => {},
        onClose: () => {},
        onInputKeyDown: () => {},
      }),
    );
    expect(html).toContain('data-testid="wiki-quick-search-scopes"');
    for (const scopeId of ["all", "articles", "knobs", "faults", "actions"]) {
      expect(html).toContain(`data-testid="wiki-quick-search-scope-${scopeId}"`);
    }
    expect(html).toContain('data-testid="wiki-quick-search-fault-badge"');
    expect(html).toContain("知识篇章");
    expect(html).not.toContain("专著篇章");
    expect(html).toContain("ROOT CAUSE");

    // 5. Idle curated list surfaces 导览星图 right in top 5 quick jumps
    ctl.openSearch("", "all");
    const idleHtml = renderToStaticMarkup(
      createElement(QuickSearchDialog, {
        state: ctl.getState(),
        onQueryChange: () => {},
        onScopeChange: () => {},
        onSelectIndex: () => {},
        onPickItem: () => {},
        onRetry: () => {},
        onClose: () => {},
        onInputKeyDown: () => {},
        onQuickNavigate: () => {},
      }),
    );
    expect(idleHtml).toContain("打开知识导览星图");
  });

  it("Layer 3 Ctrl+K Search-to-Ask 1-keystroke bridge: Row-0 promotion, ArrowUp/Down, Enter -> openChat, and honest offline copy", async () => {
    const { createQuickSearchController, isConversationalAskQuery, QuickSearchDialog } = QuickSearchModule;

    expect(isConversationalAskQuery("为什么 TP=8 开 full graph 会 OOM？")).toBe(true);
    expect(isConversationalAskQuery("ACLGraph 和 PIECEWISE 有什么区别")).toBe(true);
    expect(isConversationalAskQuery("KV cache")).toBe(false);
    expect(isConversationalAskQuery("vllm serve /models/qwen --tensor-parallel-size 8")).toBe(false);

    const asked: Array<{
      prompt: string;
      meta?: { readonly targetPageId?: string; readonly targetRoute?: string };
    }> = [];
    const navigated: string[] = [];
    let backendMode: "online" | "service-down" | "offline" = "online";

    const ctl = createQuickSearchController({
      search: async (q) =>
        q.includes("不存在")
          ? []
          : [
              {
                id: "acl-graph",
                title: "ACLGraph 静态图捕获",
                summary: "FULL Decode 录图 OOM 机理与 PIECEWISE 分段降级边界",
                evidence: "C",
                score: 12,
                how: "exact",
              },
            ],
      getPages: () => [{ id: "acl-graph", type: "feature" }],
      onNavigate: (target) => navigated.push(target),
      onAskAssistant: (prompt, meta) => asked.push({ prompt, ...(meta ? { meta } : {}) }),
      getBackendAvailable: () => backendMode,
    });

    // 1. Conversational query promotes Search-to-Ask to Row 0 above matching hits
    ctl.openSearch();
    await ctl.setQuery("为什么 TP=8 开 full graph 会 OOM？");
    expect(ctl.getState().status).toBe("ready");
    expect(ctl.getState().selectedIndex).toBe(0);
    expect(ctl.getState().items[0]).toMatchObject({
      id: "action:ask-assistant",
      type: "ask",
      typeLabel: "知识问答",
      title: "✦ 直接向知识库问答深挖：「为什么 TP=8 开 full graph 会 OOM？」",
      summary: "综合当前篇章、AST 源码行号与真机账本生成机制分析",
    });
    expect(ctl.getState().items[1]?.id).toBe("acl-graph");

    // 2. SSR renders plate-12 Ask Bridge card, divider, and Enter badge
    const askHtml = renderToStaticMarkup(
      createElement(QuickSearchDialog, {
        state: ctl.getState(),
        onQueryChange: () => {},
        onScopeChange: () => {},
        onSelectIndex: () => {},
        onPickItem: () => {},
        onRetry: () => {},
        onClose: () => {},
        onInputKeyDown: () => {},
      }),
    );
    expect(askHtml).toContain('data-testid="wiki-quick-search-ask-item"');
    expect(askHtml).toContain("知识问答");
    expect(askHtml).toContain("匹配的篇章、参数与故障签名");
    expect(askHtml).toContain("qs-ask-enter");

    // 3. ArrowDown / ArrowUp navigation across Ask Bridge and matches + Enter -> onAskAssistant
    const prevent = () => {};
    ctl.handleKeyDown({ key: "ArrowDown", preventDefault: prevent });
    expect(ctl.getState().selectedIndex).toBe(1);
    ctl.handleKeyDown({ key: "ArrowUp", preventDefault: prevent });
    expect(ctl.getState().selectedIndex).toBe(0);
    ctl.handleKeyDown({ key: "Enter", preventDefault: prevent });
    expect(ctl.getState().open).toBe(false);
    expect(asked).toEqual([{ prompt: "为什么 TP=8 开 full graph 会 OOM？" }]);
    expect(navigated).toEqual([]);

    // 4. Short keyword lookup keeps exact Wiki hit at Row 0 and appends Ask Bridge cleanly
    ctl.openSearch();
    await ctl.setQuery("ACLGraph");
    expect(ctl.getState().items[0]?.id).toBe("acl-graph");
    expect(ctl.getState().items.at(-1)?.id).toBe("action:ask-assistant");

    // 5a. P2-4 ("service-down"): never promotes Ask above matched hits; labels bottom row honestly as standby
    backendMode = "service-down";
    await ctl.setQuery("为什么 TP=8 开 full graph 会 OOM？");
    expect(ctl.getState().items[0]?.id).toBe("acl-graph");
    expect(ctl.getState().items.at(-1)).toMatchObject({
      id: "action:ask-assistant",
      typeLabel: "服务待机",
    });
    expect(ctl.getState().items.at(-1)?.title).toContain("本地问答服务未启动");

    // 5b. P2-5 ("offline"): when hits exist, bottom row jumps deterministically to top hit's AST evidence;
    // when 0 hits exist, omits fake Ask row and renders honest static offline zero-hit notice!
    backendMode = "offline";
    await ctl.setQuery("为什么 TP=8 开 full graph 会 OOM？");
    expect(ctl.getState().items[0]?.id).toBe("acl-graph");
    const offlineEvidenceIdx = ctl.getState().items.length - 1;
    expect(ctl.getState().items[offlineEvidenceIdx]).toMatchObject({
      id: "action:ask-assistant",
      typeLabel: "源码证据",
    });
    ctl.pickItem(offlineEvidenceIdx);
    expect(asked.at(-1)).toEqual({
      prompt: "为什么 TP=8 开 full graph 会 OOM？",
      meta: { targetPageId: "acl-graph", targetRoute: "/wiki/acl-graph" },
    });

    ctl.openSearch();
    await ctl.setQuery("不存在的深水问题");
    expect(ctl.getState().items).toEqual([]);
    const offlineZeroHitHtml = renderToStaticMarkup(
      createElement(QuickSearchDialog, {
        state: ctl.getState(),
        isStaticOffline: true,
        onQueryChange: () => {},
        onScopeChange: () => {},
        onSelectIndex: () => {},
        onPickItem: () => {},
        onRetry: () => {},
        onClose: () => {},
        onInputKeyDown: () => {},
      }),
    );
    expect(offlineZeroHitHtml).toContain("纯静态离线构建");

    // 6. Non-article scope tabs ("knobs" / "faults" / "actions") also surface Search-to-Ask on 0-hit or conversational queries
    backendMode = "online";
    for (const scope of ["knobs", "faults", "actions"] as const) {
      ctl.setScope(scope);
      await ctl.setQuery("为什么多卡并行会触发 OOM？");
      expect(ctl.getState().items[0]).toMatchObject({
        id: "action:ask-assistant",
        type: "ask",
        typeLabel: "知识问答",
      });
    }

    // 7. Theme command descriptions use natural Chinese (zero "Anodized Obsidian" / "Archival Alabaster")
    const themeCmds = QuickSearchModule.matchQuickSearchCommands("> theme");
    expect(themeCmds.length).toBeGreaterThanOrEqual(1);
    for (const cmd of QuickSearchModule.matchQuickSearchCommands(">")) {
      expect(cmd.title).not.toContain("Anodized Obsidian");
      expect(cmd.title).not.toContain("Archival Alabaster");
      expect(cmd.summary).not.toContain("Anodized Obsidian");
      expect(cmd.summary).not.toContain("Archival Alabaster");
    }
    expect(themeCmds[0]?.title).toContain("切换浅色 / 深色主题");

    // 8. Secret redaction: pasting vllm serve with --api-key NEVER leaks raw secret into Search-to-Ask title or prompt
    ctl.setScope("all");
    asked.length = 0;
    await ctl.setQuery("vllm serve Qwen/Qwen3-8B -tp 2 --api-key sk-secret1234567890");
    const serializedItems = JSON.stringify(ctl.getState().items);
    expect(serializedItems).not.toContain("sk-secret1234567890");
    const askRowIdx = ctl.getState().items.findIndex((it) => it.id === "action:ask-assistant");
    expect(askRowIdx).toBeGreaterThan(0);
    ctl.pickItem(askRowIdx);
    expect(asked[0]).toBeDefined();
    expect(asked[0]?.prompt).not.toContain("sk-secret1234567890");
    expect(asked[0]?.prompt).toMatch(/REDACTED/i);
  });

  it("debounces rapid keystrokes, preserves instant empty reset, suppresses stale results, and keeps keyboard navigation", async () => {
    vi.useFakeTimers();
    try {
      const { createQuickSearchController, QUICK_SEARCH_DEBOUNCE_MS } = QuickSearchModule;
      const navigated: string[] = [];
      let resolveSlow!: (value: Hit[]) => void;
      const search = vi.fn((q: string) => {
        if (q === "slow") {
          return new Promise<Hit[]>((resolve) => {
            resolveSlow = resolve;
          });
        }
        return Promise.resolve<Hit[]>([
          {
            id: `hit-${q}`,
            title: `Result ${q}`,
            summary: `Summary for ${q}`,
            evidence: "C",
            score: 10,
            how: "exact",
          },
          {
            id: `hit-${q}-2`,
            title: `Second ${q}`,
            summary: `Second summary for ${q}`,
            evidence: "C",
            score: 8,
            how: "keyword",
          },
        ]);
      });

      const ctl = createQuickSearchController({
        debounceMs: QUICK_SEARCH_DEBOUNCE_MS,
        search,
        getPages: () => [
          { id: "hit-paged-attn", type: "concept" },
          { id: "hit-paged-attn-2", type: "feature" },
        ],
        onNavigate: (target) => navigated.push(target),
      });

      ctl.openSearch();

      // 1. Rapid keystrokes update input query immediately but coalesce into 1 search call
      const p1 = ctl.setQuery("p");
      expect(ctl.getState()).toMatchObject({ query: "p", status: "loading", items: [] });
      await vi.advanceTimersByTimeAsync(50);
      const p2 = ctl.setQuery("paged");
      expect(ctl.getState().query).toBe("paged");
      await vi.advanceTimersByTimeAsync(50);
      const p3 = ctl.setQuery("paged-attn");
      expect(ctl.getState().query).toBe("paged-attn");
      expect(search).not.toHaveBeenCalled();

      // Arrow navigation is blocked while debouncing/loading
      const prevent = vi.fn();
      expect(ctl.handleKeyDown({ key: "ArrowDown", preventDefault: prevent })).toBe(false);
      expect(ctl.handleKeyDown({ key: "ArrowUp", preventDefault: prevent })).toBe(false);

      await vi.advanceTimersByTimeAsync(QUICK_SEARCH_DEBOUNCE_MS);
      await Promise.all([p1, p2, p3]);
      expect(search).toHaveBeenCalledTimes(1);
      expect(search).toHaveBeenCalledWith("paged-attn", { limit: 8 });
      expect(ctl.getState().status).toBe("ready");
      expect(ctl.getState().items.map((x) => x.id)).toEqual(["hit-paged-attn", "hit-paged-attn-2"]);

      // Keyboard navigation works normally once settled
      expect(ctl.handleKeyDown({ key: "ArrowDown", preventDefault: prevent })).toBe(true);
      expect(ctl.getState().selectedIndex).toBe(1);

      // 2. Empty query resets instantaneously without waiting for debounce and cancels pending query
      const pendingBeforeClear = ctl.setQuery("rope");
      expect(ctl.getState().status).toBe("loading");
      await ctl.setQuery("");
      expect(ctl.getState()).toMatchObject({ query: "", status: "idle", items: [] });
      await vi.advanceTimersByTimeAsync(QUICK_SEARCH_DEBOUNCE_MS * 2);
      await pendingBeforeClear;
      expect(search).toHaveBeenCalledTimes(1);

      // 3. Stale in-flight response resolving during a newer keystroke's debounce window is suppressed
      const slowP = ctl.setQuery("slow");
      await vi.advanceTimersByTimeAsync(QUICK_SEARCH_DEBOUNCE_MS);
      expect(search).toHaveBeenCalledTimes(2);
      const newerP = ctl.setQuery("fresh");
      resolveSlow([
        { id: "stale", title: "Stale", summary: "Must not render", evidence: "I", score: 99, how: "exact" },
      ]);
      await slowP;
      expect(ctl.getState()).toMatchObject({ query: "fresh", status: "loading", items: [] });
      await vi.advanceTimersByTimeAsync(QUICK_SEARCH_DEBOUNCE_MS);
      await newerP;
      expect(ctl.getState().items.map((x) => x.id)).toEqual(["hit-fresh", "hit-fresh-2"]);

      // 4. Closing during debounce cancels the pending search
      const beforeCloseP = ctl.setQuery("cancelled");
      ctl.closeSearch({ restoreFocus: false });
      await vi.advanceTimersByTimeAsync(QUICK_SEARCH_DEBOUNCE_MS * 2);
      await beforeCloseP;
      expect(search).toHaveBeenCalledTimes(3);

      // 5. Pressing Enter during the 135ms debounce window flushes immediately and picks the top hit
      ctl.openSearch();
      const flushP = ctl.setQuery("paged-attn");
      expect(search).toHaveBeenCalledTimes(3);
      expect(ctl.handleKeyDown({ key: "Enter", preventDefault: prevent })).toBe(true);
      await flushP;
      expect(search).toHaveBeenCalledTimes(4);
      expect(navigated).toEqual(["hit-paged-attn"]);
      expect(ctl.getState().open).toBe(false);

      // 6. Pressing Enter AFTER the 135ms debounce fires while async search is still in-flight auto-opens top hit on resolve
      ctl.openSearch();
      const inFlightP = ctl.setQuery("slow");
      await vi.advanceTimersByTimeAsync(QUICK_SEARCH_DEBOUNCE_MS);
      expect(search).toHaveBeenCalledTimes(5);
      expect(ctl.getState().status).toBe("loading");
      expect(ctl.handleKeyDown({ key: "Enter", preventDefault: prevent })).toBe(true);
      resolveSlow([
        {
          id: "hit-slow-top",
          title: "Slow Top",
          summary: "Resolved after Enter",
          evidence: "C",
          score: 9,
          how: "exact",
        },
      ]);
      await inFlightP;
      expect(navigated).toEqual(["hit-paged-attn", "hit-slow-top"]);
      expect(ctl.getState().open).toBe(false);

      // 7. Queued Enter during in-flight async search is canceled cleanly on Escape / query change
      ctl.openSearch();
      const cancelEnterP = ctl.setQuery("slow");
      await vi.advanceTimersByTimeAsync(QUICK_SEARCH_DEBOUNCE_MS);
      expect(ctl.handleKeyDown({ key: "Enter", preventDefault: prevent })).toBe(true);
      expect(ctl.handleKeyDown({ key: "Escape", preventDefault: prevent })).toBe(true);
      resolveSlow([
        {
          id: "hit-must-not-open",
          title: "Canceled",
          summary: "Canceled on Escape",
          evidence: "C",
          score: 9,
          how: "exact",
        },
      ]);
      await cancelEnterP;
      expect(navigated).toEqual(["hit-paged-attn", "hit-slow-top"]);

      // 8. Enter selects navigated item on settled results
      ctl.openSearch();
      const navP = ctl.setQuery("paged-attn");
      await vi.advanceTimersByTimeAsync(QUICK_SEARCH_DEBOUNCE_MS);
      await navP;
      ctl.handleKeyDown({ key: "ArrowDown", preventDefault: prevent });
      expect(ctl.handleKeyDown({ key: "Enter", preventDefault: prevent })).toBe(true);
      expect(navigated).toEqual(["hit-paged-attn", "hit-slow-top", "hit-paged-attn-2"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("M1-WP2 静态依赖边界门禁：QuickSearch 与 WikiAskDock 及其轻量依赖不得静态引入 sim/modelspec、sim/doctor 或 sim/troubleshoot", () => {
    const repoRoot = process.cwd();
    const resolveRelativeModule = (fromFile: string, specifier: string): string | null => {
      if (!specifier.startsWith(".")) return null;
      const base = resolve(dirname(fromFile), specifier);
      for (const candidate of [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        resolve(base, "index.ts"),
        resolve(base, "index.tsx"),
      ]) {
        if (existsSync(candidate) && /\.(?:ts|tsx)$/.test(candidate)) return candidate;
      }
      return null;
    };

    const collectStaticRuntimeImports = (filePath: string): string[] => {
      const code = readFileSync(filePath, "utf8");
      const sf = ts.createSourceFile(filePath, code, ts.ScriptTarget.Latest, true);
      const specs: string[] = [];
      for (const stmt of sf.statements) {
        if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
          const clause = stmt.importClause;
          if (!clause) {
            specs.push(stmt.moduleSpecifier.text);
            continue;
          }
          if (clause.isTypeOnly) continue;
          const hasRuntimeDefault = Boolean(clause.name);
          const bindings = clause.namedBindings;
          const hasRuntimeNamed =
            bindings &&
            (ts.isNamespaceImport(bindings) ||
              (ts.isNamedImports(bindings) && bindings.elements.some((el) => !el.isTypeOnly)));
          if (hasRuntimeDefault || hasRuntimeNamed) {
            specs.push(stmt.moduleSpecifier.text);
          }
        } else if (
          ts.isExportDeclaration(stmt) &&
          stmt.moduleSpecifier &&
          ts.isStringLiteral(stmt.moduleSpecifier)
        ) {
          if (stmt.isTypeOnly) continue;
          if (
            stmt.exportClause &&
            ts.isNamedExports(stmt.exportClause) &&
            stmt.exportClause.elements.every((el) => el.isTypeOnly)
          ) {
            continue;
          }
          specs.push(stmt.moduleSpecifier.text);
        }
      }
      return specs;
    };

    const entryFiles = [
      resolve(repoRoot, "src/app/wiki/QuickSearch.tsx"),
      resolve(repoRoot, "src/app/wiki/WikiAskDock.tsx"),
      resolve(repoRoot, "src/app/tools/quickDoctorLink.ts"),
      resolve(repoRoot, "src/app/tools/workbenchHandoffStore.ts"),
      resolve(repoRoot, "src/app/model/presetModelMatcher.ts"),
      resolve(repoRoot, "src/app/model/quickSearchDeployHrefs.ts"),
      resolve(repoRoot, "src/sim/shared/diagnosticSanitizer.ts"),
      resolve(repoRoot, "src/sim/catalog/quickSearchCatalog.ts"),
    ];

    const visited = new Set<string>();
    const queue: Array<{ file: string; trail: string[] }> = entryFiles.map((file) => ({
      file,
      trail: [file.replace(repoRoot, "")],
    }));
    const forbiddenMatches: string[] = [];
    const forbiddenRe = /[\\/]src[\\/]sim[\\/](?:modelspec|doctor|troubleshoot)[\\/]/;

    while (queue.length > 0) {
      const current = queue.shift()!;
      if (visited.has(current.file)) continue;
      visited.add(current.file);
      for (const spec of collectStaticRuntimeImports(current.file)) {
        const target = resolveRelativeModule(current.file, spec);
        if (!target) continue;
        const nextTrail = [...current.trail, target.replace(repoRoot, "")];
        if (forbiddenRe.test(target)) {
          forbiddenMatches.push(nextTrail.join(" -> "));
          continue;
        }
        if (!visited.has(target)) {
          queue.push({ file: target, trail: nextTrail });
        }
      }
    }

    expect(forbiddenMatches).toEqual([]);
  });

  it("M1-WP2 预计算 3D 路由表与 buildHardwareDeployHrefFromCommand 保持 1:1 精确一致（2 预设 + TP 1..64）", () => {
    const stripHash = (href: string | null | undefined) => (href ? href.replace(/^#/, "") : null);

    expect(Object.keys(QUICK_PRESET_3D_HREFS).sort()).toEqual(["deepseek-v3-mla", "qwen3-32b"]);
    expect(getQuickPresetHardwareHref("qwen3-32b")).toBe(
      stripHash(buildHardwareDeployHrefFromCommand("vllm serve Qwen/Qwen3-32B -tp 2", { cardId: "a2-64g" })),
    );
    expect(getQuickPresetHardwareHref("deepseek-v3-mla")).toBe(
      stripHash(
        buildHardwareDeployHrefFromCommand(
          "vllm serve deepseek-ai/DeepSeek-V3 -tp 8 -pp 2 --enable-expert-parallel --quantization w8a8_dynamic",
          { cardId: "a3-die64g" },
        ),
      ),
    );

    expect(Object.keys(QUICK_TP_3D_HREFS)).toHaveLength(64);
    for (let tp = 1; tp <= 64; tp += 1) {
      const cardId = tp > 8 ? "a3-die64g" : "a2-64g";
      const expected = stripHash(
        buildHardwareDeployHrefFromCommand(`vllm serve Qwen/Qwen3-32B -tp ${tp}`, {
          cardId,
          allowBlocked: true,
        }),
      );
      expect(getQuickTpHardwareHref(tp), `tp=${tp}`).toBe(expected);
    }
  });

  it("M1-WP2 双 scope 异步 3D 补水：actions 与 all 作用域均在 vllm serve 查询下补出 action:hw3d-cmd 且防串单/保选区", async () => {
    const { createQuickSearchController } = QuickSearchModule;
    const cmd = "vllm serve Qwen/Qwen3-8B -tp 2";

    const ctl = createQuickSearchController({
      search: async () => [],
      getPages: () => [],
      onNavigate: () => {},
    });

    // 1. scope === "actions" 触发异步 3D 补水，并把 action:hw3d-cmd 插在 action:doctor-check-cmd 之后
    ctl.openSearch("", "actions");
    await ctl.setQuery(cmd);
    await vi.waitFor(() => {
      const ids = ctl.getState().items.map((item) => item.id);
      expect(ids).toContain("action:doctor-check-cmd");
      expect(ids).toContain("action:hw3d-cmd");
    });
    const actionsState = ctl.getState();
    const doctorIdx = actionsState.items.findIndex((i) => i.id === "action:doctor-check-cmd");
    const hwIdx = actionsState.items.findIndex((i) => i.id === "action:hw3d-cmd");
    expect(hwIdx).toBe(doctorIdx + 1);
    expect(actionsState.items[hwIdx]?.route).toMatch(
      /^\/hardware\?vendor=ascend&model=atlas-800t-a2&level=2&deploy=/,
    );

    // 2. scope === "all" 同样补出 action:hw3d-cmd 且切换 scope 后不串写
    ctl.setScope("all");
    await vi.waitFor(() => {
      const ids = ctl.getState().items.map((item) => item.id);
      expect(ids).toContain("action:doctor-check-cmd");
      expect(ids).toContain("action:hw3d-cmd");
    });

    ctl.setScope("knobs");
    expect(ctl.getState().scope).toBe("knobs");
    expect(ctl.getState().items.some((i) => i.id === "action:hw3d-cmd")).toBe(false);

    // 3. 含密钥命令在 actions scope 下保持脱敏且不泄露明文
    ctl.setScope("actions");
    await ctl.setQuery("vllm serve Qwen/Qwen3-8B -tp 2 --api-key SECRET");
    const secretDoctor = ctl.getState().items.find((i) => i.id === "action:doctor-check-cmd");
    expect(secretDoctor?.route).toContain("stage=deploy");
    expect(secretDoctor?.route).not.toContain("tab=doctor");
    expect(secretDoctor?.route).not.toContain("SECRET");
    ctl.closeSearch();
  });

  it("M1-WP2 quickDoctorLink 安全与边界校验与 buildDoctorShareLink 保持 1:1 一致", () => {
    // 1. 正常命令脱敏与参数编码与 buildDoctorShareLink 完全一致
    const rawCmd = "HF_TOKEN=hf_Secret999 vllm serve Qwen/Qwen3-32B --api-key TOPSECRET --host 10.2.3.4";
    const quickRes = buildQuickDoctorSingleShareRoute({
      hardwareFamily: "A2",
      version: "v0.34.0",
      modelHint: "auto",
      commandText: rawCmd,
    });
    const fullRes = buildDoctorShareLink({
      topology: "single",
      hardwareFamily: "A2",
      version: "v0.34.0",
      modelHint: "auto",
      commandText: rawCmd,
    });
    expect(quickRes.ok).toBe(true);
    expect(fullRes.ok).toBe(true);
    if (quickRes.ok && fullRes.ok) {
      expect(quickRes.params.toString()).toBe(fullRes.params.toString());
      expect(quickRes.redactionCount).toBe(fullRes.redactionCount);
      const decoded = decodeDoctorCommandParam(quickRes.params.get("cmd") ?? "");
      expect(decoded).not.toBeNull();
      expect(decoded).not.toContain("TOPSECRET");
      expect(decoded).not.toContain("hf_Secret999");
      expect(decoded).not.toContain("10.2.3.4");
    }

    // 2. 拒绝空白 / 仅 HTML 注释 / NUL / 孤立 UTF-16 代理项
    for (const invalidCmd of [
      "   ",
      "<!-- comment only -->",
      "vllm serve Qwen\0bad",
      "vllm serve \uD800bad",
    ]) {
      const res = buildQuickDoctorSingleShareRoute({
        hardwareFamily: "A2",
        version: "v0.34.0",
        modelHint: "auto",
        commandText: invalidCmd,
      });
      expect(res.ok, JSON.stringify(invalidCmd)).toBe(false);
    }

    // 3. 超过 MAX_DOCTOR_COMMAND_CHARS (8192) 与超过 MAX_WORKBENCH_SHARE_URL_CHARS (4096) 均显式拒绝不静默截断
    const overCmdRes = buildQuickDoctorSingleShareRoute({
      hardwareFamily: "A2",
      version: "v0.34.0",
      modelHint: "auto",
      commandText: `vllm serve Qwen/Qwen3-32B ${"a".repeat(MAX_DOCTOR_COMMAND_CHARS)}`,
    });
    expect(overCmdRes.ok).toBe(false);

    const overUrlRes = buildQuickDoctorSingleShareRoute({
      hardwareFamily: "A2",
      version: "v0.34.0",
      modelHint: "auto",
      commandText: `vllm serve Qwen/Qwen3-32B ${"b".repeat(MAX_WORKBENCH_SHARE_URL_CHARS)}`,
    });
    expect(overUrlRes.ok).toBe(false);
  });

  it("P2-WP2 渐进流式检索（50ms Grace Window）：合并快分片零抖动、慢分片保 selectedItemId、空 Tier-0 不闪空态，且打开即预热 Tier-0", async () => {
    const { createQuickSearchController, TIER0_COALESCING_GRACE_MS } = QuickSearchModule;
    vi.useFakeTimers();
    try {
      const preloadTier0 = vi.fn();
      let resolveFinal!: (hits: Hit[]) => void;

      const ctl = createQuickSearchController({
        search: async () => [],
        preloadTier0,
        searchProgressive: (_q, opts) =>
          new Promise<Hit[]>((resolve) => {
            resolveFinal = resolve;
            opts.onTier0({
              hits: [
                {
                  id: "p-a",
                  title: "Page A",
                  summary: "Tier-0 Hit A",
                  evidence: "C",
                  score: 10,
                  how: "keyword",
                },
                {
                  id: "p-b",
                  title: "Page B",
                  summary: "Tier-0 Hit B",
                  evidence: "C",
                  score: 8,
                  how: "keyword",
                },
              ],
              isComplete: false,
              pagesMeta: [
                { id: "p-a", type: "param" },
                { id: "p-b", type: "feature" },
                { id: "p-c", type: "concept" },
              ],
            });
          }),
        getPages: () => [],
        onNavigate: () => {},
      });

      ctl.openSearch();
      expect(preloadTier0).toHaveBeenCalledTimes(1);

      // 1. Slow shard (>50ms): Tier-0 renders after grace window, user moves selection to p-b,
      // then Tier-1 prepends p-c while keeping selectedIndex locked onto p-b!
      const slowP = ctl.setQuery("capture");
      expect(ctl.getState().status).toBe("loading");
      await vi.advanceTimersByTimeAsync(TIER0_COALESCING_GRACE_MS);
      expect(ctl.getState().status).toBe("ready");
      expect(ctl.getState().items.map((i) => `${i.id}:${i.typeLabel}`)).toEqual(["p-a:参数", "p-b:特性"]);

      ctl.handleKeyDown({ key: "ArrowDown", preventDefault: () => {} });
      expect(ctl.getState().items[ctl.getState().selectedIndex]?.id).toBe("p-b");

      resolveFinal([
        { id: "p-c", title: "Page C", summary: "Body Hit C", evidence: "C", score: 15, how: "keyword" },
        { id: "p-a", title: "Page A", summary: "Tier-0 Hit A", evidence: "C", score: 10, how: "keyword" },
        { id: "p-b", title: "Page B", summary: "Tier-0 Hit B", evidence: "C", score: 8, how: "keyword" },
      ]);
      await slowP;
      expect(ctl.getState().items.map((i) => i.id)).toEqual(["p-c", "p-a", "p-b"]);
      expect(ctl.getState().items[ctl.getState().selectedIndex]?.id).toBe("p-b");

      // 2. Empty incomplete Tier-0 stays in loading (zero fake empty-state flash)
      let resolveBodyOnly!: (hits: Hit[]) => void;
      const bodyOnlyCtl = createQuickSearchController({
        search: async () => [],
        searchProgressive: (_q, opts) =>
          new Promise<Hit[]>((resolve) => {
            resolveBodyOnly = resolve;
            opts.onTier0({ hits: [], isComplete: false, pagesMeta: [{ id: "ai-core", type: "concept" }] });
          }),
        getPages: () => [],
        onNavigate: () => {},
      });
      bodyOnlyCtl.openSearch();
      const bodyP = bodyOnlyCtl.setQuery("cumsum_group_list");
      await vi.advanceTimersByTimeAsync(TIER0_COALESCING_GRACE_MS * 2);
      expect(bodyOnlyCtl.getState().status).toBe("loading");
      resolveBodyOnly([
        {
          id: "ai-core",
          title: "AI Core",
          summary: "Body symbol hit",
          evidence: "C",
          score: 9,
          how: "keyword",
        },
      ]);
      await bodyP;
      expect(bodyOnlyCtl.getState().status).toBe("ready");
      expect(bodyOnlyCtl.getState().items.map((i) => i.id)).toEqual(["ai-core"]);
      ctl.closeSearch();
      bodyOnlyCtl.closeSearch();

      // 3. Tier-1 rejection after Tier-0 hits rendered must keep Tier-0 hits visible (never wipe to error)
      let rejectTier1!: (err: Error) => void;
      const resilientCtl = createQuickSearchController({
        search: async () => [],
        searchProgressive: (_q, opts) =>
          new Promise<Hit[]>((_resolve, reject) => {
            rejectTier1 = reject;
            opts.onTier0({
              hits: [
                {
                  id: "p-a",
                  title: "Page A",
                  summary: "Tier-0 Hit A",
                  evidence: "C",
                  score: 10,
                  how: "keyword",
                },
              ],
              isComplete: false,
              pagesMeta: [{ id: "p-a", type: "param" }],
            });
          }),
        getPages: () => [],
        onNavigate: () => {},
      });
      resilientCtl.openSearch();
      const failTier1P = resilientCtl.setQuery("kv");
      await vi.advanceTimersByTimeAsync(TIER0_COALESCING_GRACE_MS);
      expect(resilientCtl.getState().status).toBe("ready");
      expect(resilientCtl.getState().items.map((i) => i.id)).toEqual(["p-a"]);
      rejectTier1(new Error("tier1 shard failed"));
      await failTier1P;
      expect(resilientCtl.getState().status).toBe("ready");
      expect(resilientCtl.getState().items.map((i) => i.id)).toEqual(["p-a"]);
      resilientCtl.closeSearch();

      // 4. Stale query finishing must NOT clear newer query's pending Tier-0 grace timer
      let resolveStale!: (hits: Hit[]) => void;
      let resolveFresh!: (hits: Hit[]) => void;
      const raceCtl = createQuickSearchController({
        search: async () => [],
        searchProgressive: (q, opts) =>
          new Promise<Hit[]>((resolve) => {
            if (q === "stale") {
              resolveStale = resolve;
            } else {
              resolveFresh = resolve;
              opts.onTier0({
                hits: [
                  {
                    id: "fresh-hit",
                    title: "Fresh Hit",
                    summary: "Tier-0 fresh",
                    evidence: "C",
                    score: 10,
                    how: "keyword",
                  },
                ],
                isComplete: false,
                pagesMeta: [{ id: "fresh-hit", type: "concept" }],
              });
            }
          }),
        getPages: () => [],
        onNavigate: () => {},
      });
      raceCtl.openSearch();
      const staleQ = raceCtl.setQuery("stale");
      const freshQ = raceCtl.setQuery("fresh");
      // Stale query resolves BEFORE fresh's 50ms grace timer fires
      resolveStale([]);
      await staleQ;
      // Advancing grace window must still render fresh's Tier-0 hit!
      await vi.advanceTimersByTimeAsync(TIER0_COALESCING_GRACE_MS);
      expect(raceCtl.getState().status).toBe("ready");
      expect(raceCtl.getState().items.map((i) => i.id)).toEqual(["fresh-hit"]);
      resolveFresh([
        {
          id: "fresh-hit",
          title: "Fresh Hit",
          summary: "Tier-1 fresh",
          evidence: "C",
          score: 12,
          how: "keyword",
        },
      ]);
      await freshQ;
      raceCtl.closeSearch();
    } finally {
      vi.useRealTimers();
    }
  });

  it("P2-03: QuickSearch 错误码解释严格对齐正式知识库（EI0002 / EI0006 / 107030）、无固定 Rank 3 演练假设且同目标 URL 去重", () => {
    const { matchQuickSearchActionItems, matchFaultSignatures, FAULT_SIGNATURE_CATALOG } = QuickSearchModule;

    // 1. EI0002 Notify wait execute timeout -> 命中 EI0002 执行期 Notify 等待超时，绝不误命中 EI0006 或解释为建链超时
    const ei0002Actions = matchQuickSearchActionItems("EI0002 Notify wait execute timeout");
    expect(ei0002Actions).toHaveLength(1);
    expect(ei0002Actions[0]).toMatchObject({
      id: "action:fault-ei0002",
      type: "concept",
      typeLabel: "概念",
      route: "/wiki/inference-troubleshooting",
    });
    expect(ei0002Actions[0]?.title).toContain("EI0002");
    expect(ei0002Actions[0]?.title).toContain("执行期 Notify 等待超时");
    expect(ei0002Actions[0]?.summary).not.toContain("建链");

    // 2. EI0006 -> 建链期 Socket 等待超时，跳往 /wiki/cann-hccl
    const ei0006Actions = matchQuickSearchActionItems("EI0006");
    expect(ei0006Actions).toHaveLength(1);
    expect(ei0006Actions[0]).toMatchObject({
      id: "action:fault-ei0006",
      type: "concept",
      typeLabel: "概念",
      route: "/wiki/cann-hccl",
    });
    expect(ei0006Actions[0]?.title).toContain("EI0006");
    expect(ei0006Actions[0]?.title).toContain("建链期 Socket 等待超时");

    // 3. HCCL EI0002 -> 精确错误码优先于泛关键词，且相同目标 URL 自动去重（不重复返回两条 /wiki/inference-troubleshooting）
    const hcclEi0002Actions = matchQuickSearchActionItems("HCCL EI0002");
    expect(hcclEi0002Actions[0]?.id).toBe("action:fault-ei0002");
    const routes = hcclEi0002Actions.map((item) => item.route);
    expect(new Set(routes).size).toBe(routes.length);

    // 4. 107030 -> CAPTURE_MODE_NOT_SUPPORT（绝不误标为 HBM OOM），跳往 /wiki/acl-graph
    const actions107030 = matchQuickSearchActionItems("107030");
    expect(actions107030).toHaveLength(1);
    expect(actions107030[0]).toMatchObject({
      id: "action:fault-107030",
      type: "feature",
      typeLabel: "特性",
      route: "/wiki/acl-graph",
    });
    expect(actions107030[0]?.title).toContain("CAPTURE_MODE_NOT_SUPPORT");
    expect(actions107030[0]?.title).not.toMatch(/HBM Out of Memory/i);

    const fault107030 = matchFaultSignatures("107030")[0];
    expect(fault107030).toMatchObject({
      id: "fault:107030",
      type: "fault",
      typeLabel: "107030",
      meta: "ACLGRAPH",
      route: "/wiki/acl-graph",
    });
    expect(fault107030?.title).toContain("CAPTURE_MODE_NOT_SUPPORT");
    expect(fault107030?.title).not.toMatch(/HBM Out of Memory/i);

    // 5. 故障签名目录中 EI0002 / EI0006 对齐权威定义，且不含写死“Ranks 0/1/2 等待已崩溃的 Rank 3”演练假设
    const specEi0002 = FAULT_SIGNATURE_CATALOG.find((s) => s.code === "EI0002");
    expect(specEi0002?.title).toContain("执行期 Notify 等待超时");
    expect(specEi0002?.summary).not.toMatch(/Ranks?\s*0\/1\/2|Rank\s*3/);
    expect(specEi0002?.route).toBe("/wiki/inference-troubleshooting");

    const specEi0006 = FAULT_SIGNATURE_CATALOG.find((s) => s.code === "EI0006");
    expect(specEi0006?.title).toContain("建链期 Socket 等待超时");
    expect(specEi0006?.route).toBe("/wiki/cann-hccl");
  });

  it("P2-03 回归：接入全库索引及合并去重时，精确错误码动作优先于普通 Wiki 命中并保留精确解释", async () => {
    const { createQuickSearchController } = QuickSearchModule;
    const { getReaderState, retrieve } = await import("../../content/wiki/index");

    // 1. 全库分片索引下搜 EI0006：首条必须是专用 action:fault-ei0006（/wiki/cann-hccl），不重复出现普通 cann-hccl，按 Enter 进入 /wiki/cann-hccl
    const navigatedReal: string[] = [];
    const realCtl = createQuickSearchController({
      search: (q, opts) => retrieve(q, opts),
      getPages: () => getReaderState().pages,
      onNavigate: (target) => navigatedReal.push(target),
    });
    realCtl.openSearch();
    await realCtl.setQuery("EI0006");
    const realItems = realCtl.getState().items;
    expect(realItems[0]).toMatchObject({
      id: "action:fault-ei0006",
      type: "concept",
      typeLabel: "概念",
      route: "/wiki/cann-hccl",
    });
    expect(realItems[0]?.title).toContain("EI0006");
    expect(realItems[0]?.title).toContain("建链期 Socket 等待超时");
    // 同目标 /wiki/cann-hccl 去重后只保留精确错误码动作，不再额外重复一条普通 cann-hccl 命中
    expect(
      realItems.filter((item) => item.id === "cann-hccl" || item.route === "/wiki/cann-hccl"),
    ).toHaveLength(1);
    expect(realCtl.handleKeyDown({ key: "Enter", preventDefault: () => {} })).toBe(true);
    expect(navigatedReal).toEqual(["/wiki/cann-hccl"]);

    // 2. 合并列表场景：当普通 Wiki 命中含 exact 排障总纲 + cann-hccl 时，精确错误码动作仍排首并去重同目标路由
    const navigatedMerged: string[] = [];
    const mergedCtl = createQuickSearchController({
      search: async (q) => {
        if (q === "EI0006") {
          return [
            {
              id: "inference-troubleshooting",
              title: "推理排障总纲",
              summary: "包含多种报错索引。",
              evidence: "C",
              score: 20,
              how: "exact",
            },
            {
              id: "cann-hccl",
              title: "CANN HCCL 集合通信",
              summary: "集合通信机制。",
              evidence: "C",
              score: 12,
              how: "keyword",
            },
          ];
        }
        if (q === "161002") {
          return [
            {
              id: "inference-troubleshooting",
              title: "推理排障总纲",
              summary: "包含 161002 报错速查。",
              evidence: "C",
              score: 15,
              how: "exact",
            },
          ];
        }
        return [];
      },
      getPages: () => [
        { id: "inference-troubleshooting", type: "concept" },
        { id: "cann-hccl", type: "concept" },
      ],
      onNavigate: (target) => navigatedMerged.push(target),
    });

    mergedCtl.openSearch();
    await mergedCtl.setQuery("EI0006");
    expect(mergedCtl.getState().items.map((x) => x.id)).toEqual([
      "action:fault-ei0006",
      "inference-troubleshooting",
    ]);
    expect(mergedCtl.handleKeyDown({ key: "Enter", preventDefault: () => {} })).toBe(true);
    expect(navigatedMerged).toEqual(["/wiki/cann-hccl"]);

    // 3. 故障签名目录精确码（如 161002）同样优先于普通 Wiki 命中
    mergedCtl.openSearch();
    await mergedCtl.setQuery("161002");
    expect(mergedCtl.getState().items[0]).toMatchObject({
      id: "fault:161002",
      type: "fault",
      route: "/tools?stage=deploy",
    });
    expect(mergedCtl.getState().items.map((x) => x.id)).toEqual([
      "fault:161002",
      "inference-troubleshooting",
    ]);
  });

  it("A1.4 & A2.1: GLM 288 选 8 文案、慢分片未移光标回顶、离线文章优先于问答、超长命令走内存 handoff", async () => {
    vi.useFakeTimers();
    try {
      const { createQuickSearchController, matchQuickSearchActionItems, TIER0_COALESCING_GRACE_MS } =
        QuickSearchModule;
      const { workbenchHandoffStore } = await import("../tools/workbenchHandoffStore");

      // 1. Curated GLM-5.3-Flash blurb uses accurate 288 选 8
      const idleCtl = createQuickSearchController({
        search: async () => [],
        getPages: () => [],
        onNavigate: () => {},
      });
      idleCtl.openSearch("", "articles");
      const glmCurated = idleCtl.getState().items.find((i) => i.id === "glm-5-3-flash");
      expect(glmCurated?.summary).toContain("288 选 8");
      expect(glmCurated?.summary).not.toContain("128 选 8");
      idleCtl.closeSearch();

      // 2. Slow shard (>50ms) when user has NOT moved cursor resets default highlight to final #1 (index 0)
      let resolveFinal!: (hits: Hit[]) => void;
      const slowCtl = createQuickSearchController({
        search: async () => [],
        searchProgressive: (_q, opts) =>
          new Promise<Hit[]>((resolve) => {
            resolveFinal = resolve;
            opts.onTier0({
              hits: [
                { id: "p-a", title: "Page A", summary: "Tier-0", evidence: "C", score: 10, how: "keyword" },
              ],
              isComplete: false,
              pagesMeta: [
                { id: "p-a", type: "concept" },
                { id: "p-top", type: "concept" },
              ],
            });
          }),
        getPages: () => [],
        onNavigate: () => {},
      });
      slowCtl.openSearch();
      const pending = slowCtl.setQuery("capture");
      await vi.advanceTimersByTimeAsync(TIER0_COALESCING_GRACE_MS);
      expect(slowCtl.getState().items[0]?.id).toBe("p-a");
      expect(slowCtl.getState().selectedIndex).toBe(0);
      resolveFinal([
        { id: "p-top", title: "Top Match", summary: "Final #1", evidence: "C", score: 25, how: "keyword" },
        { id: "p-a", title: "Page A", summary: "Tier-0", evidence: "C", score: 10, how: "keyword" },
      ]);
      await pending;
      expect(slowCtl.getState().items[0]?.id).toBe("p-top");
      expect(slowCtl.getState().selectedIndex).toBe(0);
      slowCtl.closeSearch();

      // 3. Offline mode prioritizes matched article hits above Q&A even for conversational queries
      const offlineCtl = createQuickSearchController({
        search: async () => [
          { id: "acl-graph", title: "ACLGraph", summary: "静态图", evidence: "C", score: 15, how: "keyword" },
        ],
        getPages: () => [{ id: "acl-graph", type: "feature" }],
        onNavigate: () => {},
        onAskAssistant: () => {},
        getBackendAvailable: () => "offline",
      });
      offlineCtl.openSearch();
      await offlineCtl.setQuery("为什么开 full graph 会 OOM？");
      expect(offlineCtl.getState().items[0]?.id).toBe("acl-graph");
      expect(offlineCtl.getState().items.at(-1)?.id).toBe("action:ask-assistant");
      offlineCtl.closeSearch();

      // 4. Oversized vllm serve command falls back to workbenchHandoffStore instead of dropping the command
      workbenchHandoffStore.consumeDoctor();
      const longCmd = `vllm serve Qwen/Qwen3-8B ${"--env-note x ".repeat(260)}`;
      const actions = matchQuickSearchActionItems(longCmd);
      expect(actions[0]?.commandAction?.kind).toBe("doctor-handoff");
      const navigated: string[] = [];
      const handoffCtl = createQuickSearchController({
        search: async () => [],
        getPages: () => [],
        onNavigate: (target) => navigated.push(target),
      });
      handoffCtl.openSearch();
      await handoffCtl.setQuery(longCmd);
      handoffCtl.pickItem(0);
      expect(navigated[0]).toMatch(/^\/tools\?stage=deploy&handoffSeq=\d+&hw=A2&ver=v0\.34\.0$/);
      const seq = Number(new URLSearchParams(navigated[0]!.split("?")[1]).get("handoffSeq"));
      expect(workbenchHandoffStore.consumeDoctor(seq)?.commandText).toContain("vllm serve Qwen/Qwen3-8B");

      // 5. #32-7a: Exact title/ID article hits stay Row 0 even when title contains conversational trigger words
      const exactTitleCtl = createQuickSearchController({
        search: async () => [
          {
            id: "data-parallel",
            title: "数据并行：多张卡怎么一起接请求",
            summary: "DP 多实例组并行机制",
            evidence: "C",
            score: 100,
            how: "exact",
          },
        ],
        getPages: () => [{ id: "data-parallel", type: "concept" }],
        onNavigate: () => {},
        onAskAssistant: () => {},
        getBackendAvailable: () => "online",
      });
      exactTitleCtl.openSearch();
      await exactTitleCtl.setQuery("数据并行：多张卡怎么一起接请求");
      expect(exactTitleCtl.getState().items[0]?.id).toBe("data-parallel");
      expect(exactTitleCtl.getState().items.at(-1)?.id).toBe("action:ask-assistant");
      exactTitleCtl.closeSearch();

      // 6. #32-7b: Pressing Enter after 50ms Tier-0 paint while shards are pending waits and commits final #1 when cursor didn't move
      let resolvePendingShard!: (hits: Hit[]) => void;
      const enterNav: string[] = [];
      const shardEnterCtl = createQuickSearchController({
        search: async () => [],
        searchProgressive: (_q, opts) =>
          new Promise<Hit[]>((resolve) => {
            resolvePendingShard = resolve;
            opts.onTier0({
              hits: [
                { id: "p-a", title: "Page A", summary: "Tier-0", evidence: "C", score: 10, how: "keyword" },
              ],
              isComplete: false,
              pagesMeta: [
                { id: "p-a", type: "concept" },
                { id: "p-top", type: "concept" },
              ],
            });
          }),
        getPages: () => [],
        onNavigate: (target) => enterNav.push(target),
      });
      shardEnterCtl.openSearch();
      const enterSearchP = shardEnterCtl.setQuery("capture");
      await vi.advanceTimersByTimeAsync(TIER0_COALESCING_GRACE_MS);
      expect(shardEnterCtl.getState().items[0]?.id).toBe("p-a");
      expect(shardEnterCtl.handleKeyDown({ key: "Enter", preventDefault: () => {} })).toBe(true);
      expect(enterNav).toEqual([]);
      resolvePendingShard([
        { id: "p-top", title: "Top Match", summary: "Final #1", evidence: "C", score: 25, how: "keyword" },
        { id: "p-a", title: "Page A", summary: "Tier-0", evidence: "C", score: 10, how: "keyword" },
      ]);
      await enterSearchP;
      expect(enterNav).toEqual(["p-top"]);
      shardEnterCtl.closeSearch();

      // 7. #32-7c & #39-1: vllm serve command with use_fused_overlap infers A3 on action items AND intent:doctor preview card (short + oversized)
      const a3ShortCmd = `vllm serve Qwen/Qwen3-32B --additional-config '{"use_fused_overlap":true}'`;
      const a3ShortActions = matchQuickSearchActionItems(a3ShortCmd);
      expect(a3ShortActions[0]?.route).toContain("hw=A3");
      const a3ShortIntent = QuickSearchModule.detectOmniboxIntent(a3ShortCmd);
      expect(a3ShortIntent?.id).toBe("intent:doctor");
      expect(a3ShortIntent?.route).toContain("hw=A3");

      const a3LongCmd = `vllm serve Qwen/Qwen3-32B --additional-config '{"use_fused_overlap":true}' ${"--env-note x ".repeat(320)}`;
      const a3LongActions = matchQuickSearchActionItems(a3LongCmd);
      expect(a3LongActions[0]?.commandAction).toMatchObject({
        kind: "doctor-handoff",
        hardwareFamily: "A3",
      });
      const a3LongIntent = QuickSearchModule.detectOmniboxIntent(a3LongCmd);
      expect(a3LongIntent?.commandAction).toMatchObject({
        kind: "doctor-handoff",
        hardwareFamily: "A3",
      });

      // 8. #32-7a full-corpus gate: all real wiki pages rank #1 by exact title in online QuickSearch controller
      // + P3-2 atomic `{ seq, inWorkshop }` capture survives intermediate non-Shift keys during async search
      let resolveWorkshopAsync!: (hits: Hit[]) => void;
      const workshopNavs: Array<{ target: string; locateInWorkshop?: boolean }> = [];
      const workshopCtl = createQuickSearchController({
        debounceMs: 50,
        search: () =>
          new Promise<Hit[]>((resolve) => {
            resolveWorkshopAsync = resolve;
          }),
        getPages: () => [{ id: "paged-attention", type: "concept" }],
        onNavigate: (target, meta) =>
          workshopNavs.push({
            target,
            ...(meta?.locateInWorkshop !== undefined ? { locateInWorkshop: meta.locateInWorkshop } : {}),
          }),
      });
      workshopCtl.openSearch();
      const pendingWorkshopQuery = workshopCtl.setQuery("paged-attention");
      // Press Shift+Enter while query is still debounced, then fire a non-Shift key before search resolves:
      workshopCtl.handleKeyDown({ key: "Enter", shiftKey: true, preventDefault: () => {} });
      workshopCtl.handleKeyDown({ key: "Shift", shiftKey: false, preventDefault: () => {} });
      resolveWorkshopAsync([
        {
          id: "paged-attention",
          title: "PagedAttention",
          summary: "块表寻址",
          evidence: "C",
          score: 100,
          how: "exact",
        },
      ]);
      await pendingWorkshopQuery;
      expect(workshopNavs).toEqual([{ target: "paged-attention", locateInWorkshop: true }]);
      workshopCtl.closeSearch();

      const { getReaderState, retrieve } = await import("../../content/wiki/index");
      const allPages = getReaderState().pages;
      expect(allPages.filter((page) => page.type !== "param")).toHaveLength(159);
      const corpusCtl = createQuickSearchController({
        search: (q, opts) => retrieve(q, opts),
        getPages: () => allPages,
        onNavigate: () => {},
        onAskAssistant: () => {},
        getBackendAvailable: () => "online",
      });
      corpusCtl.openSearch();
      const missed: Array<{ id: string; title: string; topId: string | undefined }> = [];
      for (const page of allPages) {
        await corpusCtl.setQuery(page.title);
        const topId = corpusCtl.getState().items[0]?.id;
        if (topId !== page.id) {
          missed.push({ id: page.id, title: page.title, topId });
        }
      }
      expect(missed).toEqual([]);
      corpusCtl.closeSearch();
    } finally {
      vi.useRealTimers();
    }
  });

  it("WZ4 P2-07: CLI omnibox Workbench handoff resolves main-only params (npu_op_timeout_seconds, shared_engram.endpoints) to ver=main", async () => {
    const {
      createQuickSearchController,
      detectOmniboxIntent,
      matchQuickSearchActionItems,
      preloadYamlAstRedactor,
      resetYamlAstRedactorForTest,
      resolveQuickSearchCommandVersion,
    } = QuickSearchModule;

    expect(
      resolveQuickSearchCommandVersion(
        `vllm serve Qwen/Qwen3-8B --additional-config '{"npu_op_timeout_seconds": 120}'`,
      ),
    ).toBe("main");
    expect(
      resolveQuickSearchCommandVersion(
        `vllm serve Qwen/Qwen3-8B --additional-config '{"shared_engram":{"endpoints":["127.0.0.1:9000"]}}'`,
      ),
    ).toBe("main");
    expect(
      resolveQuickSearchCommandVersion(
        `vllm serve Qwen/Qwen3-8B --additional-config '{"kv_trace":{"enabled":true}}'`,
      ),
    ).toBe("v0.34.0");
    expect(
      resolveQuickSearchCommandVersion(
        `vllm serve Qwen/Qwen3-30B-A3B --additional-config '{"enable_fused_mc2": 3}'`,
      ),
    ).toBe("v0.34.0");

    // 1. matchQuickSearchActionItems & detectOmniboxIntent route npu_op_timeout_seconds with ver=main
    const mainCmd = `vllm serve Qwen/Qwen3-8B --additional-config '{"npu_op_timeout_seconds": 120}'`;
    const mainActions = matchQuickSearchActionItems(mainCmd);
    expect(mainActions[0]?.id).toBe("action:doctor-check-cmd");
    expect(new URLSearchParams(mainActions[0]!.route!.split("?")[1] ?? "").get("ver")).toBe("main");

    const mainIntent = detectOmniboxIntent(mainCmd);
    expect(mainIntent?.kind).toBe("doctor");
    expect(new URLSearchParams(mainIntent!.route.split("?")[1] ?? "").get("ver")).toBe("main");

    // Bare --additional-config with npu_op_timeout_seconds also triggers doctor intent with ver=main
    const bareAddCfgIntent = detectOmniboxIntent(`--additional-config '{"npu_op_timeout_seconds": 90}'`);
    expect(bareAddCfgIntent?.kind).toBe("doctor");
    expect(new URLSearchParams(bareAddCfgIntent!.route.split("?")[1] ?? "").get("ver")).toBe("main");

    // 2. Baseline v0.34.0 commands continue routing with ver=v0.34.0
    const v034Cmd = `vllm serve Qwen/Qwen3-8B --additional-config '{"kv_trace":{"enabled":true}}'`;
    const v034Actions = matchQuickSearchActionItems(v034Cmd);
    expect(new URLSearchParams(v034Actions[0]!.route!.split("?")[1] ?? "").get("ver")).toBe("v0.34.0");

    // 3. Multi-line / pending-AST doctor handoff preserves ver=main after async AST redaction
    resetYamlAstRedactorForTest();
    const navigated: string[] = [];
    const ctl = createQuickSearchController({
      search: async () => [],
      getPages: () => [],
      onNavigate: (route) => navigated.push(route),
    });
    const multilineMainCmd = `vllm serve Qwen/Qwen3-8B \\\n  --api-key SECRET \\\n  --additional-config '{"npu_op_timeout_seconds": 120}'`;
    ctl.openSearch(multilineMainCmd);
    await preloadYamlAstRedactor();
    await new Promise((r) => setTimeout(r, 20));
    const docIdx = ctl.getState().items.findIndex((it) => it.id === "action:doctor-check-cmd");
    expect(docIdx).toBeGreaterThanOrEqual(0);
    ctl.pickItem(docIdx);
    expect(navigated.length).toBe(1);
    expect(new URLSearchParams(navigated[0]!.split("?")[1] ?? "").get("ver")).toBe("main");
    expect(navigated[0]).not.toContain("SECRET");
    ctl.dispose();

    // 4. Dotted `--additional-config.<path>` overrides earlier `--additional-config '{...}'` JSON (matching cliParser.ts)
    const dottedOverrideCmd = `vllm serve Qwen/Qwen3-8B --additional-config '{"kv_trace":{"enabled":true}}' --additional-config.npu_op_timeout_seconds 120`;
    expect(resolveQuickSearchCommandVersion(dottedOverrideCmd)).toBe("main");
    const dottedOverrideIntent = detectOmniboxIntent(dottedOverrideCmd);
    expect(new URLSearchParams(dottedOverrideIntent!.route.split("?")[1] ?? "").get("ver")).toBe("main");
    const dottedOverrideActions = matchQuickSearchActionItems(dottedOverrideCmd);
    expect(new URLSearchParams(dottedOverrideActions[0]!.route!.split("?")[1] ?? "").get("ver")).toBe("main");

    // Multiple `--additional-config` JSON flags keep only the last object
    const multiJsonOverrideCmd = `vllm serve Qwen/Qwen3-8B --additional-config '{"kv_trace":{"enabled":true}}' --additional-config '{"npu_op_timeout_seconds": 120}'`;
    expect(resolveQuickSearchCommandVersion(multiJsonOverrideCmd)).toBe("main");

    // 5. Delayed intent-card AST redaction never navigates with a stale command after close + reopen
    let resolveDelayedAst!: (mod: {
      sanitizeDiagnosticText: (raw: string) => { sanitized: string; redactionCount: number };
    }) => void;
    resetYamlAstRedactorForTest(
      () =>
        new Promise((resolve) => {
          resolveDelayedAst = resolve;
        }),
    );
    const raceNavs: string[] = [];
    const raceCtl = createQuickSearchController({
      search: async () => [],
      getPages: () => [],
      onNavigate: (route) => raceNavs.push(route),
    });
    const staleIntentCmd = `vllm serve Qwen/Qwen3-8B --additional-config '{"npu_op_timeout_seconds": 120}'\napi_key: SECRET`;
    raceCtl.openSearch(staleIntentCmd);
    const staleCard = detectOmniboxIntent(staleIntentCmd);
    expect(staleCard?.commandAction?.kind).toBe("doctor-handoff");
    raceCtl.pickIntent(staleCard!);

    // Close and reopen QuickSearch with a release-only command before AST redactor finishes
    raceCtl.closeSearch();
    const freshCmd = `vllm serve Qwen/Qwen3-8B --additional-config '{"kv_trace":{"enabled":true}}'`;
    raceCtl.openSearch(freshCmd);

    resolveDelayedAst({
      sanitizeDiagnosticText: (raw) => ({
        sanitized: raw.replace("SECRET", "[REDACTED]"),
        redactionCount: 1,
      }),
    });
    await new Promise((r) => setTimeout(r, 20));

    // Stale intent-card redaction must NOT navigate or close the new QuickSearch session
    expect(raceNavs).toEqual([]);
    expect(raceCtl.getState().open).toBe(true);
    expect(raceCtl.getState().query).toBe(freshCmd);
    raceCtl.dispose();
    resetYamlAstRedactorForTest();
  });
});
