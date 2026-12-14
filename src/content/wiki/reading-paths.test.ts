import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import remarkCjkFriendly from "remark-cjk-friendly";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { describe, expect, it } from "vitest";
import { remarkHeadingIds } from "./anchors";
import {
  getReadingStopContext,
  PRIMARY_READING_PATH,
  PRIMARY_READING_STOP_IDS,
  PRIMARY_READING_STOPS,
  READING_PATHS,
} from "./reading-paths";
import registryJson from "./registry.json";
import { registrySchema } from "./schema";

const registry = registrySchema.parse(registryJson);
const pageById = new Map(registry.pages.map((page) => [page.id, page]));
const wikiRoot = resolve(process.cwd(), "wiki");

/** 经 Round 2 拍板冻结的八幕 40 篇严格顺序（防止无依赖边保护的次序如 quantization → roofline 被悄悄调换） */
const FROZEN_40_STOP_IDS = [
  // 第一幕 (4)
  "request-overview",
  "token",
  "embedding",
  "matmul-and-weights",
  // 第二幕 (6)
  "attention-qkv",
  "rope",
  "gqa",
  "mlp-residual-norm",
  "layers-and-hidden",
  "moe",
  // 第三幕 (2)
  "lm-head",
  "sampling",
  // 第四幕 (4)
  "prefill",
  "kv-cache",
  "request-journey",
  "streaming-output",
  // 第五幕 (6)
  "continuous-batching",
  "paged-attention",
  "block-table",
  "chunked-prefill",
  "prefix-caching",
  "vllm-scheduler",
  // 第六幕 (7)
  "hf-model-anatomy",
  "quantization",
  "roofline-and-metrics",
  "hardware-devices",
  "memory-hierarchy-and-data-movement",
  "ai-core",
  "ascend-flash-attention",
  // 第七幕 (6)
  "collective-communication",
  "tensor-parallel",
  "pipeline-parallel",
  "data-parallel",
  "expert-parallel",
  "pd-disaggregation",
  // 第八幕 (5)
  "npu-worker-lifecycle",
  "kv-cache-memory-profiling",
  "ascend-env-and-serve",
  "inference-benchmarking",
  "inference-troubleshooting",
] as const;

/** 全书 40 站已审定的显式顺读出口（共 39 站；末站 inference-troubleshooting 省略，顺读至 `## 对照源码` 前），防止被误删或静默漂移 */
const FROZEN_EXPLICIT_EXITS: Readonly<Record<string, string>> = {
  // 第一幕 (4)
  "request-overview": "接下来怎么读按四幕主线从单层积木走到生产全案",
  token: "落到标准部署与模型变体边界",
  embedding: "词表切分约束与运行期边界核对",
  "matmul-and-weights": "moe嵌入和残差混合也按同一规则算吗",
  // 第二幕 (6)
  "attention-qkv": "昇腾算子执行契约与建层断言边界",
  rope: "旋转参数校验与长上下文边界核对",
  gqa: "昇腾-fia-原生直读与并行配置边界",
  "mlp-residual-norm": "边界与架构变体限幅-swiglu多流残差-mhc-与稀疏专家",
  "layers-and-hidden": "边界与架构变体多流残差-mhc稀疏-moe-与异构层堆叠",
  moe: "通信和专家计算之间交接的行怎样排列",
  // 第三幕 (2)
  "lm-head": "出口通信变体与架构扩展边界",
  sampling: "高阶采样beamlogprobs-与生成式评分延伸导览",
  // 第四幕 (4)
  prefill: "部署参数与请求边界核对",
  "kv-cache": "不是每种-attention-都存完整的-kv",
  "request-journey": "单卡并发的四大痛点与本章阅读路线",
  "streaming-output": "隐藏思考少思考和不思考是同一个开关吗",
  // 第五幕 (6)
  "continuous-batching": "落到昇腾部署2048-默认批预算aclgraph-补齐与扩展调度器边界",
  "paged-attention": "上机部署与排错核对",
  "block-table": "多缓存组与两层块长分配块和内核页为什么可能不同",
  "chunked-prefill": "昇腾启动配置与报错边界核对",
  "prefix-caching": "混合注意力模型的多缓存组边界",
  "vllm-scheduler": "多个-dp-组怎样对齐-prefill-的节奏",
  // 第六幕 (7)
  "hf-model-anatomy": "按危害分级排雷目录级暗坑与上线前-5-秒自检",
  quantization: "昇腾量化上线命令配方与参数入口",
  "roofline-and-metrics": "指标采集与压测核验闭环",
  "hardware-devices": "选卡启动与硬件门禁报错排查",
  "memory-hierarchy-and-data-movement": "存储链路约束与排障核对",
  "ai-core": "混合专家单卡接力一个-token-在-vector-与-cube-间怎样交替",
  "ascend-flash-attention": "算子路由配置与启动报错核对",
  // 第七幕 (6)
  "collective-communication": "moe-通信路线mc2-与-allgather",
  "tensor-parallel": "怎么开昇腾-tp-启动配方与排障速查",
  "pipeline-parallel": "常见场景的-pp-部署配方复制即跑",
  "data-parallel": "常见场景的-dp-部署配方复制即跑",
  "expert-parallel": "怎么开会报什么错与何时别扩-ep",
  "pd-disaggregation": "怎么开昇腾-pd-启动配方与代理联调",
  // 第八幕 (4 explicit + 1 default: inference-troubleshooting)
  "npu-worker-lifecycle": "冷启动步骤在不同硬件与混合状态模型中怎样变化",
  "kv-cache-memory-profiling": "如何选择自动比例与固定字节数",
  "ascend-env-and-serve": "容器挂载与起服常见报错核对",
  "inference-benchmarking": "读-deepinfer-的性能图先弄清哪些工作被计入",
};

type MdAstNode = {
  type: string;
  depth?: number;
  lang?: string;
  data?: { hProperties?: { id?: unknown } };
  children?: MdAstNode[];
};

interface PageAstOutline {
  /** 按文档出现顺序记录的真实 H2 (depth === 2) 锚点 */
  h2Order: string[];
  /** 每个 wiki-scene / wiki-tool 围栏所属的前置 H2 索引（-1 表示位于首个 H2 之前） */
  interactiveFenceH2Indices: { kind: "wiki-scene" | "wiki-tool"; h2Index: number }[];
}

function stripFrontmatter(markdown: string): string {
  const match = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.exec(markdown);
  return match ? markdown.slice(match[0].length) : markdown;
}

/** 复用与阅读器完全一致的 remark AST + remarkHeadingIds 管线，按文档顺序提取真实 H2 与交互围栏位置 */
function extractPageOutline(markdown: string): PageAstOutline {
  const processor = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkMath)
    .use(remarkCjkFriendly)
    .use(remarkHeadingIds);
  const body = stripFrontmatter(markdown);
  const tree = processor.runSync(processor.parse(body)) as unknown as MdAstNode;
  const h2Order: string[] = [];
  const interactiveFenceH2Indices: { kind: "wiki-scene" | "wiki-tool"; h2Index: number }[] = [];
  const walk = (node: MdAstNode) => {
    if (node.type === "heading" && node.depth === 2) {
      const id = node.data?.hProperties?.id;
      if (typeof id === "string" && id.length > 0) h2Order.push(id);
    } else if (node.type === "code" && (node.lang === "wiki-scene" || node.lang === "wiki-tool")) {
      interactiveFenceH2Indices.push({ kind: node.lang, h2Index: h2Order.length - 1 });
    }
    for (const child of node.children ?? []) walk(child);
  };
  walk(tree);
  return { h2Order, interactiveFenceH2Indices };
}

describe("reading-paths · 八幕 40 篇零逆序顺读主干", () => {
  it("严格锁定 4+6+2+4+6+7+6+5 = 40 篇定稿顺序，无重复 ID 且归属幕次一致", () => {
    expect(READING_PATHS).toContain(PRIMARY_READING_PATH);
    expect(PRIMARY_READING_PATH.acts).toHaveLength(8);
    expect(PRIMARY_READING_PATH.acts.map((act) => act.stops.length)).toEqual([4, 6, 2, 4, 6, 7, 6, 5]);
    expect(PRIMARY_READING_STOPS).toHaveLength(40);
    expect(new Set(PRIMARY_READING_STOP_IDS).size).toBe(40);
    expect(PRIMARY_READING_STOP_IDS).toEqual(FROZEN_40_STOP_IDS);

    for (const act of PRIMARY_READING_PATH.acts) {
      for (const stop of act.stops) {
        expect(stop.act).toBe(act.id);
        expect(stop.question.trim().length).toBeGreaterThan(8);
      }
    }
  });

  it("40 个顺读页面 ID 全部存在于 registry.json", () => {
    const missing = PRIMARY_READING_STOP_IDS.filter((id) => !pageById.has(id));
    expect(missing).toEqual([]);
  });

  it("40 篇内部全部 111 条 builds-on 依赖边零逆序（全部指向已读前文）", () => {
    const order = new Map<string, number>(PRIMARY_READING_STOP_IDS.map((id, index) => [id, index]));
    let internalBuildsOnCount = 0;
    const backwardEdges: string[] = [];

    for (const stop of PRIMARY_READING_STOPS) {
      const page = pageById.get(stop.id);
      expect(page).toBeDefined();
      const fromIndex = order.get(stop.id)!;

      for (const rel of page!.relations) {
        if (rel.kind !== "builds-on") continue;
        const toIndex = order.get(rel.to);
        if (toIndex === undefined) continue;
        internalBuildsOnCount += 1;
        if (toIndex >= fromIndex) {
          backwardEdges.push(`${stop.id}(#${fromIndex + 1}) builds-on ${rel.to}(#${toIndex + 1})`);
        }
      }
    }

    expect(internalBuildsOnCount).toBe(111);
    expect(backwardEdges).toEqual([]);
  });

  it("锁定全部显式 extensionStart 集合，并用真实 remark H2 AST 校验相对顺序、核心交互围栏与关键反例前置", () => {
    const actualExplicitExits: Record<string, string> = {};
    const brokenExits: string[] = [];
    const requiredPreExitH2: Readonly<Record<string, string>> = {
      "roofline-and-metrics": "从单算子放到整座模型长上下文-kv-cache稀疏-moe-与立项初筛",
      "pd-disaggregation": "真机实测ascend-910b3-上短输入-pd-首词放大与-eager-组合劣化",
    };
    let sceneCount = 0;
    let toolCount = 0;

    for (const stop of PRIMARY_READING_STOPS) {
      const page = pageById.get(stop.id);
      if (!page) {
        brokenExits.push(`${stop.id}: missing page`);
        continue;
      }
      const md = readFileSync(resolve(wikiRoot, page.file), "utf8");
      const { h2Order, interactiveFenceH2Indices } = extractPageOutline(md);
      const sourceIndex = h2Order.indexOf("对照源码");
      if (sourceIndex < 0) {
        brokenExits.push(`${stop.id}#对照源码 (missing H2)`);
        continue;
      }

      let exitIndex = sourceIndex;
      if (stop.extensionStart !== undefined) {
        actualExplicitExits[stop.id] = stop.extensionStart;
        exitIndex = h2Order.indexOf(stop.extensionStart);
        if (exitIndex < 0) {
          brokenExits.push(`explicit ${stop.id}#${stop.extensionStart} (not an H2)`);
          continue;
        }
        if (exitIndex >= sourceIndex) {
          brokenExits.push(`explicit ${stop.id}#${stop.extensionStart} (must precede 对照源码)`);
        }
      }

      for (const fence of interactiveFenceH2Indices) {
        if (fence.kind === "wiki-scene") sceneCount += 1;
        else toolCount += 1;
        if (fence.h2Index >= exitIndex) {
          brokenExits.push(`${stop.id}: ${fence.kind} appears at/after extensionStart`);
        }
      }

      const requiredSlug = requiredPreExitH2[stop.id];
      if (requiredSlug !== undefined) {
        const reqIndex = h2Order.indexOf(requiredSlug);
        if (reqIndex < 0 || reqIndex >= exitIndex) {
          brokenExits.push(`${stop.id}: required pre-exit H2 #${requiredSlug} missing or after exit`);
        }
      }
    }

    expect(actualExplicitExits).toEqual(FROZEN_EXPLICIT_EXITS);
    expect(brokenExits).toEqual([]);
    expect(sceneCount).toBe(9);
    expect(toolCount).toBe(10);
  });

  it("getReadingStopContext 正确派生首站、中段、末站与线外页面上下文", () => {
    const first = getReadingStopContext("request-overview");
    expect(first?.index).toBe(0);
    expect(first?.total).toBe(40);
    expect(first?.prev).toBeUndefined();
    expect(first?.next?.id).toBe("token");

    const middle = getReadingStopContext("continuous-batching");
    expect(middle?.index).toBe(16);
    expect(middle?.act.number).toBe(5);
    expect(middle?.prev?.id).toBe("streaming-output");
    expect(middle?.next?.id).toBe("paged-attention");

    const last = getReadingStopContext("inference-troubleshooting");
    expect(last?.index).toBe(39);
    expect(last?.prev?.id).toBe("inference-benchmarking");
    expect(last?.next).toBeUndefined();

    expect(getReadingStopContext("glm-5-3-flash-two-node")).toBeUndefined();
  });
});
