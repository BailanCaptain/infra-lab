import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown, { type Components } from "react-markdown";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { compileMarkdown } from "../../../scripts/wiki/compile-markdown";
import { createWikiRehypePlugins, WIKI_REMARK_PLUGINS } from "../../content/wiki/markdown";
import type { CompiledNode, RegistryEntry } from "../../content/wiki/schema";
import {
  CompiledHastView,
  createWikiMarkdownComponents,
  DiagramEvidenceContext,
  DiagramPageContext,
  DiagramSnapshot,
  extractSingleVllmServeFenceCommand,
  parseInlineStyle,
  sanitizeHastUrl,
} from "./CompiledHastView";

function deepFreeze<T>(obj: T): T {
  if (obj && typeof obj === "object") {
    Object.freeze(obj);
    for (const val of Object.values(obj as Record<string, unknown>)) {
      deepFreeze(val);
    }
  }
  return obj;
}

const samplePage: RegistryEntry = {
  id: "quantization",
  title: "量化基础",
  type: "concept",
  origin: "seed",
  summary: "量化基础测试页",
  aliases: [],
  chapters: ["06"],
  order: 500,
  prerequisites: [],
  sources: [
    "vllm-ascend@95f18abc:src/quant.py#L10-L11",
    "unlisted-repo@12345678:src/custom.py#L1-L2",
    "https://docs.vllm.ai/en/latest/quantization.html",
  ],
  verified: [],
  evidence: "C",
  relations: [],
  related: [],
  contradicts: [],
  updated: "2026-11-24",
  file: "concepts/quantization.md",
  backlinks: [],
  legacyAnchors: {
    "old-section-anchor": "公式与源码核验-c1",
  },
};

describe("CompiledHastView direct HAST renderer", () => {
  it("与原 ReactMarkdown 管线的 renderToStaticMarkup HTML 输出 100% 字节级一致，且对只读冻结树零修改", () => {
    const markdown = [
      "## 公式与源码核验 [C1]",
      "",
      "正文含未知仓库角标 [C2]、外链角标 [S3] 与无编号角标 [D]，以及专名 GLM-5.3-Flash。",
      "",
      "超长标识符插 `<wbr>`：`vllm_ascend/worker/model_runner_v1_with_extra_long_identifier_name.py#L120-L188`。",
      "",
      '链接与图片：[相对知识页](../params/size-40a1c2ca47b8.md#锚点)、[显式标题相对页](../concepts/kv-cache.md "KV 缓存说明")、[页内锚点](#公式与源码核验)、[外链](https://example.com/doc "外部参考文档")、![示意图](./img/arch.png)。',
      "",
      "正文脚注引用[^1]。",
      "",
      "[^1]: 脚注详细解释内容。",
      "",
      "行内公式 $y = \\mathrm{RMSNorm}(x) \\cdot W_q$ 与复杂块级公式（含 `<svg>` 根号、内联 `style`、MathML 属性）：",
      "",
      "$$",
      "\\mathrm{Attention}(Q, K, V) = \\mathrm{softmax}\\left(\\frac{QK^\\top}{\\sqrt{d_k}}\\right)V + \\sum_{i=1}^{N} \\sqrt[3]{x_i^2 + 1}",
      "$$",
      "",
      "| 阶段 | 对齐数值 | 说明 |",
      "| :--- | ---: | :---: |",
      "| Prefill | 1024 | 吞吐优先 |",
      "| Decode | 32 | 时延敏感 |",
      "",
      "```text",
      "张量快照 → [B, S, H]  汉字等宽",
      "```",
      "",
      "```calc",
      "title: 显存估算",
      "权重显存 = 14 * 2 = 28 GB",
      "KV 预算 = 64 - 28 = 36 GB",
      "```",
      "",
      "```wiki-tool",
      "tool: formula-ruler",
      "mode: kv-token-bytes",
      "model: qwen3-8b",
      "```",
      "",
      "```python",
      "def quantize(x):",
      "    return x",
      "```",
      "",
      "- [x] 已完成",
      "- [ ] 未完成",
      "",
      "内联 HTML：<br> 保持转义文本。",
      "",
      "## 对照源码",
      "",
      "折叠详情区 [C1]，源码传统脚注[^2]。",
      "",
      "[^2]: 源码区保留传统脚注。",
    ].join("\n");

    const compiled = deepFreeze(compileMarkdown(markdown, samplePage.legacyAnchors) as CompiledNode);
    const diagrams = new Map<string, string>();

    const wrapProviders = (child: React.ReactElement) =>
      createElement(
        MemoryRouter,
        null,
        createElement(
          DiagramPageContext.Provider,
          { value: samplePage.id },
          createElement(
            DiagramEvidenceContext.Provider,
            { value: undefined },
            createElement(DiagramSnapshot.Provider, { value: diagrams }, child),
          ),
        ),
      );

    const directHtml = renderToStaticMarkup(
      wrapProviders(
        createElement(CompiledHastView, {
          root: compiled,
          page: samplePage,
        }),
      ),
    );

    const legacyHtml = renderToStaticMarkup(
      wrapProviders(
        createElement(
          ReactMarkdown,
          {
            remarkPlugins: WIKI_REMARK_PLUGINS,
            rehypePlugins: createWikiRehypePlugins(samplePage.legacyAnchors),
            components: createWikiMarkdownComponents(samplePage) as Components,
          },
          markdown,
        ),
      ),
    );

    expect(directHtml).toBe(legacyHtml);
    expect(directHtml).toContain('class="katex-html"');
    expect(directHtml).toContain("<svg");
    expect(directHtml).toContain("viewBox=");
    expect(directHtml).toContain("preserveAspectRatio=");
    expect(directHtml).toContain('class="wiki-mark-link"');
    expect(directHtml).toContain('class="wiki-mark-btn"');
    expect(directHtml).toContain('class="wiki-table-scroll"');
    expect(directHtml).toContain('data-testid="wiki-tool-formula-ruler"');
    expect(directHtml).toContain('data-testid="wiki-source-check"');
    expect(directHtml).toContain('id="old-section-anchor"');
    expect(directHtml).toContain('id="user-content-fnref-1"');
    expect(directHtml).toContain('class="wiki-sidenote-row"');
    expect(directHtml).toContain('id="sidenote-1"');
    expect(directHtml).toContain('data-sidenote-id="1"');
    expect(directHtml).toContain('id="user-content-fnref-2"');
    expect(directHtml).toContain("data-footnote-ref");
    expect(directHtml).toContain('aria-describedby="footnote-label"');
    expect(directHtml).toContain("data-footnote-backref");
    expect(directHtml).toContain("#user-content-fnref-2");
    expect(directHtml).toContain('title="外部参考文档"');
    expect(directHtml).toContain('title="KV 缓存说明"');
  });

  it("严格拦截 javascript:/data:/vbscript: 危险协议并放行安全协议与相对路径", () => {
    expect(sanitizeHastUrl("https://example.com/a")).toBe("https://example.com/a");
    expect(sanitizeHastUrl("http://example.com/a")).toBe("http://example.com/a");
    expect(sanitizeHastUrl("mailto:user@example.com")).toBe("mailto:user@example.com");
    expect(sanitizeHastUrl("tel:+8610000")).toBe("tel:+8610000");
    expect(sanitizeHastUrl("/wiki/kv-cache")).toBe("/wiki/kv-cache");
    expect(sanitizeHastUrl("./wiki-raw/sha256-a.html?x=1:2")).toBe("./wiki-raw/sha256-a.html?x=1:2");
    expect(sanitizeHastUrl("../concepts/a.md#sec:1")).toBe("../concepts/a.md#sec:1");
    expect(sanitizeHastUrl("#anchor:colon")).toBe("#anchor:colon");

    expect(sanitizeHastUrl("javascript:alert(1)")).toBe("");
    expect(sanitizeHastUrl("  JaVaScRiPt:alert(1)")).toBe("");
    expect(sanitizeHastUrl("java\nscript:alert(1)")).toBe("");
    expect(sanitizeHastUrl("data:text/html,<script>alert(1)</script>")).toBe("");
    expect(sanitizeHastUrl("vbscript:msgbox(1)")).toBe("");

    const maliciousTree: CompiledNode = deepFreeze({
      type: "root",
      children: [
        {
          type: "element",
          tagName: "p",
          properties: {},
          children: [
            {
              type: "element",
              tagName: "a",
              properties: { href: "javascript:alert(1)" },
              children: [{ type: "text", value: "bad link" }],
            },
            {
              type: "element",
              tagName: "img",
              properties: { src: "data:image/svg+xml,<svg onload=alert(1)>", alt: "bad img" },
              children: [],
            },
          ],
        },
      ],
    });

    const html = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(CompiledHastView, { root: maliciousTree, page: samplePage }),
      ),
    );
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("data:image");
    expect(html).toContain('<a href="">bad link</a>');
    expect(html).toContain('<img alt="bad img" decoding="async"');
  });

  it("正确解析内联 CSS style 字符串（含自定义属性、厂商前缀与括号分号）", () => {
    expect(
      parseInlineStyle(
        "height:0.75em; vertical-align:-0.25em; --custom-gap: 8px; -webkit-transform: scale(1); -ms-flex: 1; background-image: url('a;b.png');",
      ),
    ).toEqual({
      height: "0.75em",
      verticalAlign: "-0.25em",
      "--custom-gap": "8px",
      WebkitTransform: "scale(1)",
      msFlex: "1",
      backgroundImage: "url('a;b.png')",
    });
  });

  it("活代码块单命令门禁：普通围栏渲染复制按钮；仅唯一合法 vllm serve 围栏暴露「带入工作台」，严格拒绝多命令与 <model> 占位符", async () => {
    const singleServeCmd = [
      "# 单机四卡启动 Qwen3-30B-A3B",
      "export ASCEND_RT_VISIBLE_DEVICES=0,1,2,3",
      "export HCCL_BUFFSIZE=1024",
      "vllm serve /root/.cache/Qwen3-30B-A3B-W8A8 \\",
      "    --served-model-name qwen3-30b-a3b \\",
      "    --tensor-parallel-size 4 \\",
      "    --enable-expert-parallel",
    ].join("\n");

    const extracted = extractSingleVllmServeFenceCommand(singleServeCmd, "bash");
    expect(extracted).not.toBeNull();
    expect(extracted).toContain("export ASCEND_RT_VISIBLE_DEVICES=0,1,2,3");
    expect(extracted).toContain("export HCCL_BUFFSIZE=1024");
    expect(extracted).toContain("vllm serve /root/.cache/Qwen3-30B-A3B-W8A8 \\\n");
    expect(extracted).toContain("--enable-expert-parallel");

    // Reject multi-command fences (like ascend-env-and-serve.md A/B/C templates)
    const multiServeFence = [
      "export ASCEND_RT_VISIBLE_DEVICES=0",
      "vllm serve /root/.cache/Qwen3-8B --max-model-len 8192",
      "export ASCEND_RT_VISIBLE_DEVICES=0,1,2,3",
      "vllm serve /root/.cache/Qwen3-30B-A3B-W8A8 --tensor-parallel-size 4 --enable-expert-parallel",
    ].join("\n");
    expect(extractSingleVllmServeFenceCommand(multiServeFence, "bash")).toBeNull();

    // Reject placeholder <model> / angle-bracket / ellipsis / undefined env var / non-shell language
    expect(
      extractSingleVllmServeFenceCommand("vllm serve <model> --tensor-parallel-size 2", "bash"),
    ).toBeNull();
    expect(
      extractSingleVllmServeFenceCommand("vllm serve /path/to/<your-model> --max-model-len 8192", "bash"),
    ).toBeNull();
    expect(extractSingleVllmServeFenceCommand("vllm serve ... -tp 2", "bash")).toBeNull();
    expect(extractSingleVllmServeFenceCommand("vllm serve $UNSET_MODEL -tp 2", "bash")).toBeNull();
    const literalShellBraceVar = `\${${"MODEL_PATH"}}`;
    expect(
      extractSingleVllmServeFenceCommand(`vllm serve /models/${literalShellBraceVar} -tp 2`, "bash"),
    ).toBeNull();
    expect(
      extractSingleVllmServeFenceCommand(
        `export MODEL_PATH=/data/Qwen3-8B\nvllm serve "${literalShellBraceVar}" -tp 2`,
        "bash",
      ),
    ).toBeNull();
    expect(
      extractSingleVllmServeFenceCommand("cd /models\nvllm serve Qwen/Qwen3-8B -tp 2", "bash"),
    ).toBeNull();
    expect(
      extractSingleVllmServeFenceCommand("vllm serve Qwen/Qwen3-8B -tp 2\necho ready", "bash"),
    ).toBeNull();
    expect(
      extractSingleVllmServeFenceCommand("vllm serve Qwen/Qwen3-8B -tp 2 | tee serve.log", "bash"),
    ).toBeNull();
    expect(extractSingleVllmServeFenceCommand("vllm serve Qwen/Qwen3-8B -tp 2 &", "bash")).toBeNull();
    expect(
      extractSingleVllmServeFenceCommand("export FOO=1 && vllm serve Qwen/Qwen3-8B -tp 2", "bash"),
    ).toBeNull();
    expect(extractSingleVllmServeFenceCommand("vllm serve Qwen/Qwen3-8B -tp 2 || true", "bash")).toBeNull();
    expect(
      extractSingleVllmServeFenceCommand("export FOO=1; vllm serve Qwen/Qwen3-8B -tp 2", "bash"),
    ).toBeNull();
    // Trailing whitespace after `\` line continuation breaks bash continuation -> must reject
    expect(extractSingleVllmServeFenceCommand("vllm serve Qwen/Qwen3-8B \\   \n  -tp 2", "bash")).toBeNull();
    expect(extractSingleVllmServeFenceCommand("# vllm serve comment only\necho ok", "bash")).toBeNull();
    expect(extractSingleVllmServeFenceCommand('cmd = "vllm serve Qwen/Qwen3-8B -tp 2"', "python")).toBeNull();

    // Leading whitespace text node inside <pre>\n<code>...</code></pre> still locates <code> and renders both Copy & Doctor buttons
    const preWithLeadingNewlineTree: CompiledNode = deepFreeze({
      type: "root",
      children: [
        {
          type: "element",
          tagName: "pre",
          properties: {},
          children: [
            { type: "text", value: "\n" },
            {
              type: "element",
              tagName: "code",
              properties: { className: ["language-bash"] },
              children: [{ type: "text", value: "vllm serve Qwen/Qwen3-8B -tp 2\n" }],
            },
          ],
        },
      ],
    });
    const preWhitespaceHtml = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(CompiledHastView, { root: preWithLeadingNewlineTree, page: samplePage }),
      ),
    );
    expect(preWhitespaceHtml).toContain('data-testid="wiki-code-copy-btn"');
    expect(preWhitespaceHtml).toContain('data-testid="wiki-code-doctor-btn"');
    expect(preWhitespaceHtml).toContain("带入工作台 →");
    expect(preWhitespaceHtml).toContain('data-testid="wiki-code-3d-btn"');

    // Render full markdown mixing implicit-quant single-serve, unambiguous single-serve, multi-serve, placeholder, and calc fences
    const mixedMd = [
      "```bash",
      singleServeCmd,
      "```",
      "",
      "```bash",
      "vllm serve Qwen/Qwen3-8B --tensor-parallel-size 2",
      "```",
      "",
      "```bash",
      multiServeFence,
      "```",
      "",
      "```bash",
      "vllm serve <model> --tensor-parallel-size 2",
      "```",
      "",
      "```calc",
      "权重显存 = 8 * 2 = 16 GB",
      "```",
    ].join("\n");

    const compiled = deepFreeze(compileMarkdown(mixedMd) as CompiledNode);
    const html = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(
          DiagramPageContext.Provider,
          { value: "ascend-env-and-serve" },
          createElement(CompiledHastView, { root: compiled, page: samplePage }),
        ),
      ),
    );

    // 4 fallback code blocks -> 4 copy buttons, 2 doctor handoff buttons, and ONLY 1 3D sharding button (implicit -W8A8 without --quantization goes to Doctor only!)
    expect(html.match(/data-testid="wiki-code-copy-btn"/g)?.length).toBe(4);
    expect(html.match(/data-testid="wiki-code-doctor-btn"/g)?.length).toBe(2);
    expect(html.match(/data-testid="wiki-code-3d-btn"/g)?.length).toBe(1);
    // Calc fence untouched
    expect(html).toContain('class="wiki-calc"');

    // Path-aware resolver: v0.34.0-supported post-v0.30 params infer "v0.34.0", true main-only keys infer "main"
    const { inferFenceRuleVersion } = await import("./CompiledHastView");
    const { sanitizeDiagnosticText } = await import("../tools/workbenchHandoff");
    expect(
      inferFenceRuleVersion(
        'vllm serve /models/Qwen3-32B -tp 8 --additional-config \'{"quantized_all_reduce_config":{"enable":true}}\'',
        "quantized-all-reduce-config-3cc69e492011",
      ),
    ).toBe("v0.34.0");
    // Even a plain vllm serve snippet on a v0.34.0+ param page infers "v0.34.0" (not baseline v0.30.0 or forced main)
    for (const v034PlusPageId of [
      "shared-engram-31bf0d820403",
      "quantized-all-reduce-config-3cc69e492011",
      "kv-pool-range-debug-83e8b165addd",
      "runtime-config-abb228bbf148",
      "runtime-config-hot-reload-9c9ab794933a",
      "megamoe-shared-expert-fusion-5a99901d47e6",
      "gdn-internal-prefill-checkpoints-50f5ac80d583",
      "store-port-base-3f61bb2f7c15",
      "expert-offload-config-5bf72137ecdd",
      "fp8-mode-cc9d1189e501",
    ]) {
      expect(inferFenceRuleVersion("vllm serve Qwen/Qwen3-8B -tp 2", v034PlusPageId), v034PlusPageId).toBe(
        "v0.34.0",
      );
    }
    expect(
      inferFenceRuleVersion(
        'vllm serve Qwen/Qwen3-8B --additional-config \'{"sparse_kv_offload_config":{"enabled":true,"store_port_base":8500}}\'',
        "ascend-env-and-serve",
      ),
    ).toBe("v0.34.0");
    expect(
      inferFenceRuleVersion(
        "vllm serve Qwen/Qwen3-8B --additional-config '{\"enable_fused_mc2\":3}'",
        "ascend-env-and-serve",
      ),
    ).toBe("v0.34.0");
    expect(
      inferFenceRuleVersion(
        'vllm serve Qwen/Qwen3-8B --additional-config \'{"kv_trace":{"enabled":true,"action":"log"}}\'',
        "ascend-env-and-serve",
      ),
    ).toBe("v0.34.0");
    expect(
      inferFenceRuleVersion(
        'vllm serve Qwen/Qwen3-8B --additional-config \'{"shared_engram":{"endpoints":["http://127.0.0.1:8080"]}}\'',
        "shared-engram-31bf0d820403",
      ),
    ).toBe("main");
    expect(
      inferFenceRuleVersion(
        "vllm serve Qwen/Qwen3-8B --additional-config '{\"npu_op_timeout_seconds\":120}'",
        "ascend-env-and-serve",
      ),
    ).toBe("main");
    expect(inferFenceRuleVersion("vllm serve Qwen/Qwen3-8B -tp 2", "ascend-env-and-serve")).toBe("v0.30.0");
    const ipv6Check = sanitizeDiagnosticText(
      "2026-11-26 10:12:35 c10::Error::Error --host 2001:db8::1 --endpoint [fe80::1]:29661",
    );
    expect(ipv6Check.sanitized).toContain("10:12:35");
    expect(ipv6Check.sanitized).toContain("c10::Error::Error");
    expect(ipv6Check.sanitized).not.toContain("2001:db8::1");
    expect(ipv6Check.sanitized).not.toContain("fe80::1");
    expect(ipv6Check.sanitized).toContain("<REDACTED_IP>");
    expect(ipv6Check.sanitized).toContain("[<REDACTED_IP>]:29661");
  });

  it("afterOpeningSlot 永远插在开篇段落之后、首个二级标题之前，确保第一段不被交互实验台挤下折屏", () => {
    const markdown = [
      "这是第一段开篇核心结论，必须紧跟在 H1 下方立即出现。",
      "",
      "这是第二段背景说明，帮助读者建立直觉。",
      "",
      "## 显存分解",
      "",
      "后续章节正文。",
    ].join("\n");
    const compiled = deepFreeze(compileMarkdown(markdown, samplePage.legacyAnchors) as CompiledNode);
    const html = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(CompiledHastView, {
          root: compiled,
          page: samplePage,
          afterOpeningSlot: createElement("div", { "data-testid": "specimen-slot" }, "HBM_SPECIMEN"),
        }),
      ),
    );
    const p1Pos = html.indexOf("这是第一段开篇核心结论");
    const p2Pos = html.indexOf("这是第二段背景说明");
    const slotPos = html.indexOf('data-testid="specimen-slot"');
    const h2Pos = html.indexOf("显存分解");
    expect(p1Pos).toBeGreaterThan(-1);
    expect(p2Pos).toBeGreaterThan(p1Pos);
    expect(slotPos).toBeGreaterThan(p2Pos);
    expect(h2Pos).toBeGreaterThan(slotPos);

    // Regression for #95: articles starting with an opening ## H2 (like device-memory & tensor-parallel)
    // still mount afterOpeningSlot strictly after their lead paragraphs without dropping the slot.
    const h2FirstMd = [
      "## 先看全局直觉",
      "",
      "开篇首段解释权重分摊。",
      "",
      "## 通信开销",
      "",
      "第二章正文。",
    ].join("\n");
    const h2Compiled = deepFreeze(compileMarkdown(h2FirstMd, samplePage.legacyAnchors) as CompiledNode);
    const h2Html = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(CompiledHastView, {
          root: h2Compiled,
          page: samplePage,
          afterOpeningSlot: createElement("div", { "data-testid": "specimen-slot-h2" }, "TP_SPECIMEN"),
        }),
      ),
    );
    const leadPos = h2Html.indexOf("开篇首段解释权重分摊");
    const h2SlotPos = h2Html.indexOf('data-testid="specimen-slot-h2"');
    const nextH2Pos = h2Html.indexOf("通信开销");
    expect(leadPos).toBeGreaterThan(-1);
    expect(h2SlotPos).toBeGreaterThan(leadPos);
    expect(nextH2Pos).toBeGreaterThan(h2SlotPos);
  });

  it("P2-5 & P3-5: 代码围栏带入工作台附带 handoffSeq 与脱敏 cmd，且行内 #/tools 链接自动补挂 fromPage", async () => {
    const { sendFenceCommandToDoctor } = await import("./CompiledHastView");
    const { decodeDoctorCommandParam, workbenchHandoffStore } = await import("../tools/workbenchHandoff");

    // Clean any pre-existing payload
    workbenchHandoffStore.consumeDoctor();

    const query = await sendFenceCommandToDoctor(
      "vllm serve Qwen/Qwen3-8B -tp 2 --api-key sk-secret-fence-123456",
      "core-cli-params",
    );
    const params = new URLSearchParams(query);
    expect(params.get("stage")).toBe("deploy");
    expect(params.get("fromPage")).toBe("core-cli-params");
    const seq = Number(params.get("handoffSeq"));
    expect(Number.isSafeInteger(seq) && seq >= 1).toBe(true);
    expect(params.get("cmd")).toBeTruthy();
    const decodedCmd = decodeDoctorCommandParam(params.get("cmd")!);
    expect(decodedCmd).toContain("vllm serve Qwen/Qwen3-8B -tp 2");
    expect(decodedCmd).toContain("--api-key [REDACTED]");
    expect(decodedCmd).not.toContain("sk-secret-fence-123456");

    // Wrong seq does not consume; matching seq consumes cleanly
    expect(workbenchHandoffStore.consumeDoctor(seq + 99)).toBeNull();
    const consumed = workbenchHandoffStore.consumeDoctor(seq);
    expect(consumed?.seq).toBe(seq);
    expect(workbenchHandoffStore.consumeDoctor(seq)).toBeNull();

    // Oversized command (>3800 URL chars) omits cmd but still carries handoffSeq
    const longQuery = await sendFenceCommandToDoctor(
      `vllm serve Qwen/Qwen3-8B ${"--env-note x ".repeat(260)}`,
      "core-cli-params",
    );
    const longParams = new URLSearchParams(longQuery);
    const longSeq = Number(longParams.get("handoffSeq"));
    expect(longParams.get("fromPage")).toBe("core-cli-params");
    expect(longParams.has("cmd")).toBe(false);
    expect(workbenchHandoffStore.consumeDoctor(longSeq)?.seq).toBe(longSeq);

    // P3-5: Inline Wiki markdown link to #/tools gets automatic fromPage without clobbering explicit fromPage
    const toolsLinkMd = [
      "打开 [默认工作台](#/tools?stage=deploy&preset=qwen3-8b) 或 [显式来源](#/tools?preset=qwen3-8b&fromPage=custom-origin)。",
    ].join("\n");
    const compiled = deepFreeze(compileMarkdown(toolsLinkMd) as CompiledNode);
    const html = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(CompiledHastView, {
          root: compiled,
          page: { ...samplePage, id: "hf-model-anatomy" },
        }),
      ),
    );
    expect(html).toContain('href="/tools?stage=deploy&amp;preset=qwen3-8b&amp;fromPage=hf-model-anatomy"');
    expect(html).toContain('href="/tools?preset=qwen3-8b&amp;fromPage=custom-origin"');
  });

  it("A2.3: use_fused_overlap 推断为 A3 + v0.30.0，npu-op-timeout-seconds-b0b26172f243 由统一目录推断为 main", async () => {
    const { inferFenceRuleVersion, sendFenceCommandToDoctor } = await import("./CompiledHastView");
    const { workbenchHandoffStore } = await import("../tools/workbenchHandoffStore");
    workbenchHandoffStore.consumeDoctor();

    const fusedCmd =
      'vllm serve Qwen/Qwen3-8B --additional-config \'{"sparse_kv_offload_config":{"enabled":true,"use_fused_overlap":true}}\'';
    expect(inferFenceRuleVersion(fusedCmd, "use-fused-overlap-75a180fff6ab")).toBe("v0.30.0");
    const query = await sendFenceCommandToDoctor(fusedCmd, "use-fused-overlap-75a180fff6ab");
    const params = new URLSearchParams(query);
    expect(params.get("hw")).toBe("A3");
    expect(params.get("ver")).toBe("v0.30.0");
    workbenchHandoffStore.consumeDoctor();

    expect(
      inferFenceRuleVersion("vllm serve Qwen/Qwen3-8B -tp 2", "npu-op-timeout-seconds-b0b26172f243"),
    ).toBe("main");
  });
});
