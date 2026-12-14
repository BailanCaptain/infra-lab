/**
 * pnpm wiki:find <词或问题> [--limit N] [--page <id>] [--neighbors <id>] [--json]
 *
 * 给能跑命令行的 agent（和人）用的只读入口，与站内问答走同一个检索。
 *   pnpm wiki:find "layer share"        找页：id、标题、摘要、文件路径、已核对的版本
 *   pnpm wiki:find --page block-table   打印这一页的 markdown
 *   pnpm wiki:find --neighbors block-table   这一页和哪些页有关，每条边带理由
 */
import { pathToFileURL } from "node:url";
import { type AgentWiki, loadAgentWiki } from "./wiki/agent-access";

const USAGE = "用法：pnpm wiki:find <词或问题> [--limit N] | --page <id> | --neighbors <id>  [--json]";

export interface WikiFindIo {
  out: (line: string) => void;
  err: (line: string) => void;
}

export function runWikiFindCli(
  argv: readonly string[],
  wikiSource: AgentWiki | (() => AgentWiki),
  io: WikiFindIo = { out: (s) => console.log(s), err: (s) => console.error(s) },
): number {
  let json = false;
  let help = false;
  let rawLimit: string | undefined;
  let pageId: string | undefined;
  let neighborsOf: string | undefined;
  let passthrough = false;
  const queryTokens: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (passthrough) {
      queryTokens.push(arg);
      continue;
    }
    if (arg === "--") {
      passthrough = true;
      continue;
    }
    if (arg === "--json") {
      json = true;
    } else if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--limit" || arg.startsWith("--limit=")) {
      rawLimit = arg === "--limit" ? argv[++i] : arg.slice("--limit=".length);
      if (rawLimit === undefined) {
        io.err(USAGE);
        return 2;
      }
    } else if (arg === "--page" || arg.startsWith("--page=")) {
      pageId = arg === "--page" ? argv[++i] : arg.slice("--page=".length);
      if (!pageId) {
        io.err(USAGE);
        return 2;
      }
    } else if (arg === "--neighbors" || arg.startsWith("--neighbors=")) {
      neighborsOf = arg === "--neighbors" ? argv[++i] : arg.slice("--neighbors=".length);
      if (!neighborsOf) {
        io.err(USAGE);
        return 2;
      }
    } else {
      queryTokens.push(arg);
    }
  }

  if (help) {
    io.out(USAGE);
    return 0;
  }

  let limit = 5;
  if (rawLimit !== undefined) {
    if (!/^[1-9]\d*$/.test(rawLimit.trim())) {
      io.err(USAGE);
      return 2;
    }
    limit = Number.parseInt(rawLimit.trim(), 10);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) {
      io.err(USAGE);
      return 2;
    }
  }

  const getWiki = typeof wikiSource === "function" ? wikiSource : () => wikiSource;

  if (pageId) {
    const page = getWiki().getPage(pageId);
    if (!page) {
      io.err(`没有 id 为 ${pageId} 的页；先用 pnpm wiki:find <词> 找`);
      return 1;
    }
    io.out(page.text);
    return 0;
  }

  if (neighborsOf) {
    const edges = getWiki().neighbors(neighborsOf);
    if (!edges) {
      io.err(`没有 id 为 ${neighborsOf} 的页；先用 pnpm wiki:find <词> 找`);
      return 1;
    }
    if (json) io.out(JSON.stringify(edges, null, 2));
    else {
      for (const e of edges) {
        io.out(`${e.direction === "out" ? "→" : "←"} ${e.kind}  ${e.id}（${e.title}）\n    ${e.note}`);
      }
    }
    return 0;
  }

  const query = queryTokens.join(" ").trim();
  if (!query) {
    io.err(USAGE);
    return 2;
  }
  const hits = getWiki().search(query, limit);
  if (json) io.out(JSON.stringify(hits, null, 2));
  else if (hits.length === 0) io.out("没有命中。知识库可能还没收录这个词。");
  else {
    for (const h of hits) {
      io.out(
        `${h.id}  [${h.how}${h.via ? ` ← ${h.via}` : ""}]  ${h.file}\n    ${h.title}\n    ${h.summary}\n    已核对：${h.verified.join("、") || "（未记录）"}`,
      );
    }
  }
  return 0;
}

const invokedPath = process.argv[1];
if (invokedPath && import.meta.url === pathToFileURL(invokedPath).href) {
  const code = runWikiFindCli(process.argv.slice(2), () => loadAgentWiki(process.cwd()));
  if (code !== 0) process.exit(code);
}
