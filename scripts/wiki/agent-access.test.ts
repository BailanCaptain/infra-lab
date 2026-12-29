import { spawn } from "node:child_process";
import { describe, expect, it } from "vitest";
import { redactSensitiveText } from "../../server/tool-evidence";
import {
  type AgentWiki,
  CATALOG_PRESET_IDS,
  createCachedAgentWikiLoader,
  handleRpc,
  makeAgentWiki,
  preloadWorkbenchEngine,
} from "./agent-access";

const pages = [
  {
    id: "block-table",
    title: "Block Table：每条请求一行",
    aliases: ["块表"],
    summary: "块表把逻辑位置翻成物理块号。",
    chapters: ["11"],
    evidence: "C",
    verified: ["releases/v0.23.0", "releases/v0.26.0rc"],
    file: "concepts/block-table.md",
    relations: [{ to: "kv-cache-spec", kind: "builds-on", note: "块多大由 spec 定" }],
    backlinks: [{ from: "paged-attention", kind: "enables", note: "分页注意力靠块表取块" }],
    text: "块表正文",
  },
  {
    id: "kv-cache-spec",
    title: "KV Cache Spec",
    aliases: [],
    summary: "每层 KV 的形状与字节数。",
    chapters: ["11"],
    evidence: "C",
    verified: [],
    file: "concepts/kv-cache-spec.md",
    relations: [],
    backlinks: [],
    text: "spec 正文",
  },
];

const wiki = (): AgentWiki => makeAgentWiki(pages as never);

describe("makeAgentWiki", () => {
  it("search 走站内问答同一个检索入口：别名精确命中排第一，带上文件路径与已核对版本", () => {
    const [first] = wiki().search("块表");
    expect(first).toMatchObject({
      id: "block-table",
      file: "wiki/concepts/block-table.md",
      how: "exact",
      verified: ["releases/v0.23.0", "releases/v0.26.0rc"],
    });
  });

  it("getPage 返回正文；id 不存在时返回 undefined 而不是抛错", () => {
    expect(wiki().getPage("block-table")?.text).toBe("块表正文");
    expect(wiki().getPage("nope")).toBeUndefined();
  });

  it("neighbors 同时给出这页声明的边和别的页指回来的边，每条带理由", () => {
    expect(wiki().neighbors("block-table")).toEqual([
      {
        id: "kv-cache-spec",
        title: "KV Cache Spec",
        kind: "builds-on",
        note: "块多大由 spec 定",
        direction: "out",
      },
      {
        id: "paged-attention",
        title: "paged-attention",
        kind: "enables",
        note: "分页注意力靠块表取块",
        direction: "in",
      },
    ]);
  });
});

describe("handleRpc（MCP 的 stdio JSON-RPC）", () => {
  it("initialize 报出协议版本与只读工具能力", () => {
    const res = handleRpc(
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } },
      wiki(),
    );
    expect(res).toMatchObject({
      id: 1,
      result: { protocolVersion: "2025-06-18", capabilities: { tools: {} } },
    });
  });

  it("tools/list 给出六个只读工具，且惰性 wiki getter 在列表与仿真调用期间不被触发", () => {
    let loaded = 0;
    const lazyWiki = () => {
      loaded += 1;
      return wiki();
    };
    const res = handleRpc({ jsonrpc: "2.0", id: 2, method: "tools/list" }, lazyWiki);
    const tools =
      (
        res?.result as
          | { tools: { name: string; inputSchema?: { properties?: Record<string, unknown> } }[] }
          | undefined
      )?.tools ?? [];
    expect(tools.map((t) => t.name)).toEqual([
      "wiki_search",
      "wiki_get_page",
      "wiki_neighbors",
      "ascend_plan_deploy",
      "ascend_lint_serve_cmd",
      "ascend_reconcile_startup_log",
      "ascend_evaluate_workbench",
    ]);
    const deployProps = (tools.find((t) => t.name === "ascend_plan_deploy")?.inputSchema?.properties ??
      {}) as Record<string, Record<string, unknown>>;
    const reconcileProps = Object.keys(
      tools.find((t) => t.name === "ascend_reconcile_startup_log")?.inputSchema?.properties ?? {},
    );
    expect(reconcileProps).toEqual(
      expect.arrayContaining([
        "kvCacheDtype",
        "weightNzMode",
        "pcpSize",
        "dcpSize",
        "blockSize",
        "userSpecifiedBlockSize",
        "enforceEager",
        "enableEplb",
        "dynamicEplb",
        "engramCpuOffload",
        "numSpecTokens",
        "cudagraphCaptureCount",
        "decodeBatchSize",
        "prefillTokens",
        "decodeContextLen",
        "maxNumBatchedTokens",
        "maxNumSeqs",
      ]),
    );
    for (const intField of [
      "tpSize",
      "ppSize",
      "dpSize",
      "pcpSize",
      "dcpSize",
      "blockSize",
      "maxModelLen",
      "maxNumBatchedTokens",
      "maxNumSeqs",
      "numSpecTokens",
      "cudagraphCaptureCount",
      "decodeBatchSize",
      "prefillTokens",
      "decodeContextLen",
    ]) {
      expect(deployProps[intField]?.type).toBe("integer");
      expect(typeof deployProps[intField]?.minimum).toBe("number");
      expect(typeof deployProps[intField]?.maximum).toBe("number");
    }
    expect(deployProps.gpuMemoryUtilization).toMatchObject({
      type: "number",
      minimum: 0.1,
      maximum: 0.99,
    });
    expect(deployProps.model?.oneOf).toBeDefined();

    const searchProps = (tools.find((t) => t.name === "wiki_search")?.inputSchema?.properties ??
      {}) as Record<string, Record<string, unknown>>;
    expect(searchProps.limit).toMatchObject({ type: "integer", minimum: 1, maximum: 50 });

    const lintProps = (tools.find((t) => t.name === "ascend_lint_serve_cmd")?.inputSchema?.properties ??
      {}) as Record<string, Record<string, unknown>>;
    expect(Object.keys(lintProps)).toEqual(
      expect.arrayContaining(["crossNodeRoce", "decodeHardwareFamily", "modelTraitOverride", "mode"]),
    );
    expect(loaded).toBe(0);

    const deployRes = handleRpc(
      {
        jsonrpc: "2.0",
        id: 21,
        method: "tools/call",
        params: {
          name: "ascend_plan_deploy",
          arguments: { model: "qwen3-8b", cardId: "a2-64g", tpSize: 1 },
        },
      },
      lazyWiki,
    );
    const deployBody = JSON.parse(
      (deployRes?.result as { content?: { text: string }[] } | undefined)?.content?.[0]?.text ?? "{}",
    );
    expect(deployBody.keyMetrics.modelId).toBe("qwen3-8b");
    expect(deployBody.stages).toHaveLength(7);
    expect(deployBody.versionProvenance).toMatchObject({
      effectiveVersion: "v0.34.0",
      versionSource: "default",
    });
    expect(loaded).toBe(0);
  });

  it("确定性体检、多卡首错 Rank 定位与启动日志对账工具正确返回结果，非法参数返回 isError 而非协议崩坏", () => {
    const lintRes = handleRpc(
      {
        jsonrpc: "2.0",
        id: 31,
        method: "tools/call",
        params: {
          name: "ascend_lint_serve_cmd",
          arguments: {
            command: "vllm serve Qwen/Qwen3-8B --tensor-parallel-size 2",
            hardwareFamily: "A2",
            version: "v0.34.0",
          },
        },
      },
      wiki,
    );
    const lintJson = JSON.parse(
      (lintRes?.result as { content?: { text: string }[] } | undefined)?.content?.[0]?.text ?? "{}",
    );
    expect(lintJson.keyMetrics.scope).toBe("single");
    expect(lintJson.versionProvenance.effectiveVersion).toBe("v0.34.0");

    const reconRes = handleRpc(
      {
        jsonrpc: "2.0",
        id: 33,
        method: "tools/call",
        params: {
          name: "ascend_reconcile_startup_log",
          arguments: {
            model: "qwen3-8b",
            cardId: "a2-64g",
            tpSize: 1,
            logText: [
              "INFO [Rank 0] Model loading took 15.29 GiB and 10.1 seconds",
              "INFO [Rank 0] Available KV cache memory: 36.20 GiB",
            ].join("\n"),
          },
        },
      },
      wiki,
    );
    const reconJson = JSON.parse(
      (reconRes?.result as { content?: { text: string }[] } | undefined)?.content?.[0]?.text ?? "{}",
    );
    expect(reconJson.items).toHaveLength(6);

    const badArg = handleRpc(
      {
        jsonrpc: "2.0",
        id: 34,
        method: "tools/call",
        params: { name: "ascend_plan_deploy", arguments: { model: "qwen3-8b", cardId: "bad-card" } },
      },
      wiki,
    );
    expect(badArg?.error).toBeUndefined();
    expect(badArg?.result).toMatchObject({ isError: true });

    // Explicit targetRank absent from startup log returns isError instead of silent fallback to TP0
    const missingRankRes = handleRpc(
      {
        jsonrpc: "2.0",
        id: 36,
        method: "tools/call",
        params: {
          name: "ascend_reconcile_startup_log",
          arguments: {
            model: "qwen3-8b",
            cardId: "a2-64g",
            tpSize: 1,
            targetRank: "Worker_TP7",
            logText: "INFO [Worker_TP0] Model loading took 15.29 GiB and 10.1 seconds",
          },
        },
      },
      wiki,
    );
    expect(missingRankRes?.result).toMatchObject({ isError: true });

    // Custom config.json model in ascend_plan_deploy uses sanitized model for cliHint too (never leaks raw tokens)
    const rawSecret = "hf_abcdefghijklmnopqrstuvwxyz123456";
    const customDeployRes = handleRpc(
      {
        jsonrpc: "2.0",
        id: 37,
        method: "tools/call",
        params: {
          name: "ascend_plan_deploy",
          arguments: {
            cardId: "a2-64g",
            model: {
              model_type: "qwen3",
              architectures: [`Qwen3ForCausalLM ${rawSecret}`],
              hidden_size: 4096,
              intermediate_size: 12288,
              num_hidden_layers: 36,
              num_attention_heads: 32,
              num_key_value_heads: 8,
              vocab_size: 151936,
              max_position_embeddings: 32768,
            },
          },
        },
      },
      wiki,
    );
    const customDeployText =
      (customDeployRes?.result as { content?: { text: string }[] } | undefined)?.content?.[0]?.text ?? "";
    expect(customDeployText).not.toContain(rawSecret);
    expect(JSON.parse(customDeployText).cliHint).toContain("[REDACTED]");
  });

  it("真实纯 Node stdio 子进程启动 wiki-mcp.ts 零 virtual 报错并区分 -32700 与业务参数错误", async () => {
    const child = spawn(process.execPath, ["--import", "tsx", "scripts/wiki-mcp.ts"], {
      cwd: process.cwd(),
      stdio: ["pipe", "pipe", "pipe"],
    });
    const stdoutChunks: string[] = [];
    const stderrChunks: string[] = [];
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (c: string) => stdoutChunks.push(c));
    child.stderr.on("data", (c: string) => stderrChunks.push(c));

    const requests = [
      JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
      "{broken-json AWS_SECRET_ACCESS_KEY=AUDITMARK_RAW_LINE",
      JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "ascend_plan_deploy", arguments: { model: "qwen3-8b", cardId: "a2-64g" } },
      }),
      JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "ascend_lint_serve_cmd", arguments: { command: "" } },
      }),
    ];
    child.stdin.end(`${requests.join("\n")}\n`);

    const code = await new Promise<number | null>((resolve) => child.on("close", resolve));
    expect(code).toBe(0);
    expect(stderrChunks.join("")).toBe("");
    const lines = stdoutChunks
      .join("")
      .trim()
      .split(/\r?\n/)
      .map((l) => JSON.parse(l));
    expect(lines).toHaveLength(4);
    expect(lines[0]).toMatchObject({ id: 1, result: { capabilities: { tools: {} } } });
    expect(lines[1]).toMatchObject({
      id: null,
      error: { code: -32700, message: "Invalid JSON-RPC payload" },
    });
    expect(JSON.stringify(lines[1])).not.toContain("AUDITMARK_RAW_LINE");
    expect(JSON.stringify(lines[1])).not.toContain("broken-json");
    expect(lines[2]?.result?.isError).toBe(false);
    expect(lines[3]?.result?.isError).toBe(true);
  }, 20_000);

  it("tools/call 把结果放进 text 内容；查不到的页是 isError，不是协议错误", () => {
    const ok = handleRpc(
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "wiki_search", arguments: { query: "块表" } },
      },
      wiki(),
    );
    const body = (ok?.result as { content: { text: string }[] } | undefined)?.content[0]?.text ?? "[]";
    expect(JSON.parse(body)[0]?.id).toBe("block-table");
    const miss = handleRpc(
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "wiki_get_page", arguments: { id: "nope" } },
      },
      wiki(),
    );
    expect(miss?.result).toMatchObject({ isError: true });
  });

  it("通知没有 id，不回包；不认识的方法回 -32601", () => {
    expect(handleRpc({ jsonrpc: "2.0", method: "notifications/initialized" }, wiki())).toBeUndefined();
    expect(handleRpc({ jsonrpc: "2.0", id: 5, method: "resources/list" }, wiki())).toMatchObject({
      id: 5,
      error: { code: -32601 },
    });
  });

  it("P1-3: ascend_reconcile_startup_log 彻底脱敏多类凭据、PEM 与 IPv4 并保留版本号与 token 计数", async () => {
    const { redactSensitiveText } = await import("../../server/tool-evidence");
    const pemBlock = [
      "-----BEGIN PRIVATE KEY-----",
      "MIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQC7AUDITMARKPEM",
      "-----END PRIVATE KEY-----",
    ].join("\n");
    const multilineSecret = 'AWS_SECRET_ACCESS_KEY="line1_AUDITMARK_ML\nline2_AUDITMARK_ML2"';
    const directRedacted = redactSensitiveText(`${pemBlock}\n${multilineSecret}\nv0.34.0 10.20.30.40`);
    expect(directRedacted).not.toContain("AUDITMARKPEM");
    expect(directRedacted).not.toContain("AUDITMARK_ML");
    expect(directRedacted).not.toContain("AUDITMARK_ML2");
    expect(directRedacted).not.toContain("10.20.30.40");
    expect(directRedacted).toContain("v0.34.0");
    expect(directRedacted).toContain("[REDACTED]");

    const reconRes = handleRpc(
      {
        jsonrpc: "2.0",
        id: 42,
        method: "tools/call",
        params: {
          name: "ascend_reconcile_startup_log",
          arguments: {
            model: "qwen3-8b",
            cardId: "a2-64g",
            tpSize: 1,
            logText: [
              "INFO [Rank 0] v0.34.0 Model loading took 15.29 GiB and 10.1 seconds",
              "INFO [Rank 0] Available KV cache memory: 36.20 GiB",
              "ERROR [Rank 0] AWS_SECRET_ACCESS_KEY=AUDITMARK_RECON PRIVATE_KEY=AUDITMARK_RECON2 redis://:AUDITMARK_RECON3@192.168.10.20:6379",
            ].join("\n"),
          },
        },
      },
      wiki,
    );
    const reconText =
      (reconRes?.result as { content?: { text: string }[] } | undefined)?.content?.[0]?.text ?? "";
    for (const marker of ["AUDITMARK_RECON", "AUDITMARK_RECON2", "AUDITMARK_RECON3", "192.168.10.20"]) {
      expect(reconText).not.toContain(marker);
    }

    const reconErrRes = handleRpc(
      {
        jsonrpc: "2.0",
        id: 420,
        method: "tools/call",
        params: {
          name: "ascend_reconcile_startup_log",
          arguments: {
            model: "qwen3-8b",
            cardId: "a2-64g",
            tpSize: 1,
            targetRank: "Rank_AWS_SECRET_ACCESS_KEY=AUDITMARK_RANK",
            logText: "INFO [Rank 0] Model loading took 15.29 GiB and 10.1 seconds",
          },
        },
      },
      wiki,
    );
    const reconErrText =
      (reconErrRes?.result as { content?: { text: string }[] } | undefined)?.content?.[0]?.text ?? "";
    expect(reconErrRes?.result).toMatchObject({ isError: true });
    expect(reconErrText).not.toContain("AUDITMARK_RANK");
    expect(reconErrText).toContain("[REDACTED]");
    // Verify non-secret version string v0.34.0 and token-count identifiers remain unredacted
    const keptText = redactSensitiveText(
      "2026-11-20 10:00:01 [Rank 0] ERROR v0.34.0 max_num_batched_tokens=2048 eos_token_id=151645 RuntimeError: NPU out of memory",
    );
    expect(keptText).toContain("v0.34.0");
    expect(keptText).toContain("max_num_batched_tokens=2048");
    expect(keptText).toContain("eos_token_id=151645");
  });

  it("P2-7: 拒绝非整数 tpSize/limit 与越界 gpuMemoryUtilization（避免静默截断）", () => {
    const floatTp = handleRpc(
      {
        jsonrpc: "2.0",
        id: 51,
        method: "tools/call",
        params: {
          name: "ascend_plan_deploy",
          arguments: { model: "qwen3-8b", cardId: "a2-64g", tpSize: 1.5 },
        },
      },
      wiki,
    );
    expect(floatTp?.result).toMatchObject({ isError: true });

    const lowUtil = handleRpc(
      {
        jsonrpc: "2.0",
        id: 52,
        method: "tools/call",
        params: {
          name: "ascend_plan_deploy",
          arguments: { model: "qwen3-8b", cardId: "a2-64g", gpuMemoryUtilization: 0.05 },
        },
      },
      wiki,
    );
    expect(lowUtil?.result).toMatchObject({ isError: true });

    const highUtil = handleRpc(
      {
        jsonrpc: "2.0",
        id: 53,
        method: "tools/call",
        params: {
          name: "ascend_plan_deploy",
          arguments: { model: "qwen3-8b", cardId: "a2-64g", gpuMemoryUtilization: 0.999 },
        },
      },
      wiki,
    );
    expect(highUtil?.result).toMatchObject({ isError: true });

    const floatLimit = handleRpc(
      {
        jsonrpc: "2.0",
        id: 54,
        method: "tools/call",
        params: { name: "wiki_search", arguments: { query: "块表", limit: 1.5 } },
      },
      wiki,
    );
    expect(floatLimit?.result).toMatchObject({ isError: true });
  });

  it("P2-8: ascend_lint_serve_cmd P/D 模式返回逐端 prefill/decode envClassifications 与 effectiveRewrites", () => {
    const pdRes = handleRpc(
      {
        jsonrpc: "2.0",
        id: 61,
        method: "tools/call",
        params: {
          name: "ascend_lint_serve_cmd",
          arguments: {
            command:
              'HCCL_OP_EXPANSION_MODE=AIV vllm serve Qwen/Qwen3-8B --tensor-parallel-size 2 --kv-transfer-config \'{"kv_connector":"MooncakeConnectorV1","kv_role":"kv_producer"}\'',
            decodeCommand:
              'ASCEND_RT_VISIBLE_DEVICES=0,1 vllm serve Qwen/Qwen3-8B --tensor-parallel-size 2 --kv-transfer-config \'{"kv_connector":"MooncakeConnectorV1","kv_role":"kv_consumer"}\'',
            hardwareFamily: "A2",
            decodeHardwareFamily: "A2",
            version: "v0.34.0",
          },
        },
      },
      wiki,
    );
    const pdJson = JSON.parse(
      (pdRes?.result as { content?: { text: string }[] } | undefined)?.content?.[0]?.text ?? "{}",
    );
    expect(pdJson.keyMetrics.scope).toBe("pd");
    expect(Array.isArray(pdJson.crossInstanceFindings)).toBe(true);
    expect(Array.isArray(pdJson.prefill?.envClassifications)).toBe(true);
    expect(Array.isArray(pdJson.prefill?.effectiveRewrites)).toBe(true);
    expect(Array.isArray(pdJson.decode?.envClassifications)).toBe(true);
    expect(Array.isArray(pdJson.decode?.effectiveRewrites)).toBe(true);
    expect(
      pdJson.prefill.envClassifications.some((e: { name: string }) => e.name === "HCCL_OP_EXPANSION_MODE"),
    ).toBe(true);
    expect(
      pdJson.decode.envClassifications.some((e: { name: string }) => e.name === "ASCEND_RT_VISIBLE_DEVICES"),
    ).toBe(true);
    expect(pdJson.prefill.effectiveRewrites.length).toBeGreaterThan(0);
    expect(pdJson.decode.effectiveRewrites.length).toBeGreaterThan(0);
  });

  it("Round-2 P1-3: 非敏感冒号前缀（memory: / env: / max_tokens:）不会吞掉后续凭据赋值", async () => {
    const rawLine =
      "ERROR [Rank 0] RuntimeError: NPU out of memory: AWS_SECRET_ACCESS_KEY=测试标记_MEM env: PRIVATE_KEY=测试标记_ENV max_tokens: api_key: org:测试标记_COLON=1 TOKENIZER_API_KEY=测试标记_TOKKEY --bearer 测试标记_BEARER --tokenizer /models/Qwen";
    const redactedLine = redactSensitiveText(rawLine);
    expect(redactedLine).not.toContain("测试标记_MEM");
    expect(redactedLine).not.toContain("测试标记_ENV");
    expect(redactedLine).not.toContain("测试标记_COLON");
    expect(redactedLine).not.toContain("测试标记_TOKKEY");
    expect(redactedLine).not.toContain("测试标记_BEARER");
    expect(redactedLine).toContain("--tokenizer /models/Qwen");

    const res = handleRpc(
      {
        jsonrpc: "2.0",
        id: 71,
        method: "tools/call",
        params: {
          name: "ascend_reconcile_startup_log",
          arguments: {
            model: "qwen3-8b",
            cardId: "a2-64g",
            tpSize: 1,
            logText: ["INFO [Rank 0] Model loading took 15.29 GiB and 10.1 seconds", rawLine].join("\n"),
          },
        },
      },
      wiki,
    );
    const outText = (res?.result as { content?: { text: string }[] } | undefined)?.content?.[0]?.text ?? "";
    expect(outText).not.toContain("测试标记_MEM");
    expect(outText).not.toContain("测试标记_ENV");
    expect(outText).not.toContain("测试标记_COLON");
    expect(outText).not.toContain("测试标记_TOKKEY");
    expect(outText).not.toContain("测试标记_BEARER");

    const yamlSample = [
      '"api_key": >-',
      "  org;AUDITMARK_SVR_FOLDED=tail",
      "auth_token:",
      "  # comment",
      "  AUDITMARK_SVR_COMMENT",
      "secret_key: org;part AUDITMARK_SVR_SPACE",
      "refresh_token: first",
      "",
      "  - AUDITMARK_SVR_BLANK_DASH",
      "- private_key: |",
      "    \tAUDITMARK_SVR_SEQ_TAB1",
      "    AUDITMARK_SVR_SEQ_TAB2",
      "  max_model_len: 8192",
      "- secret_key: >-",
      "  # public note",
      "  tp_size: 4",
      "{client_secret: AUDITMARK_SVR_FLOW_A; project AUDITMARK_SVR_FLOW_B, dp_size: 2}",
      'curl -H "Authorization: ApiKey AUDITMARK_SVR_HDR" https://example.invalid/',
      'Authorization: Digest username*=UTF-8\'\'AUDITMARK_SVR_RFC5987, realm="r", nonce="n", response="0123456789abcdef0123456789abcdef"',
      "vllm serve Qwen/Qwen3-8B",
    ].join("\n");
    const maskedServerText = redactSensitiveText(yamlSample);
    expect(maskedServerText).toContain("  # public note");
    expect(maskedServerText).toContain("  max_model_len: 8192");
    expect(maskedServerText).toContain("  tp_size: 4");
    expect(maskedServerText).toContain("dp_size: 2");
    for (const m of [
      "AUDITMARK_SVR_FOLDED",
      "AUDITMARK_SVR_COMMENT",
      "AUDITMARK_SVR_SPACE",
      "AUDITMARK_SVR_BLANK_DASH",
      "AUDITMARK_SVR_SEQ_TAB1",
      "AUDITMARK_SVR_SEQ_TAB2",
      "AUDITMARK_SVR_FLOW_A",
      "AUDITMARK_SVR_FLOW_B",
      "AUDITMARK_SVR_HDR",
      "AUDITMARK_SVR_RFC5987",
      "0123456789abcdef0123456789abcdef",
    ]) {
      expect(maskedServerText).not.toContain(m);
    }

    const yamlLogRes = handleRpc(
      {
        jsonrpc: "2.0",
        id: 72,
        method: "tools/call",
        params: {
          name: "ascend_lint_serve_cmd",
          arguments: {
            command: yamlSample,
            hardwareFamily: "A2",
            version: "v0.34.0",
          },
        },
      },
      wiki,
    );
    const yamlLogText =
      (yamlLogRes?.result as { content?: { text: string }[] } | undefined)?.content?.[0]?.text ?? "";
    for (const m of [
      "AUDITMARK_SVR_FOLDED",
      "AUDITMARK_SVR_COMMENT",
      "AUDITMARK_SVR_SPACE",
      "AUDITMARK_SVR_BLANK_DASH",
      "AUDITMARK_SVR_SEQ_TAB1",
      "AUDITMARK_SVR_SEQ_TAB2",
      "AUDITMARK_SVR_FLOW_A",
      "AUDITMARK_SVR_FLOW_B",
      "AUDITMARK_SVR_HDR",
      "AUDITMARK_SVR_RFC5987",
      "0123456789abcdef0123456789abcdef",
    ]) {
      expect(yamlLogText).not.toContain(m);
    }
    expect(yamlLogText).toContain("max_num_batched_tokens=2048");

    // Round-6 closures: single-line shell flow mapping, valid YAML block scalar with nested command/YAML, and Digest header followed by TP_SIZE=4
    const singleFlowMasked = redactSensitiveText(
      "vllm serve Qwen/Qwen3-8B --config '{client_secret: QA_SVR_FIRST; project QA_SVR_LAST, tp_size: 4}'",
    );
    expect(singleFlowMasked).not.toContain("QA_SVR_FIRST");
    expect(singleFlowMasked).not.toContain("QA_SVR_LAST");
    expect(singleFlowMasked).toContain("tp_size: 4");

    const nestedK8sMasked = redactSensitiveText(
      [
        "data:",
        "  app.yaml: |",
        "    secret_key:",
        "      org:QA_SVR_NESTED=1",
        "    max_model_len: 8192",
        "  run.sh: |",
        "    vllm serve Qwen/Qwen3-8B --config '{client_secret: QA_SVR_CMD_A; project QA_SVR_CMD_B, dp_size: 2}'",
        'Authorization: Digest username="alice", response="0123456789abcdef0123456789abcdef"  \r',
        "TP_SIZE=4",
        "MAX_MODEL_LEN=8192",
      ].join("\n"),
    );
    for (const m of ["QA_SVR_NESTED", "QA_SVR_CMD_A", "QA_SVR_CMD_B", "0123456789abcdef0123456789abcdef"]) {
      expect(nestedK8sMasked).not.toContain(m);
    }
    expect(nestedK8sMasked).toContain("    max_model_len: 8192");
    expect(nestedK8sMasked).toContain("dp_size: 2");
    expect(nestedK8sMasked).toContain("TP_SIZE=4");
    expect(nestedK8sMasked).toContain("MAX_MODEL_LEN=8192");

    // Round-7 closures: server parity for apostrophe flow, collection alias, heredoc, 4-level block,
    // quoted YAML Authorization, valid YAML strings/comments/anchors, and standalone Bearer newline
    const { parse: parseYaml } = await import("yaml");
    expect(
      redactSensitiveText(
        'vllm serve M --config "{client_secret: team\'s QA_FIRST; project QA_LAST, tp_size: 4}"',
      ),
    ).not.toContain("QA_FIRST");
    expect(redactSensitiveText("common: &demo QA_DEMO\napi_keys: [*demo]\ntp_size: 4")).not.toContain(
      "QA_DEMO",
    );
    expect(
      redactSensitiveText(
        "command: |\n  cat <<EOF\n  defaults: &key QA_DEMO\n  client_secret: *key\n  EOF\ntp_size: 4",
      ),
    ).not.toContain("QA_DEMO");
    const deepMasked = redactSensitiveText(
      "a: |\n  b: |\n    c: |\n      d: |\n        client_secret: QA_FIRST; project QA_LAST\n        tp_size: 4",
    );
    expect(deepMasked).not.toContain("QA_FIRST");
    expect(deepMasked).not.toContain("QA_LAST");
    const authYamlMasked = redactSensitiveText(
      "headers:\n  Authorization: 'Basic QA_BASIC_TOKEN'\n  Proxy-Authorization: \"Digest username=QA_USER, response=QA_RESPONSE\"",
    );
    expect(authYamlMasked).not.toContain("QA_BASIC_TOKEN");
    expect(authYamlMasked).not.toContain("QA_USER");
    expect(authYamlMasked).not.toContain("QA_RESPONSE");
    expect(parseYaml(redactSensitiveText("client_secret: QA_DEMO\ntp_size: 4"))).toEqual({
      client_secret: "[REDACTED]",
      tp_size: 4,
    });
    expect(parseYaml(redactSensitiveText("client_secret: # optional value\ntp_size: 4"))).toEqual({
      client_secret: null,
      tp_size: 4,
    });
    expect(parseYaml(redactSensitiveText("client_secret: &key QA_DEMO\ncopy: *key\ntp_size: 4"))).toEqual({
      client_secret: "[REDACTED]",
      copy: "[REDACTED]",
      tp_size: 4,
    });
    const bareBearerMasked = redactSensitiveText("log: Bearer\nTP_SIZE=4\nMAX_MODEL_LEN=8192");
    expect(bareBearerMasked).toContain("TP_SIZE=4");
    expect(bareBearerMasked).toContain("MAX_MODEL_LEN=8192");
  });

  it("WS6 真实 202 页仓库契约：createCachedAgentWikiLoader 惰性复用并覆盖全部 6 个工具、新晋升参数与 qwen3-32b / qwen3-235b-a22b", () => {
    const realLoader = createCachedAgentWikiLoader(process.cwd());
    expect(realLoader()).toBe(realLoader());

    const callTool = (id: number, name: string, args: Record<string, unknown>) => {
      const res = handleRpc(
        { jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } },
        realLoader,
      );
      const result = res?.result as { content?: { text: string }[]; isError?: boolean } | undefined;
      expect(result?.isError, `${name} (${id}): ${result?.content?.[0]?.text}`).toBe(false);
      return result?.content?.[0]?.text ?? "";
    };

    // 1. wiki_search: exact Top-1 on newly promoted params
    const searchHits = JSON.parse(callTool(801, "wiki_search", { query: "shared_engram", limit: 5 }));
    expect(searchHits[0]).toMatchObject({
      id: "shared-engram-31bf0d820403",
      how: "exact",
      file: "wiki/params/shared-engram-31bf0d820403.md",
    });

    // 2. wiki_get_page: promoted param pages load real markdown + frontmatter sources
    for (const promotedId of [
      "shared-engram-31bf0d820403",
      "runtime-config-hot-reload-9c9ab794933a",
      "quantized-all-reduce-config-3cc69e492011",
      "megamoe-shared-expert-fusion-5a99901d47e6",
    ]) {
      const md = callTool(802, "wiki_get_page", { id: promotedId });
      expect(md).toContain(`id: ${promotedId}`);
      expect(md).toContain("sources:");
    }

    // 3. wiki_neighbors: real bidirectional graph edges on promoted param
    const neighbors = JSON.parse(callTool(803, "wiki_neighbors", { id: "shared-engram-31bf0d820403" }));
    expect(Array.isArray(neighbors)).toBe(true);
    expect(neighbors.length).toBeGreaterThan(0);

    // 4. ascend_plan_deploy on qwen3-32b and qwen3.5-397b-a17b
    const plan32 = JSON.parse(
      callTool(804, "ascend_plan_deploy", {
        model: "qwen3-32b",
        cardId: "a2-64g",
        tpSize: 2,
        weightPrecision: "bf16",
      }),
    );
    expect(plan32.keyMetrics.modelId).toBe("qwen3-32b");
    expect(plan32.stages).toHaveLength(7);

    const plan397 = JSON.parse(
      callTool(805, "ascend_plan_deploy", {
        model: "qwen3.5-397b-a17b",
        cardId: "a3-die64g",
        tpSize: 8,
        weightPrecision: "w8a8_dynamic",
        enableEp: true,
      }),
    );
    expect(plan397.keyMetrics.modelId).toBe("qwen3.5-397b-a17b");
    expect(plan397.stages).toHaveLength(7);
    expect(plan397.blockers).toHaveLength(0);

    // 5. ascend_lint_serve_cmd on dotted --additional-config.runtime_config_hot_reload 1.0 & shared_engram
    const lintHotReload = JSON.parse(
      callTool(806, "ascend_lint_serve_cmd", {
        command:
          "VLLM_USE_V2_MODEL_RUNNER=1 vllm serve Qwen/Qwen3-32B -tp 2 --additional-config.runtime_config_hot_reload 1.0",
        hardwareFamily: "A2",
        version: "main",
      }),
    );
    expect(lintHotReload.keyMetrics.scope).toBe("single");
    expect(lintHotReload.keyMetrics.errorCount).toBeGreaterThanOrEqual(1);
    expect(
      lintHotReload.findings.some(
        (f: { id: string; judgment: string }) =>
          f.id === "d5-runtime-config-constraints" && f.judgment === "error",
      ),
    ).toBe(true);

    const lintEngram = JSON.parse(
      callTool(807, "ascend_lint_serve_cmd", {
        command:
          "vllm serve Qwen/Qwen3-235B-A22B -tp 8 --enable-expert-parallel --additional-config '{\"shared_engram\": true}'",
        hardwareFamily: "A3",
        version: "main",
      }),
    );
    expect(lintEngram.keyMetrics.scope).toBe("single");
    expect(lintEngram.keyMetrics.errorCount).toBeGreaterThanOrEqual(1);
    expect(
      lintEngram.findings.some(
        (f: { id: string; judgment: string }) =>
          f.id === "d5-shared-engram-constraints" && f.judgment === "error",
      ),
    ).toBe(true);

    // 6. ascend_reconcile_startup_log on qwen3-32b and qwen3-235b-a22b
    const recon32 = JSON.parse(
      callTool(809, "ascend_reconcile_startup_log", {
        model: "qwen3-32b",
        cardId: "a2-64g",
        tpSize: 2,
        weightPrecision: "bf16",
        logText: [
          "INFO [Rank 0] Model loading took 30.52 GiB and 18.4 seconds",
          "INFO [Rank 0] Available KV cache memory: 22.10 GiB",
        ].join("\n"),
      }),
    );
    expect(recon32.items).toHaveLength(6);

    const recon397 = JSON.parse(
      callTool(810, "ascend_reconcile_startup_log", {
        model: "qwen3.5-397b-a17b",
        cardId: "a3-die64g",
        tpSize: 8,
        weightPrecision: "w8a8_dynamic",
        enableEp: true,
        logText: [
          "INFO [Rank 0] Model loading took 27.60 GiB and 24.2 seconds",
          "INFO [Rank 0] Available KV cache memory: 24.80 GiB",
        ].join("\n"),
      }),
    );
    expect(recon397.items).toHaveLength(6);
  });

  it("Track-A Red-Team 回归：P2-5 CLI 参数字面量、P2-10/11 limit 严格上限与校验、P2-12 legacyIds、P2-13 未知图 ID 报错、P2-14 协议版本协商、P3-16 完整配置命名空间标题", async () => {
    const { loadAgentWiki } = await import("./agent-access");
    const { runWikiFindCli } = await import("../wiki-find");
    const realWiki = loadAgentWiki(process.cwd());

    // P2-14: MCP protocolVersion 协商
    const unsupportedInit = handleRpc(
      { jsonrpc: "2.0", id: 901, method: "initialize", params: { protocolVersion: "2099-01-01" } },
      realWiki,
    );
    expect((unsupportedInit?.result as { protocolVersion?: string })?.protocolVersion).toBe("2025-06-18");
    const olderInit = handleRpc(
      { jsonrpc: "2.0", id: 902, method: "initialize", params: { protocolVersion: "2024-11-05" } },
      realWiki,
    );
    expect((olderInit?.result as { protocolVersion?: string })?.protocolVersion).toBe("2024-11-05");

    // P2-10: wiki_search 与 CLI 严格遵守总条数上限（limit=1 返回 1 条，limit=50 不超过 50 条）
    const limit1Res = handleRpc(
      {
        jsonrpc: "2.0",
        id: 903,
        method: "tools/call",
        params: { name: "wiki_search", arguments: { query: "tp", limit: 1 } },
      },
      realWiki,
    );
    const rpcText = (res: ReturnType<typeof handleRpc>) =>
      (res?.result as { content?: { text: string }[] } | undefined)?.content?.[0]?.text ?? "[]";
    const limit1Hits = JSON.parse(rpcText(limit1Res)) as { id: string }[];
    expect(limit1Hits).toHaveLength(1);
    expect(limit1Hits[0]?.id).toBe("tensor-parallel");

    const limit50Res = handleRpc(
      {
        jsonrpc: "2.0",
        id: 904,
        method: "tools/call",
        params: { name: "wiki_search", arguments: { query: "tp", limit: 50 } },
      },
      realWiki,
    );
    const limit50Hits = JSON.parse(rpcText(limit50Res)) as { id: string }[];
    expect(limit50Hits.length).toBeLessThanOrEqual(50);

    // P2-5 & P2-11: wiki-find 保留 --enable-chunked-prefill 等参数名作为查询词，且拒绝非法 --limit
    const cliOut: string[] = [];
    const cliErr: string[] = [];
    expect(
      runWikiFindCli(["--enable-chunked-prefill", "--json"], realWiki, {
        out: (s) => cliOut.push(s),
        err: (s) => cliErr.push(s),
      }),
    ).toBe(0);
    expect(JSON.parse(cliOut[0] ?? "[]").length).toBeGreaterThan(0);

    for (const badLimit of ["0", "-1", "abc", "51"]) {
      expect(
        runWikiFindCli(["tp", "--limit", badLimit, "--json"], realWiki, { out: () => {}, err: () => {} }),
      ).toBe(2);
    }

    // P2-12 & P2-13: legacyIds 解析（getPage + neighbors），未知页 ID 返回 isError / 非零退出码，零边已知页仍返回 []
    const legacyPage = handleRpc(
      {
        jsonrpc: "2.0",
        id: 905,
        method: "tools/call",
        params: { name: "wiki_get_page", arguments: { id: "gap-a5164fe10fa9184412f8" } },
      },
      realWiki,
    );
    expect(legacyPage?.result).toMatchObject({ isError: false });
    const legacyNeighbors = handleRpc(
      {
        jsonrpc: "2.0",
        id: 906,
        method: "tools/call",
        params: { name: "wiki_neighbors", arguments: { id: "gap-a5164fe10fa9184412f8" } },
      },
      realWiki,
    );
    expect(legacyNeighbors?.result).toMatchObject({ isError: false });
    expect(JSON.parse(rpcText(legacyNeighbors)).length).toBeGreaterThan(0);

    const unknownNeighbors = handleRpc(
      {
        jsonrpc: "2.0",
        id: 907,
        method: "tools/call",
        params: { name: "wiki_neighbors", arguments: { id: "unknown-qa-page" } },
      },
      realWiki,
    );
    expect(unknownNeighbors?.result).toMatchObject({ isError: true });
    expect(
      runWikiFindCli(["--neighbors", "unknown-qa-page", "--json"], realWiki, {
        out: () => {},
        err: () => {},
      }),
    ).toBe(1);
    expect(wiki().neighbors("kv-cache-spec")).toEqual([]);

    // P3-16: 保留完整配置命名空间 displayTitle（如 stair_config.absolute_balance_threshold）
    const stairHits = realWiki.search("stair_config.absolute_balance_threshold", 5);
    expect(stairHits[0]?.title).toBe("stair_config.absolute_balance_threshold");

    // Round-2 P2: ascend_plan_deploy 显式区分未实测 hcclTotalMaterializedMiB (null)、配置总和与条件复用下界
    const hcclPlanRes = handleRpc(
      {
        jsonrpc: "2.0",
        id: 908,
        method: "tools/call",
        params: {
          name: "ascend_plan_deploy",
          arguments: {
            model: "qwen3-30b-a3b",
            cardId: "a2-64g",
            tpSize: 4,
            dpSize: 1,
            enableEp: true,
            weightPrecision: "w8a8_dynamic",
            version: "v0.34.0",
          },
        },
      },
      realWiki,
    );
    const hcclPlanJson = JSON.parse(rpcText(hcclPlanRes)) as {
      hcclTotalMaterializedMiB: number | null;
      hcclConfiguredTotalMiB: number;
      hcclConditionalReuseLowerBoundMiB: number;
    };
    expect(hcclPlanJson.hcclTotalMaterializedMiB).toBeNull();
    expect(hcclPlanJson.hcclConfiguredTotalMiB).toBe(1250);
    expect(hcclPlanJson.hcclConditionalReuseLowerBoundMiB).toBe(450);
  });

  it("P2-01: ascend_reconcile_startup_log 清洗闭合 HTML 注释与控制字符、执行 UTF-8 字节上限并保留真实 OOM 识别", () => {
    const parsePayload = (res: ReturnType<typeof handleRpc>) => {
      const result = res?.result as { isError?: boolean; content?: { text: string }[] } | undefined;
      return {
        isError: result?.isError ?? false,
        text: result?.content?.[0]?.text ?? "",
      };
    };

    const baseWeightLog = "INFO [Rank 0] Model loading took 15.29 GiB and 10.1 seconds";

    // ① 闭合 HTML/XML 注释中的伪造 OOM 不应产生假 oom-risk
    const commentedRes = parsePayload(
      handleRpc(
        {
          jsonrpc: "2.0",
          id: 1001,
          method: "tools/call",
          params: {
            name: "ascend_reconcile_startup_log",
            arguments: {
              model: "qwen3-8b",
              cardId: "a2-64g",
              tpSize: 1,
              logText: `${baseWeightLog}\n<!-- mock: NPU out of memory -->`,
            },
          },
        },
        wiki,
      ),
    );
    expect(commentedRes.isError).toBe(false);
    const commentedJson = JSON.parse(commentedRes.text) as { overallStatus: string; logErrors: string[] };
    expect(commentedJson.overallStatus).toBe("partial");
    expect(commentedJson.logErrors).toEqual([]);

    // ② ANSI 转义、C0 控制字符与不可见 Unicode 格式字符清洗后保留 Rank 与换行，正常对账
    const controlRes = parsePayload(
      handleRpc(
        {
          jsonrpc: "2.0",
          id: 1002,
          method: "tools/call",
          params: {
            name: "ascend_reconcile_startup_log",
            arguments: {
              model: "qwen3-8b",
              cardId: "a2-64g",
              tpSize: 1,
              logText:
                "\x1b[32mINFO [Rank 0] Model\u200b loading took 15.29 GiB and 10.1 seconds\x07\x1b[0m\r\nINFO [Rank 0] Available KV cache memory: 36.20 GiB\x00",
            },
          },
        },
        wiki,
      ),
    );
    expect(controlRes.isError).toBe(false);
    const controlJson = JSON.parse(controlRes.text) as {
      overallStatus: string;
      selectedRankLabel: string | null;
      logErrors: string[];
    };
    expect(controlJson.overallStatus).not.toBe("oom-risk");
    expect(controlJson.selectedRankLabel).toBe("Rank 0");
    expect(controlJson.logErrors).toEqual([]);

    // ③ 多字节 CJK 字符数低于 65536 但 UTF-8 字节数超过 65536 必须拒绝
    const oversizedCjkLog = `${baseWeightLog}\n${"汉".repeat(23_000)}`;
    expect(oversizedCjkLog.length).toBeLessThan(65_536);
    expect(Buffer.byteLength(oversizedCjkLog, "utf8")).toBeGreaterThan(65_536);
    const overByteRes = parsePayload(
      handleRpc(
        {
          jsonrpc: "2.0",
          id: 1003,
          method: "tools/call",
          params: {
            name: "ascend_reconcile_startup_log",
            arguments: {
              model: "qwen3-8b",
              cardId: "a2-64g",
              tpSize: 1,
              logText: oversizedCjkLog,
            },
          },
        },
        wiki,
      ),
    );
    expect(overByteRes.isError).toBe(true);
    expect(overByteRes.text).toMatch(/UTF-8|字节|上限/);

    // ③b 含尾部空白/换行的原始输入超过 65536 字节（如 65,539 字节）必须在 trim() 前拒绝
    const prefixWithNewline = `${baseWeightLog}\n`;
    const exactLimitPad = "a".repeat(65_536 - Buffer.byteLength(prefixWithNewline, "utf8"));
    const oversizedWithTrailingWhitespace = `${prefixWithNewline}${exactLimitPad}\n\n\n`;
    expect(Buffer.byteLength(oversizedWithTrailingWhitespace, "utf8")).toBe(65_539);
    expect(Buffer.byteLength(oversizedWithTrailingWhitespace.trim(), "utf8")).toBeLessThanOrEqual(65_536);
    const overTrailingWhitespaceRes = parsePayload(
      handleRpc(
        {
          jsonrpc: "2.0",
          id: 10031,
          method: "tools/call",
          params: {
            name: "ascend_reconcile_startup_log",
            arguments: {
              model: "qwen3-8b",
              cardId: "a2-64g",
              tpSize: 1,
              logText: oversizedWithTrailingWhitespace,
            },
          },
        },
        wiki,
      ),
    );
    expect(overTrailingWhitespaceRes.isError).toBe(true);
    expect(overTrailingWhitespaceRes.text).toMatch(/UTF-8|字节|上限/);

    // ④ 真实 OOM 日志正常识别为 oom-risk
    const realOomRes = parsePayload(
      handleRpc(
        {
          jsonrpc: "2.0",
          id: 1004,
          method: "tools/call",
          params: {
            name: "ascend_reconcile_startup_log",
            arguments: {
              model: "qwen3-8b",
              cardId: "a2-64g",
              tpSize: 1,
              logText: `${baseWeightLog}\nRuntimeError: NPU out of memory. Tried to allocate 1.98 GiB`,
            },
          },
        },
        wiki,
      ),
    );
    expect(realOomRes.isError).toBe(false);
    const realOomJson = JSON.parse(realOomRes.text) as { overallStatus: string; logErrors: string[] };
    expect(realOomJson.overallStatus).toBe("oom-risk");
    expect(realOomJson.logErrors.length).toBeGreaterThan(0);

    // ⑤ 传入退役版本 v0.30.0 时返回显式 versionProvenance（不静默改写）
    const legacyReconRes = parsePayload(
      handleRpc(
        {
          jsonrpc: "2.0",
          id: 1005,
          method: "tools/call",
          params: {
            name: "ascend_reconcile_startup_log",
            arguments: {
              model: "qwen3-8b",
              cardId: "a2-64g",
              tpSize: 1,
              version: "v0.30.0",
              logText: baseWeightLog,
            },
          },
        },
        wiki,
      ),
    );
    expect(legacyReconRes.isError).toBe(false);
    const legacyReconJson = JSON.parse(legacyReconRes.text) as {
      versionProvenance?: { requestedVersion: string; effectiveVersion: string; wasLegacyRedirect: boolean };
    };
    expect(legacyReconJson.versionProvenance).toMatchObject({
      requestedVersion: "v0.30.0",
      effectiveVersion: "v0.34.0",
      wasLegacyRedirect: true,
    });
  });

  it("P2-07: MCP tools/list 清单与 initialize.instructions 保持 7 工具一致（不含已退役 ascend_diagnose_log）", () => {
    const listRes = handleRpc({ jsonrpc: "2.0", id: 1010, method: "tools/list" }, wiki());
    const toolNames = ((listRes?.result as { tools?: { name: string }[] } | undefined)?.tools ?? []).map(
      (t) => t.name,
    );
    expect(toolNames).toHaveLength(7);
    expect(toolNames).toContain("ascend_evaluate_workbench");
    expect(toolNames).not.toContain("ascend_diagnose_log");

    const initRes = handleRpc(
      { jsonrpc: "2.0", id: 1011, method: "initialize", params: { protocolVersion: "2025-06-18" } },
      wiki(),
    );
    const instructions = String(
      (initRes?.result as { instructions?: string } | undefined)?.instructions ?? "",
    );
    for (const name of toolNames) {
      expect(instructions).toContain(name);
    }
    expect(instructions).toContain("7 tools");
    expect(instructions).not.toContain("ascend_diagnose_log");

    const retiredCall = handleRpc(
      {
        jsonrpc: "2.0",
        id: 1012,
        method: "tools/call",
        params: { name: "ascend_diagnose_log", arguments: { rawInput: "EI0002" } },
      },
      wiki(),
    );
    expect(retiredCall?.result).toMatchObject({ isError: true });

    // P2-01: Deleted synthetic WAVE4 demo IDs must be rejected by both ascend_plan_deploy and ascend_reconcile_startup_log
    for (const syntheticId of ["hybrid-kda-gqa", "csa2-sparse-mla", "engram-conditional"] as const) {
      const deployRes = handleRpc(
        {
          jsonrpc: "2.0",
          id: `syn-deploy-${syntheticId}`,
          method: "tools/call",
          params: { name: "ascend_plan_deploy", arguments: { model: syntheticId, cardId: "a3-die64g" } },
        },
        wiki(),
      );
      expect(deployRes?.result).toMatchObject({ isError: true });
      const reconcileRes = handleRpc(
        {
          jsonrpc: "2.0",
          id: `syn-recon-${syntheticId}`,
          method: "tools/call",
          params: {
            name: "ascend_reconcile_startup_log",
            arguments: { model: syntheticId, cardId: "a3-die64g", logText: "GPU KV cache size: 1000 tokens" },
          },
        },
        wiki(),
      );
      expect(reconcileRes?.result).toMatchObject({ isError: true });
    }
  });

  it("Global 3: 18-model MCP parity, ascend_evaluate_workbench (mixed + pd + redaction), and English metadata", async () => {
    await preloadWorkbenchEngine();
    expect(CATALOG_PRESET_IDS).toHaveLength(18);

    // Every single one of the 18 catalog models is accepted by ascend_plan_deploy
    for (const presetId of CATALOG_PRESET_IDS) {
      const res = handleRpc(
        {
          jsonrpc: "2.0",
          id: `deploy-${presetId}`,
          method: "tools/call",
          params: {
            name: "ascend_plan_deploy",
            arguments: { model: presetId, cardId: "a3-die64g", tpSize: 8 },
          },
        },
        wiki,
      );
      const result = res?.result as { isError?: boolean; content?: { text: string }[] } | undefined;
      expect(result?.isError, `preset ${presetId}: ${result?.content?.[0]?.text}`).toBe(false);
      const body = JSON.parse(result?.content?.[0]?.text ?? "{}");
      expect(body.keyMetrics.modelId).toBe(presetId);
      expect(body.stages).toHaveLength(7);
    }

    // ascend_evaluate_workbench strictly requires explicit model (never silently defaults to glm-5.2-challenge)
    const omittedModel = handleRpc(
      {
        jsonrpc: "2.0",
        id: 2001,
        method: "tools/call",
        params: { name: "ascend_evaluate_workbench", arguments: { cardId: "a3-die64g" } },
      },
      wiki,
    );
    expect(omittedModel?.result).toMatchObject({ isError: true });

    // ascend_evaluate_workbench mixed topology with 2-version ascendSupport matrix + per-rank HBM ledger
    const mixedRes = handleRpc(
      {
        jsonrpc: "2.0",
        id: 2002,
        method: "tools/call",
        params: {
          name: "ascend_evaluate_workbench",
          arguments: {
            model: "qwen3.5-397b-a17b",
            cardId: "a3-die64g",
            topology: "mixed",
            version: "v0.34.0",
            weightPrecision: "w8a8_dynamic",
            tpSize: 8,
            enableEp: true,
            gpuMemoryUtilization: 0.9,
            maxModelLen: 16384,
          },
        },
      },
      wiki,
    );
    const mixedResult = mixedRes?.result as { isError?: boolean; content?: { text: string }[] };
    expect(mixedResult.isError, mixedResult.content?.[0]?.text).toBe(false);
    const mixedJson = JSON.parse(mixedResult.content?.[0]?.text ?? "{}");
    expect(mixedJson.effectiveVersion).toBe("v0.34.0");
    expect(mixedJson.perRankHbmLedger.primary.ranks).toHaveLength(8);
    expect(mixedJson.perRankHbmLedger.primaryStageBreakdownGiB.weightsGiB).toBeGreaterThan(0);
    expect(Object.keys(mixedJson.ascendSupportByVersion)).toEqual(["v0.34.0", "main"]);
    expect(typeof mixedJson.simulationEligibility.canBoot).toBe("boolean");
    expect(typeof mixedJson.simulationEligibility.canSimulateLive).toBe("boolean");
    expect(typeof mixedJson.cliAndExport.canExportDeployPack).toBe("boolean");

    // ascend_evaluate_workbench PD topology
    const pdRes = handleRpc(
      {
        jsonrpc: "2.0",
        id: 2003,
        method: "tools/call",
        params: {
          name: "ascend_evaluate_workbench",
          arguments: {
            model: "qwen3-30b-a3b",
            cardId: "a3-die64g",
            topology: "pd",
            version: "v0.34.0",
            weightPrecision: "w8a8_dynamic",
            tpSize: 4,
            enableEp: true,
            prefillInstances: 1,
            decodeInstances: 1,
            decodeTpSize: 4,
          },
        },
      },
      wiki,
    );
    const pdResult = pdRes?.result as { isError?: boolean; content?: { text: string }[] };
    expect(pdResult.isError, pdResult.content?.[0]?.text).toBe(false);
    const pdJson = JSON.parse(pdResult.content?.[0]?.text ?? "{}");
    expect(pdJson.effectiveConfig.topology).toBe("pd");
    expect(pdJson.perRankHbmLedger.decode.ranks).toHaveLength(4);
    expect(pdJson.cliAndExport.cliCommands.prefill).toContain("kv_producer");
    expect(pdJson.cliAndExport.cliCommands.decode).toContain("kv_consumer");

    // Asymmetric P/D weight precisions emit distinct role weight paths & unbinding GLM-5.2 via empty weightRevision
    const asymPdMcpRes = handleRpc(
      {
        jsonrpc: "2.0",
        id: 20031,
        method: "tools/call",
        params: {
          name: "ascend_evaluate_workbench",
          arguments: {
            model: "qwen3-8b",
            topology: "pd",
            cardId: "950dt-128g",
            tpSize: 1,
            decodeTpSize: 1,
            weightPrecision: "w8a8_dynamic",
            decodeWeightPrecision: "w4a8",
            maxModelLen: 8192,
          },
        },
      },
      wiki,
    );
    const asymPdRolePathJson = JSON.parse(
      (asymPdMcpRes?.result as { content?: { text: string }[] })?.content?.[0]?.text ?? "{}",
    );
    expect(asymPdRolePathJson.cliAndExport.cliCommands.prefill).toContain("/mnt/weight/prefill-model");
    expect(asymPdRolePathJson.cliAndExport.cliCommands.decode).toContain("/mnt/weight/decode-model");

    const glmUnbindRes = handleRpc(
      {
        jsonrpc: "2.0",
        id: 20032,
        method: "tools/call",
        params: {
          name: "ascend_evaluate_workbench",
          arguments: {
            model: "glm-5.2-challenge",
            cardId: "a3-die64g",
            tpSize: 16,
            maxModelLen: 8192,
            weightRevision: "",
          },
        },
      },
      wiki,
    );
    const glmUnbindJson = JSON.parse(
      (glmUnbindRes?.result as { content?: { text: string }[] })?.content?.[0]?.text ?? "{}",
    );
    expect(glmUnbindJson.model.quantSource).toBe("uniform-estimate");
    expect(glmUnbindJson.model.weightRevision).toBeNull();

    // Custom HF config.json secret redaction in ascend_evaluate_workbench
    const rawSecret = "hf_secretWorkbenchToken1234567890";
    const customWbRes = handleRpc(
      {
        jsonrpc: "2.0",
        id: 2004,
        method: "tools/call",
        params: {
          name: "ascend_evaluate_workbench",
          arguments: {
            cardId: "a2-64g",
            tpSize: 1,
            model: {
              model_type: "qwen3",
              architectures: [`Qwen3ForCausalLM ${rawSecret}`],
              hidden_size: 4096,
              intermediate_size: 12288,
              num_hidden_layers: 36,
              num_attention_heads: 32,
              num_key_value_heads: 8,
              vocab_size: 151936,
              max_position_embeddings: 32768,
            },
          },
        },
      },
      wiki,
    );
    const customWbText =
      (customWbRes?.result as { content?: { text: string }[] } | undefined)?.content?.[0]?.text ?? "";
    expect(customWbText).not.toContain(rawSecret);

    // wiki_search and wiki_get_page expose deterministic asciiAliases and enSummary
    const hitRes = handleRpc(
      {
        jsonrpc: "2.0",
        id: 2005,
        method: "tools/call",
        params: { name: "wiki_search", arguments: { query: "block-table" } },
      },
      wiki(),
    );
    const hits = JSON.parse(
      (hitRes?.result as { content?: { text: string }[] } | undefined)?.content?.[0]?.text ?? "[]",
    ) as Array<{ id: string; asciiAliases: string[]; enSummary: string }>;
    expect(hits[0]?.id).toBe("block-table");
    expect(hits[0]?.asciiAliases).toContain("block-table");
    expect(hits[0]?.enSummary).toContain("Block Table");

    const pageRes = handleRpc(
      {
        jsonrpc: "2.0",
        id: 2006,
        method: "tools/call",
        params: { name: "wiki_get_page", arguments: { id: "block-table" } },
      },
      wiki(),
    );
    const pageContent = (pageRes?.result as { content?: { text: string }[] } | undefined)?.content ?? [];
    expect(pageContent[0]?.text).toBe("块表正文");
    expect(JSON.parse(pageContent[1]?.text ?? "{}")).toMatchObject({
      id: "block-table",
      asciiAliases: expect.arrayContaining(["block-table"]),
    });

    // Review #164 regressions:
    // (1) Extended 32-model preset speculativeConfig redaction in cliHint
    const extSpecRes = handleRpc(
      {
        jsonrpc: "2.0",
        id: 2010,
        method: "tools/call",
        params: {
          name: "ascend_plan_deploy",
          arguments: {
            model: "qwen3.5-9b",
            cardId: "a2-64g",
            tpSize: 1,
            speculativeConfig: { method: "mtp", api_key: "TEST_CANARY_SPEC", host: "192.0.2.45" },
          },
        },
      },
      wiki,
    );
    const extSpecText =
      (extSpecRes?.result as { content?: { text: string }[] } | undefined)?.content?.[0]?.text ?? "";
    expect(extSpecText).not.toContain("TEST_CANARY_SPEC");
    expect(extSpecText).not.toContain("192.0.2.45");

    // (3) Stage breakdown conservation (zero KV pool double-counting)
    const stageRes = handleRpc(
      {
        jsonrpc: "2.0",
        id: 2011,
        method: "tools/call",
        params: {
          name: "ascend_evaluate_workbench",
          arguments: { model: "qwen3-8b", cardId: "a2-64g", tpSize: 1, gpuMemoryUtilization: 0.92 },
        },
      },
      wiki,
    );
    const stageJson = JSON.parse(
      (stageRes?.result as { content?: { text: string }[] } | undefined)?.content?.[0]?.text ?? "{}",
    );
    const sb = stageJson.perRankHbmLedger.primaryStageBreakdownGiB;
    expect(sb.nonTorchRuntimeGiB).toBeLessThan(sb.kvPoolGiB);
    expect(
      Math.abs(sb.weightsGiB + sb.activationPeakGiB + sb.nonTorchRuntimeGiB + sb.kvPoolGiB - sb.budgetGiB),
    ).toBeLessThan(0.15);

    // (4) Canonical GLM52_CHALLENGE_ID ("glm-5.2-w8a8-challenge") and legacy alias both succeed
    for (const challengeId of ["glm-5.2-w8a8-challenge", "glm-5.2-challenge"]) {
      const chRes = handleRpc(
        {
          jsonrpc: "2.0",
          id: `ch-${challengeId}`,
          method: "tools/call",
          params: {
            name: "ascend_evaluate_workbench",
            arguments: { model: challengeId, cardId: "a3-die64g", tpSize: 8, enableEp: true },
          },
        },
        wiki,
      );
      expect(chRes?.result).toMatchObject({ isError: false });
    }

    // (5) Dense model PD with decodeEnableEp: true gates EP off cleanly in effectiveConfig & ascendSupport
    const densePdRes = handleRpc(
      {
        jsonrpc: "2.0",
        id: 2012,
        method: "tools/call",
        params: {
          name: "ascend_evaluate_workbench",
          arguments: {
            model: "qwen3-32b",
            cardId: "a3-die64g",
            topology: "pd",
            version: "v0.34.0",
            tpSize: 4,
            decodeTpSize: 4,
            decodeEnableEp: true,
          },
        },
      },
      wiki,
    );
    const densePdJson = JSON.parse(
      (densePdRes?.result as { content?: { text: string }[] } | undefined)?.content?.[0]?.text ?? "{}",
    );
    expect(densePdJson.effectiveConfig.decodeEnableEp).toBe(false);
    expect(
      densePdJson.ascendSupportByVersion["v0.34.0"].decode.features.some(
        (f: { key: string }) => f.key === "EP",
      ),
    ).toBe(false);

    // (6) Explicit includeVisionEncoder: false does NOT falsely block canExportDeployPack
    const noVitRes = handleRpc(
      {
        jsonrpc: "2.0",
        id: 2013,
        method: "tools/call",
        params: {
          name: "ascend_evaluate_workbench",
          arguments: {
            model: "qwen3-8b",
            cardId: "a2-64g",
            tpSize: 1,
            version: "v0.32.0rc",
            includeVisionEncoder: false,
          },
        },
      },
      wiki,
    );
    const noVitJson = JSON.parse(
      (noVitRes?.result as { content?: { text: string }[] } | undefined)?.content?.[0]?.text ?? "{}",
    );
    expect(noVitJson.versionProvenance).toMatchObject({
      requestedVersion: "v0.32.0rc",
      effectiveVersion: "v0.34.0",
      versionSource: "legacy-redirect",
    });
    expect(noVitJson.cliAndExport.canExportDeployPack).toBe(true);

    // (7) Multi-instance totalRanksInRole reports ranksPerInstance * instancesInRole
    const multiInstRes = handleRpc(
      {
        jsonrpc: "2.0",
        id: 2014,
        method: "tools/call",
        params: {
          name: "ascend_evaluate_workbench",
          arguments: {
            model: "qwen3-8b",
            cardId: "a2-64g",
            topology: "mixed",
            tpSize: 2,
            instanceCount: 3,
          },
        },
      },
      wiki,
    );
    const multiInstJson = JSON.parse(
      (multiInstRes?.result as { content?: { text: string }[] } | undefined)?.content?.[0]?.text ?? "{}",
    );
    expect(multiInstJson.versionProvenance).toMatchObject({
      effectiveVersion: "v0.34.0",
      versionSource: "default",
    });
    expect(multiInstJson.perRankHbmLedger.primary).toMatchObject({
      instancesInRole: 3,
      ranksPerInstance: 2,
      totalRanksInRole: 6,
    });

    // (8) Extended preset speculativeConfig preserves numeric arrays without stringification (no calc-invalid-speculative-config)
    const extSpecArrRes = handleRpc(
      {
        jsonrpc: "2.0",
        id: 2015,
        method: "tools/call",
        params: {
          name: "ascend_plan_deploy",
          arguments: {
            model: "deepseek-v4-1-flash",
            cardId: "a3-die64g",
            tpSize: 4,
            speculativeConfig: {
              method: "ngram",
              num_speculative_tokens: 2,
              rejection_sample_method: "synthetic",
              synthetic_acceptance_rates: [0.8, 0.5],
            },
          },
        },
      },
      wiki,
    );
    expect(extSpecArrRes?.result).toMatchObject({ isError: false });
    const extSpecArrText =
      (extSpecArrRes?.result as { content?: { text: string }[] } | undefined)?.content?.[0]?.text ?? "";
    expect(extSpecArrText).not.toContain("calc-invalid-speculative-config");
    expect(JSON.parse(extSpecArrText).cliHint).toContain('"synthetic_acceptance_rates":[0.8,0.5]');

    // (9) Published workbench JSON schema includes both canonical glm-5.2-w8a8-challenge and alias glm-5.2-challenge
    const listRes = handleRpc({ jsonrpc: "2.0", id: 2016, method: "tools/list" }, wiki);
    const listResult = listRes?.result as
      | {
          tools: Array<{
            name: string;
            inputSchema: { properties: { model: { oneOf: Array<{ enum?: string[] }> } } };
          }>;
        }
      | undefined;
    const wbTool = listResult?.tools.find((t) => t.name === "ascend_evaluate_workbench") as
      | {
          name: string;
          inputSchema: {
            additionalProperties?: boolean;
            properties: { model: { oneOf: Array<{ enum?: string[] }> } };
          };
        }
      | undefined;
    const wbModelEnum = wbTool?.inputSchema.properties.model.oneOf[0]?.enum ?? [];
    expect(wbModelEnum).toContain("glm-5.2-w8a8-challenge");
    expect(wbModelEnum).toContain("glm-5.2-challenge");
    expect(wbTool?.inputSchema.additionalProperties).toBe(false);

    // (10) Asymmetric PD Decode pool fields pass .strict(), unknown keys still fail, and ascendSupportByVersion uses Decode's actual card/precision
    const asymPdRes = handleRpc(
      {
        jsonrpc: "2.0",
        id: 2017,
        method: "tools/call",
        params: {
          name: "ascend_evaluate_workbench",
          arguments: {
            model: "qwen3-8b",
            topology: "pd",
            cardId: "a3-die64g",
            weightPrecision: "bf16",
            tpSize: 2,
            prefillInstances: 1,
            decodeInstances: 1,
            decodeCardId: "a2-64g",
            decodeWeightPrecision: "w8a8",
            decodeTotalDeviceGiB: 60,
            decodeTpSize: 2,
            decodeDpSize: 1,
            decodeDpLocalSize: 1,
            decodeCudagraphMode: "NONE",
            decodeEnforceEager: true,
            decodeNumSpecTokens: 2,
          },
        },
      },
      wiki,
    );
    expect(asymPdRes?.result).toMatchObject({ isError: false });
    const asymPdJson = JSON.parse(
      (asymPdRes?.result as { content?: { text: string }[] } | undefined)?.content?.[0]?.text ?? "{}",
    );
    expect(asymPdJson.effectiveConfig).toMatchObject({
      cardId: "a3-die64g",
      weightPrecision: "bf16",
      decodeCardId: "a2-64g",
      decodeWeightPrecision: "w8a8",
      decodeTotalDeviceGiB: 60,
      decodeDpLocalSize: 1,
      decodeCudagraphMode: "NONE",
      decodeEnforceEager: true,
      decodeNumSpecTokens: 2,
    });
    expect(asymPdJson.ascendSupportByVersion["v0.34.0"].primary.hardware).toBe("A3");
    expect(asymPdJson.ascendSupportByVersion["v0.34.0"].decode.hardware).toBe("A2");
    expect(asymPdJson.perRankHbmLedger.decodeStageBreakdownGiB.totalHbmGiB).toBe(60);

    // Invalid decodeDpLocalSize (3 does not divide 4) is NOT echoed as effective; oversized decodeTotalDeviceGiB echoes effective ledger HBM
    const normRes = handleRpc(
      {
        jsonrpc: "2.0",
        id: 2019,
        method: "tools/call",
        params: {
          name: "ascend_evaluate_workbench",
          arguments: {
            model: "qwen3-8b",
            topology: "pd",
            cardId: "a3-die64g",
            tpSize: 2,
            decodeTpSize: 2,
            decodeDpSize: 4,
            decodeDpLocalSize: 3,
            decodeTotalDeviceGiB: 100,
          },
        },
      },
      wiki,
    );
    const normJson = JSON.parse(
      (normRes?.result as { content?: { text: string }[] } | undefined)?.content?.[0]?.text ?? "{}",
    );
    expect(normJson.effectiveConfig.decodeDpLocalSize).toBeUndefined();
    expect(normJson.effectiveConfig.decodeTotalDeviceGiB).toBe(
      normJson.perRankHbmLedger.decodeStageBreakdownGiB.totalHbmGiB,
    );

    const bogusKeyRes = handleRpc(
      {
        jsonrpc: "2.0",
        id: 2018,
        method: "tools/call",
        params: {
          name: "ascend_evaluate_workbench",
          arguments: {
            model: "qwen3-8b",
            cardId: "a3-die64g",
            decodeBogusUnknownField: 123,
          },
        },
      },
      wiki,
    );
    expect(bogusKeyRes?.result).toMatchObject({ isError: true });
  }, 30_000);
});
