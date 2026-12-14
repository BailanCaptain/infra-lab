import { lookup } from "node:dns/promises";
import { Agent as HttpAgent, request as httpRequest } from "node:http";
import { Agent as HttpsAgent, request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { type DefaultTreeAdapterMap, parse } from "parse5";

export const DROP_BYTES = 1024 * 1024;
type Node = DefaultTreeAdapterMap["node"];
const children = (n: Node): Node[] => ("childNodes" in n ? n.childNodes : []);
const tag = (n: Node) => ("tagName" in n ? n.tagName : "");
const attr = (n: Node, key: string) =>
  "attrs" in n ? n.attrs.find((a) => a.name === key)?.value : undefined;

/** Parse HTML structurally; never execute scripts or claim to have read linked assets. */
export function extractHtml(html: string, url: string, opts?: { maxTableCells?: number; maxBytes?: number }) {
  const doc = parse(html);
  const all: Node[] = [];
  const parentMap = new Map<Node, Node>();
  const visit = (n: Node) => {
    all.push(n);
    for (const c of children(n)) {
      parentMap.set(c, n);
      visit(c);
    }
  };
  visit(doc);
  const isSkippedElement = (node: Node) => {
    const nt = tag(node);
    return (
      ["script", "style", "nav", "header", "footer", "noscript", "template", "form"].includes(nt) ||
      attr(node, "hidden") !== undefined ||
      attr(node, "aria-hidden") === "true"
    );
  };
  const hasSkippedAncestor = (node: Node) => {
    let cur: Node | undefined = node;
    while (cur) {
      if (isSkippedElement(cur)) return true;
      cur = parentMap.get(cur);
    }
    return false;
  };
  const main =
    all.find((n) => tag(n) === "main" && !hasSkippedAncestor(n)) ??
    all.find((n) => tag(n) === "article" && !hasSkippedAncestor(n)) ??
    all.find((n) => tag(n) === "body" && !hasSkippedAncestor(n)) ??
    doc;
  const omissions = ["仅提取静态 HTML；未执行脚本、未访问登录区域或链接附件"];
  const images = all.filter((n) => ["img", "video", "audio", "iframe", "object"].includes(tag(n))).length;
  if (images) omissions.push(`${images} 个图像/媒体/嵌入内容未解析`);
  const MAX_EXTRACTED_TABLE_CELLS = opts?.maxTableCells ?? 20_000;
  const MAX_EXTRACTED_BYTES = opts?.maxBytes ?? DROP_BYTES;
  let totalExpandedTableCells = 0;
  let totalEstimatedTableBytes = 0;
  const text = (n: Node): string => {
    if ("value" in n) return n.value;
    const t = tag(n);
    if (isSkippedElement(n)) return "";
    if (t === "table") {
      const captions: string[] = [];
      type SectionKind = "thead" | "tbody" | "tfoot";
      const rawTrEntries: { tr: Node; groupId: number; section: SectionKind; hiddenRow: boolean }[] = [];
      let nextGroupId = 1;
      const collectRows = (node: Node, currentGroupId: number, currentSection: SectionKind) => {
        const nt = tag(node);
        if (nt === "tr") {
          rawTrEntries.push({
            tr: node,
            groupId: currentGroupId,
            section: currentSection,
            hiddenRow: isSkippedElement(node),
          });
          return;
        }
        if (isSkippedElement(node)) return;
        if (nt === "caption") {
          const cap = children(node)
            .map(text)
            .join("")
            .replace(/\s*\n+\s*/g, " ")
            .trim();
          if (cap) captions.push(cap);
          return;
        }
        const isRowGroup = nt === "thead" || nt === "tbody" || nt === "tfoot";
        const childGroupId = isRowGroup ? nextGroupId++ : currentGroupId;
        const childSection: SectionKind =
          nt === "thead" || nt === "tbody" || nt === "tfoot" ? nt : currentSection;
        for (const child of children(node)) {
          if (tag(child) !== "table") collectRows(child, childGroupId, childSection);
        }
      };
      collectRows(n, 0, "tbody");
      const trEntries = [
        ...rawTrEntries.filter((r) => r.section === "thead"),
        ...rawTrEntries.filter((r) => r.section === "tbody"),
        ...rawTrEntries.filter((r) => r.section === "tfoot"),
      ];
      const groupEndRow = new Map<number, number>();
      trEntries.forEach(({ groupId }, idx) => {
        groupEndRow.set(groupId, idx + 1);
      });
      const grid: string[][] = [];
      const trCellNodes: ReturnType<typeof children>[] = trEntries.map(({ tr, hiddenRow }) =>
        hiddenRow
          ? []
          : children(tr).filter((c) => (tag(c) === "th" || tag(c) === "td") && !isSkippedElement(c)),
      );
      const rowHasExplicitCells: boolean[] = trCellNodes.map((cells) => cells.length > 0);
      const occupied = new Set<string>();
      const HTML_NON_NEGATIVE_INT_RE = /^[\t\n\f\r ]*\+?([0-9]+)/;
      const parseColSpan = (raw: string | undefined) => {
        const match = raw !== undefined ? HTML_NON_NEGATIVE_INT_RE.exec(raw) : null;
        if (!match) return 1;
        const parsed = Number.parseInt(match[1]!, 10);
        return Number.isFinite(parsed) && parsed > 1 ? Math.min(1000, parsed) : 1;
      };
      const parseRowSpan = (raw: string | undefined, rowIdx: number, groupEnd: number) => {
        const match = raw !== undefined ? HTML_NON_NEGATIVE_INT_RE.exec(raw) : null;
        if (!match) return 1;
        const parsed = Number.parseInt(match[1]!, 10);
        if (!Number.isFinite(parsed)) return 1;
        const remainingInGroup = Math.max(1, groupEnd - rowIdx);
        if (parsed === 0) return remainingInGroup;
        return parsed > 1 ? Math.min(65534, remainingInGroup, parsed) : 1;
      };
      let tableLoopCells = 0;
      let tableLoopBytes = 0;
      for (let rowIdx = 0; rowIdx < trEntries.length; rowIdx += 1) {
        const { groupId, hiddenRow } = trEntries[rowIdx]!;
        if (hiddenRow) continue;
        const groupEnd = groupEndRow.get(groupId) ?? trEntries.length;
        const cellNodes = trCellNodes[rowIdx]!;
        if (!cellNodes.length) continue;
        if (!grid[rowIdx]) grid[rowIdx] = [];
        let col = 0;
        for (const c of cellNodes) {
          while (occupied.has(`${rowIdx},${col}`)) col += 1;
          const colSpan = parseColSpan(attr(c, "colspan"));
          const rowSpan = parseRowSpan(attr(c, "rowspan"), rowIdx, groupEnd);
          const cellText = children(c)
            .map(text)
            .join("")
            .replace(/\s*\n+\s*/g, " ")
            .replace(/(\\*)\|/g, (_m, slashes: string) => `${slashes.repeat(2)}\\|`)
            .trim();
          const cellBytes = Buffer.byteLength(cellText, "utf8");
          for (let dr = 0; dr < rowSpan; dr += 1) {
            const targetRow = rowIdx + dr;
            const emitsRow = Boolean(rowHasExplicitCells[targetRow]);
            tableLoopCells += colSpan;
            totalExpandedTableCells += colSpan;
            if (emitsRow) {
              const estBytes = cellBytes + colSpan * 3;
              tableLoopBytes += estBytes;
              totalEstimatedTableBytes += estBytes;
            }
            if (
              totalExpandedTableCells > MAX_EXTRACTED_TABLE_CELLS ||
              totalEstimatedTableBytes > MAX_EXTRACTED_BYTES
            ) {
              throw new Error("网页表格展开规模超过 1 MiB 安全预算，请缩小单份资料");
            }
            if (!grid[targetRow]) grid[targetRow] = [];
            for (let dc = 0; dc < colSpan; dc += 1) {
              occupied.add(`${targetRow},${col + dc}`);
              grid[targetRow]![col + dc] = dc === 0 ? cellText : "";
            }
          }
          col += colSpan;
        }
      }
      const rows = grid.filter((r, idx) => rowHasExplicitCells[idx] && Array.isArray(r) && r.length > 0);
      const captionLine = captions.join(" ").trim();
      if (!rows.length) {
        if (!captionLine) return "";
        const capOut = `\n${captionLine}\n`;
        totalEstimatedTableBytes =
          totalEstimatedTableBytes - tableLoopBytes + Buffer.byteLength(capOut, "utf8");
        if (totalEstimatedTableBytes > MAX_EXTRACTED_BYTES) {
          throw new Error("网页表格展开规模超过 1 MiB 安全预算，请缩小单份资料");
        }
        return capOut;
      }
      const colCount = Math.max(...rows.map((r) => r.length));
      const paddedCellCount = rows.length * colCount;
      totalExpandedTableCells += Math.max(0, paddedCellCount - tableLoopCells);
      if (totalExpandedTableCells > MAX_EXTRACTED_TABLE_CELLS) {
        throw new Error("网页表格展开规模超过 1 MiB 安全预算，请缩小单份资料");
      }
      const baseBytesBeforeTable = totalEstimatedTableBytes - tableLoopBytes;
      let actualTableBytes = captionLine ? Buffer.byteLength(`\n\n${captionLine}\n\n`, "utf8") + 2 : 4;
      if (baseBytesBeforeTable + actualTableBytes > MAX_EXTRACTED_BYTES) {
        throw new Error("网页表格展开规模超过 1 MiB 安全预算，请缩小单份资料");
      }
      const padRow = (r: string[]) =>
        `| ${Array.from({ length: colCount }, (_, idx) => r[idx] ?? "").join(" | ")} |`;
      const sep = `| ${Array.from({ length: colCount }, () => "---").join(" | ")} |`;
      const emittedLines: string[] = [];
      const pushEmittedLine = (line: string) => {
        actualTableBytes += Buffer.byteLength(line, "utf8") + (emittedLines.length > 0 ? 1 : 0);
        if (baseBytesBeforeTable + actualTableBytes > MAX_EXTRACTED_BYTES) {
          throw new Error("网页表格展开规模超过 1 MiB 安全预算，请缩小单份资料");
        }
        emittedLines.push(line);
      };
      pushEmittedLine(padRow(rows[0]!));
      pushEmittedLine(sep);
      for (let i = 1; i < rows.length; i += 1) {
        pushEmittedLine(padRow(rows[i]!));
      }
      const tableMd = emittedLines.join("\n");
      const renderedTable = captionLine ? `\n\n${captionLine}\n\n${tableMd}\n\n` : `\n\n${tableMd}\n\n`;
      const exactRenderedBytes = Buffer.byteLength(renderedTable, "utf8");
      totalEstimatedTableBytes = baseBytesBeforeTable + exactRenderedBytes;
      if (totalEstimatedTableBytes > MAX_EXTRACTED_BYTES) {
        throw new Error("网页表格展开规模超过 1 MiB 安全预算，请缩小单份资料");
      }
      return renderedTable;
    }
    const body = children(n).map(text).join("");
    if (/^h[1-6]$/.test(t)) return `\n${"#".repeat(Number(t[1]))} ${body.trim()}\n`;
    if (t === "a") {
      try {
        const href = new URL(attr(n, "href") ?? "", url);
        return /^https?:$/.test(href.protocol) ? `[${body.trim()}](${href.href})` : body;
      } catch {
        return body;
      }
    }
    if (t === "img") return `[图片未解析：${attr(n, "alt") ?? "无说明"}]`;
    if (t === "pre") return `\n\`\`\`\n${body.trim()}\n\`\`\`\n`;
    if (t === "br") return "\n";
    if (t === "li") return `\n- ${body.trim()}`;
    if (t === "td" || t === "th") return ` ${body.trim()} |`;
    if (t === "tr") return `\n|${body}\n`;
    if (["p", "div", "section", "ul", "ol"].includes(t)) return `\n${body}\n`;
    return body;
  };
  const body = text(main)
    .replace(/\n[\t ]*\n(?:[\t ]*\n)+/g, "\n\n")
    .trim();
  if (Buffer.byteLength(body, "utf8") > MAX_EXTRACTED_BYTES) {
    throw new Error("网页正文或表格展开规模超过 1 MiB 安全预算，请缩小单份资料");
  }
  if (body.length < 80) throw new Error("网页正文不足，可能是登录页或动态壳；请粘贴正文");
  return { text: body, omissions, parser: "parse5-static-v1" };
}

export function publicAddress(address: string): boolean {
  if (isIP(address) === 6)
    return (
      /^2[0-9a-f]{3}:/i.test(address) && !/^2001:(?:0:|db8:|[12]:)/i.test(address) && !/^2002:/i.test(address)
    );
  if (isIP(address) !== 4) return false;
  const [a, b] = address.split(".").map(Number) as [number, number];
  return !(
    [0, 10, 127].includes(a) ||
    a >= 224 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || b === 0 || b === 2)) ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 198 && [18, 19, 51].includes(b)) ||
    (a === 203 && b === 0)
  );
}

export async function fetchDrop(url: string, signal?: AbortSignal, allowJson = false) {
  let current = new URL(url);
  for (let redirects = 0; redirects <= 5; redirects++) {
    if (
      !/^https?:$/.test(current.protocol) ||
      current.username ||
      current.password ||
      (current.port && !["80", "443"].includes(current.port))
    )
      throw new Error("只接受无凭据的公开 HTTP(S) 网页");
    const host = current.hostname.replace(/^\[|\]$/g, "");
    const addresses = await lookup(host, { all: true });
    if (!addresses.length || addresses.some((a) => !publicAddress(a.address)))
      throw new Error("网页地址必须是公网地址，不能访问本机或内网");
    const chosen = addresses[0]!;
    const response = await new Promise<{ status: number; location?: string; type: string; body: Buffer }>(
      (resolve, reject) => {
        const agent =
          current.protocol === "https:"
            ? new HttpsAgent({ proxyEnv: process.env })
            : new HttpAgent({ proxyEnv: process.env });
        const req = (current.protocol === "https:" ? httpsRequest : httpRequest)(
          current,
          {
            signal,
            agent,
            hostname: chosen.address,
            servername: host,
            headers: {
              host: current.host,
              "user-agent": "LLM-Wiki-Drop/1",
              accept: allowJson ? "application/json" : "text/html,text/plain,text/markdown",
              "accept-encoding": "identity",
            },
          },
          (res) => {
            const chunks: Buffer[] = [];
            let size = 0;
            res.on("data", (chunk: Buffer) => {
              size += chunk.length;
              if (size > DROP_BYTES) req.destroy(new Error("网页超过 1 MiB，请缩小单份资料"));
              else chunks.push(chunk);
            });
            res.on("error", reject);
            res.on("end", () =>
              resolve({
                status: res.statusCode ?? 0,
                location: res.headers.location,
                type: res.headers["content-type"] ?? "",
                body: Buffer.concat(chunks),
              }),
            );
          },
        );
        const timer = setTimeout(() => req.destroy(new Error("网页抓取超时，请重试或粘贴正文")), 30_000);
        req.on("close", () => {
          clearTimeout(timer);
          agent.destroy();
        });
        req.on("error", reject);
        req.end();
      },
    );
    if ([301, 302, 303, 307, 308].includes(response.status) && response.location) {
      current = new URL(response.location, current);
      continue;
    }
    if (response.status !== 200) throw new Error(`网页 HTTP ${response.status}；请重试或粘贴正文`);
    if (
      !/^text\/(?:html|plain|markdown)/i.test(response.type) &&
      !(allowJson && /^application\/json/i.test(response.type))
    )
      throw new Error("网页不是支持的 HTML/文本格式");
    const original = new TextDecoder("utf-8", { fatal: true }).decode(response.body);
    const extracted = /text\/html/i.test(response.type)
      ? extractHtml(original, current.href)
      : { text: original, omissions: [], parser: "utf8-text-v1" };
    return { ...extracted, original, url: current.href };
  }
  throw new Error("网页重定向过多");
}
