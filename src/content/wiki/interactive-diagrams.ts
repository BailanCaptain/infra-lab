import { type ComponentType, type LazyExoticComponent, lazy } from "react";
import {
  ACL_GRAPH_MODE_BUDGET_APPROVED_SHA256,
  CHUNKED_PREFILL_BUDGET_GAME_APPROVED_SHA256,
  CONTEXT_PARALLEL_FIG_INTERLEAVE_SLOTS_APPROVED_SHA256,
  MEM_PROF_FIG_QWEN3_WATERFALL_APPROVED_SHA256,
  MOE_ROUTER_CALC_QWEN3_APPROVED_SHA256,
  PREFIX_CACHING_FIG_AGENT_TREE_APPROVED_SHA256,
  ROOFLINE_MATMUL_INTENSITY_APPROVED_SHA256,
  SPECULATIVE_DECODING_APPROVED_SHA256,
  TOKEN_BPE_APPROVED_SHA256,
} from "./interactive-diagram-hashes";
import type { InteractiveDiagramProps } from "./WikiEduSandboxShell";

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98,
  0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8,
  0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819,
  0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
  0xc67178f2,
]);

const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

/**
 * 纯 TypeScript 同步 FIPS 180-4 UTF-8 SHA-256，供浏览器渲染期同步核对人工注册图与审定 SVG 版本指纹。
 */
export function sha256Hex(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + K[i]! + w[i]!) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7].map((v) => v.toString(16).padStart(8, "0")).join("");
}

export interface InteractiveDiagramRegistration {
  readonly id: string;
  /** 绑定人工审定时对应静态 SVG（LF 归一后）的精确 SHA-256；候选预览或正式图变更时自动退回真实静态 SVG */
  readonly approvedSvgSha256: string;
  readonly kickerTag: string;
  readonly kickerTitle: string;
  readonly question: string;
  readonly toolbarLabel: string;
  /** 对应各沙盘默认首帧舞台精确宽高比，确保 Suspense 替换零跳动 */
  readonly stageAspectRatio: string;
  readonly Component: LazyExoticComponent<ComponentType<InteractiveDiagramProps>>;
  readonly preload: () => Promise<void>;
}

const VALID_DIAGRAM_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export {
  ACL_GRAPH_MODE_BUDGET_APPROVED_SHA256,
  CHUNKED_PREFILL_BUDGET_GAME_APPROVED_SHA256,
  CONTEXT_PARALLEL_FIG_INTERLEAVE_SLOTS_APPROVED_SHA256,
  MEM_PROF_FIG_QWEN3_WATERFALL_APPROVED_SHA256,
  MOE_ROUTER_CALC_QWEN3_APPROVED_SHA256,
  PREFIX_CACHING_FIG_AGENT_TREE_APPROVED_SHA256,
  ROOFLINE_MATMUL_INTENSITY_APPROVED_SHA256,
  SPECULATIVE_DECODING_APPROVED_SHA256,
  TOKEN_BPE_APPROVED_SHA256,
};

interface LazyInteractiveDiagramEntry {
  readonly Component: LazyExoticComponent<ComponentType<InteractiveDiagramProps>>;
  readonly preload: () => Promise<void>;
}

function createLazyInteractiveDiagram(
  loader: () => Promise<{ default: ComponentType<InteractiveDiagramProps> }>,
): LazyInteractiveDiagramEntry {
  let resolved: { default: ComponentType<InteractiveDiagramProps> } | undefined;
  let inflight: Promise<{ default: ComponentType<InteractiveDiagramProps> }> | undefined;

  const loadModule = (): Promise<{ default: ComponentType<InteractiveDiagramProps> }> => {
    if (resolved) return Promise.resolve(resolved);
    if (!inflight) {
      inflight = loader()
        .then((mod) => {
          resolved = mod;
          return mod;
        })
        .catch((err: unknown) => {
          inflight = undefined;
          throw err;
        });
    }
    return inflight;
  };

  const Component = lazy(() => {
    if (resolved) {
      const mod = resolved;
      return {
        // biome-ignore lint/suspicious/noThenProperty: React 19 lazy() requires a synchronous Thenable after preload during Vitest SSR renderToStaticMarkup
        then(onfulfilled) {
          return Promise.resolve(onfulfilled ? onfulfilled(mod) : (mod as never));
        },
      } as PromiseLike<{ default: ComponentType<InteractiveDiagramProps> }> as Promise<{
        default: ComponentType<InteractiveDiagramProps>;
      }>;
    }
    return loadModule();
  });

  const preload = async (): Promise<void> => {
    await loadModule();
  };

  return { Component, preload };
}

/**
 * 人工代码审查的编译期静态白名单注册表（精选 9 座高直觉几何交互沙盘）：
 * 仅保留真正具备动态图形因果且零事实偏差的交互组件；其余 25 张已退回或重绘为高清静态 SVG。
 * 9 座沙盘全部通过 React.lazy 按需独立拆包，常规无沙盘 Wiki 页零静态导入开销。
 */
const INTERACTIVE_2D_REGISTRY: ReadonlyMap<string, InteractiveDiagramRegistration> = new Map([
  [
    "chunked-prefill-fig-budget-game",
    {
      id: "chunked-prefill-fig-budget-game",
      approvedSvgSha256: CHUNKED_PREFILL_BUDGET_GAME_APPROVED_SHA256,
      kickerTag: "连续调参权衡",
      kickerTitle: "Chunked Prefill（6,000 词长提问 × 预算与投机槽位跷跷板）",
      question: "一条 6,000 字长提问插队时，把预算切薄为什么能让老用户更丝滑、却把新请求首字推晚？",
      toolbarLabel: "Chunked Prefill 预算、并发与投机槽位控制",
      stageAspectRatio: "840 / 246",
      ...createLazyInteractiveDiagram(() =>
        import("./ChunkedPrefillInteractive").then((m) => ({ default: m.ChunkedPrefillInteractive })),
      ),
    },
  ],
  [
    "acl-graph-fig-mode-budget",
    {
      id: "acl-graph-fig-mode-budget",
      approvedSvgSha256: ACL_GRAPH_MODE_BUDGET_APPROVED_SHA256,
      kickerTag: "交互沙盘 · 910B3 实测显存账",
      kickerTitle: "ACLGraph 图捕获 × gpu_memory_utilization (u)",
      question: "为什么把 u 调高到 0.90 过了试跑与分段图，却在 FULL 录图期 OOM？",
      toolbarLabel: "ACLGraph 捕获模式、实测机型与显存利用率沙盘控制",
      stageAspectRatio: "840 / 272",
      ...createLazyInteractiveDiagram(() =>
        import("./AclGraphModeInteractive").then((m) => ({ default: m.AclGraphModeInteractive })),
      ),
    },
  ],
  [
    "token-bpe",
    {
      id: "token-bpe",
      approvedSvgSha256: TOKEN_BPE_APPROVED_SHA256,
      kickerTag: "交互沙盘 · 逐对归并演化",
      kickerTitle: "字节级 BPE 分词（每步仅合并排名最前的 1 对）",
      question: "为什么常见词能合并成 1 个编号，生僻字却会停在半字字节且永不报未知词？",
      toolbarLabel: "字节级 BPE 逐轮合并控制",
      stageAspectRatio: "840 / 244",
      ...createLazyInteractiveDiagram(() =>
        import("./TokenBpeInteractive").then((m) => ({ default: m.TokenBpeInteractive })),
      ),
    },
  ],
  [
    "moe-router-calc-qwen3",
    {
      id: "moe-router-calc-qwen3",
      approvedSvgSha256: MOE_ROUTER_CALC_QWEN3_APPROVED_SHA256,
      kickerTag: "交互沙盘 · 路由手算推演",
      kickerTitle: "稀疏 MoE 路由手算（Qwen3-30B-A3B 标准 Softmax Top-k）",
      question: "一层放了上百个专家权重，为什么每个词算起来却跟小模型一样快？",
      toolbarLabel: "MoE 路由四步与 Top-k 参数控制",
      stageAspectRatio: "840 / 246",
      ...createLazyInteractiveDiagram(() =>
        import("./MoeRouterCalcInteractive").then((m) => ({ default: m.MoeRouterCalcInteractive })),
      ),
    },
  ],
  [
    "speculative-decoding",
    {
      id: "speculative-decoding",
      approvedSvgSha256: SPECULATIVE_DECODING_APPROVED_SHA256,
      kickerTag: "交互沙盘 · Greedy K=3 错位核对",
      kickerTitle: "投机解码：草稿连猜 3 词 × 主模型一次批改",
      question: "草稿层猜错会不会把输出带偏？为什么最差也保底进 1 词、全对能进 4 词？",
      toolbarLabel: "投机解码四步演进与三种命中情景控制",
      stageAspectRatio: "840 / 286",
      ...createLazyInteractiveDiagram(() =>
        import("./SpeculativeDecodingInteractive").then((m) => ({
          default: m.SpeculativeDecodingInteractive,
        })),
      ),
    },
  ],
  [
    "roofline-matmul-intensity",
    {
      id: "roofline-matmul-intensity",
      approvedSvgSha256: ROOFLINE_MATMUL_INTENSITY_APPROVED_SHA256,
      kickerTag: "母版 B · 连续调参权衡",
      kickerTitle: "Roofline 算术强度 × 行数 M 与量化位宽",
      question: "为什么单请求 Decode 连芯片 1% 算力都发挥不出来，拼批和 W8A8 怎么破局？",
      toolbarLabel: "Roofline 行数 M 与量化精度调节",
      stageAspectRatio: "840 / 236",
      ...createLazyInteractiveDiagram(() =>
        import("./RooflineMatmulInteractive").then((m) => ({ default: m.RooflineMatmulInteractive })),
      ),
    },
  ],
  [
    "mem-prof-fig-qwen3-waterfall",
    {
      id: "mem-prof-fig-qwen3-waterfall",
      approvedSvgSha256: MEM_PROF_FIG_QWEN3_WATERFALL_APPROVED_SHA256,
      kickerTag: "母版 B · 连续调参权衡",
      kickerTitle: "64 GiB 七级显存扣减瀑布与 1−u 录图余量",
      question: "启动时可用 KV 块数是怎么一级级扣出来的？为什么严禁再手工减一遍 HCCL 缓冲？",
      toolbarLabel: "七级显存扣减瀑布 u 与 TP 调节",
      stageAspectRatio: "860 / 278",
      ...createLazyInteractiveDiagram(() =>
        import("./MemProfWaterfallInteractive").then((m) => ({ default: m.MemProfWaterfallInteractive })),
      ),
    },
  ],
  [
    "context-parallel-fig-interleave-slots",
    {
      id: "context-parallel-fig-interleave-slots",
      approvedSvgSha256: CONTEXT_PARALLEL_FIG_INTERLEAVE_SLOTS_APPROVED_SHA256,
      kickerTag: "交互沙盘 · CP 交错落槽与防重乘",
      kickerTitle: "上下文并行（CP）交错落槽、虚拟块防重乘与显存切分边界",
      question: "为什么虚拟块不再重复乘 PCP，且只有按位置切的主 KV 随 DCP 缩小？",
      toolbarLabel: "CP 典型拓扑预设、交错粒度与观察窗口控制",
      stageAspectRatio: "860 / 242",
      ...createLazyInteractiveDiagram(() =>
        import("./CpInterleaveSlotsInteractive").then((m) => ({ default: m.CpInterleaveSlotsInteractive })),
      ),
    },
  ],
  [
    "prefix-caching-fig-agent-tree",
    {
      id: "prefix-caching-fig-agent-tree",
      approvedSvgSha256: PREFIX_CACHING_FIG_AGENT_TREE_APPROVED_SHA256,
      kickerTag: "交互沙盘 · 块边界悬崖 × Agent 前缀树",
      kickerTitle: "Prefix Caching：256→257 边界骤降与 Agent 多轮树状驱逐",
      question:
        "为什么 256 词全重复反而比 257 词多算 127 词？多轮 Agent 分叉时 vLLM 固定块池与 SGLang 基数树谁被先淘汰？",
      toolbarLabel: "Prefix Caching 边界悬崖与 Agent 多轮前缀树交互控制",
      stageAspectRatio: "860 / 322",
      ...createLazyInteractiveDiagram(() =>
        import("./PrefixCachingTreeInteractive").then((m) => ({ default: m.PrefixCachingTreeInteractive })),
      ),
    },
  ],
]);

export function registeredInteractiveDiagramIds(): readonly string[] {
  return [...INTERACTIVE_2D_REGISTRY.keys()];
}

export async function preloadInteractiveDiagram(id: string): Promise<void> {
  const entry = INTERACTIVE_2D_REGISTRY.get(id);
  if (!entry) return;
  await entry.preload();
}

export function resolveInteractiveDiagram(options: {
  id: string;
  svg: string | undefined;
  /** 默认关闭；ReviewPane 等未发布预览必须保持关闭，始终渲染候选自身清洗后的静态 SVG */
  allowInteractive?: boolean | undefined;
}): InteractiveDiagramRegistration | null {
  if (options.allowInteractive !== true || typeof options.svg !== "string" || !options.svg) {
    return null;
  }
  if (!VALID_DIAGRAM_ID_RE.test(options.id)) return null;
  const entry = INTERACTIVE_2D_REGISTRY.get(options.id);
  if (!entry) return null;
  const normalizedSvg = options.svg.replace(/\r\n/g, "\n");
  if (sha256Hex(normalizedSvg) !== entry.approvedSvgSha256) return null;
  return entry;
}
