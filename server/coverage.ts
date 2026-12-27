import { z } from "zod";
import type { GapSignal } from "../scripts/wiki/gap-ledger";
import {
  citationCheck,
  extractRenderedHastText,
  parseCitationMarkdownAst,
} from "../src/content/wiki/citation-check";

export const COVERAGE_REPORT_INSTRUCTION =
  '回答末尾必须附上隐藏的结构化覆盖状态：<!-- wiki-coverage: {"satisfied":true,"reason":"依据"} -->。satisfied 为 true 表示所问版本与结论有足够本库证据，false 表示材料不足，null 表示无法判明；正文保持自然语言。联网得来的新结论不算已收录。reason 说明范围，不能只凭检索分数判断。';
const reportSchema = z
  .object({ satisfied: z.boolean().nullable(), reason: z.string().trim().min(1).max(2000) })
  .strict();
const legacyUncertainty =
  /(?:现有|已有|当前|所给|本库|库内|这些).{0,12}(?:材料|资料|证据|信息).{0,12}(?:不足|不够|无法|不能)|(?:无法|不能).{0,10}(?:已有|现有|当前|本库).{0,10}(?:判断|确定|确认)/;

function extractReachableMarkerSource(text: string): string {
  const ast = parseCitationMarkdownAst(text);
  type AstNode = {
    type?: string;
    identifier?: string;
    value?: string;
    children?: unknown[];
  };
  const firstDefById = new Map<string, AstNode>();
  const indexDefinitions = (node: AstNode) => {
    if (node.type === "footnoteDefinition" && typeof node.identifier === "string") {
      const id = node.identifier.toUpperCase();
      if (!firstDefById.has(id)) firstDefById.set(id, node);
    }
    for (const child of (node.children as AstNode[] | undefined) ?? []) {
      indexDefinitions(child);
    }
  };
  indexDefinitions(ast as unknown as AstNode);

  const collectRefsOutsideDefs = (node: AstNode, target: string[]) => {
    if (node.type === "footnoteDefinition") return;
    if (node.type === "footnoteReference" && typeof node.identifier === "string") {
      target.push(node.identifier.toUpperCase());
    }
    for (const child of (node.children as AstNode[] | undefined) ?? []) {
      collectRefsOutsideDefs(child, target);
    }
  };

  const rootRefs: string[] = [];
  for (const child of ((ast as unknown as AstNode).children as AstNode[] | undefined) ?? []) {
    collectRefsOutsideDefs(child, rootRefs);
  }

  const footnoteOrder: string[] = [];
  const queued = new Set<string>();
  const enqueue = (id: string) => {
    if (!queued.has(id) && firstDefById.has(id)) {
      queued.add(id);
      footnoteOrder.push(id);
    }
  };
  for (const id of rootRefs) enqueue(id);
  for (let i = 0; i < footnoteOrder.length; i += 1) {
    const defNode = firstDefById.get(footnoteOrder[i]!);
    if (!defNode) continue;
    const childRefs: string[] = [];
    for (const child of (defNode.children as AstNode[] | undefined) ?? []) {
      collectRefsOutsideDefs(child, childRefs);
    }
    for (const cid of childRefs) enqueue(cid);
  }

  const reachableDefNodes = new Set<AstNode>();
  for (const id of footnoteOrder) {
    const defNode = firstDefById.get(id);
    if (defNode) reachableDefNodes.add(defNode);
  }

  const BLOCK_NODE_TYPES = new Set([
    "paragraph",
    "heading",
    "blockquote",
    "list",
    "listItem",
    "table",
    "tableRow",
    "thematicBreak",
  ]);
  const chunks: string[] = [];
  const emitNestedReachableDefsOnly = (node: AstNode) => {
    for (const child of (node.children as AstNode[] | undefined) ?? []) {
      if (child.type === "footnoteDefinition") {
        emitNode(child);
      } else {
        emitNestedReachableDefsOnly(child);
      }
    }
  };
  const emitNode = (node: AstNode) => {
    if (node.type === "code" || node.type === "inlineCode" || node.type === "definition") return;
    if (node.type === "footnoteDefinition") {
      if (reachableDefNodes.has(node)) {
        for (const child of (node.children as AstNode[] | undefined) ?? []) emitNode(child);
        chunks.push("\n");
      } else {
        emitNestedReachableDefsOnly(node);
      }
      return;
    }
    if (node.type === "html") {
      if (typeof node.value === "string") chunks.push(node.value);
      return;
    }
    if (node.type === "text") {
      if (typeof node.value === "string") chunks.push(node.value.replace(/</g, "&lt;"));
      return;
    }
    for (const child of (node.children as AstNode[] | undefined) ?? []) emitNode(child);
    if (node.type && BLOCK_NODE_TYPES.has(node.type)) chunks.push("\n");
  };
  emitNode(ast as unknown as AstNode);
  return chunks.join("");
}

/** These are observations, not the budgeted satisfied/classification decision from F004 AC3. */
export function coverageSignals(answer: string, tools: { name: string; target?: string }[]): GapSignal[] {
  const signals: GapSignal[] = [];
  const markerSource = extractReachableMarkerSource(answer);
  const visibleProse = extractRenderedHastText(answer);
  const marker = /<!--\s*wiki-coverage:\s*(\{[^\n]*\})\s*-->\s*$/.exec(markerSource);
  let report: z.infer<typeof reportSchema> | undefined;
  if (marker) {
    try {
      report = reportSchema.parse(JSON.parse(marker[1]!));
    } catch {
      report = { satisfied: null, reason: "覆盖状态格式无效，需要核对" };
    }
  }
  if (
    (report && report.satisfied !== true) ||
    citationCheck(answer).selfDeclaredUncovered ||
    (!report && legacyUncertainty.test(visibleProse))
  )
    signals.push({
      kind: "agent-uncovered",
      reason: report
        ? `模型覆盖状态 ${report.satisfied}：${report.reason}；仍需独立分类核对。`.slice(0, 2000)
        : "问答模型自述材料不足；尚未独立判定是否缺知识、漏检或版本过期。",
    });
  for (const tool of tools) {
    if (tool.name !== "WebFetch" && tool.name !== "WebSearch") continue;
    const signal: GapSignal = {
      kind: "web-attempt",
      tool: tool.name,
      reason: "模型发起联网工具调用；未核实访问成功、来源性质或知识库是否缺失。",
      ...(tool.target ? { target: tool.target.slice(0, 8000) } : {}),
    };
    if (!signals.some((prior) => JSON.stringify(prior) === JSON.stringify(signal))) signals.push(signal);
    if (signals.length >= 21) break;
  }
  return signals;
}
