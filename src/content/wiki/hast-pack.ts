import type { CompiledNode } from "./refs";

export type PackedFallbackNode = {
  type: string;
  tagName?: string | undefined;
  value?: string | undefined;
  properties?: Record<string, unknown> | undefined;
  children?: PackedHastNode[] | undefined;
};

/**
 * 紧凑 HAST 节点编码（v1 + v2 字典压缩，100% 无损、前向/后向兼容）：
 * - 纯文本 → `value` 字符串
 * - `span.wiki-cell` → `[0, value]`
 * - `span.wiki-cell.is-wide` → `[1, value]`
 * - 空 `<wbr>` → `2`
 * - `<span>` 无属性（v2 字典上下文）→ `[3, ...children]`
 * - `<span>` 索引属性（v2 字典上下文，`pIdx = -code - 1`）→ `[-(pIdx + 1), ...children]`
 * - 索引标签元素（v2 字典上下文，`tIdx = code - 4`）→ `[4 + tIdx, propRef, ...children]`
 *   其中 `propRef` 为 `0`（空属性）、正整数 `p >= 1`（`propTable[p - 1]`）或内联属性对象
 * - v1 `root` → `["r", ...children]`
 * - v2 字典 `root` → `["d", tagTable, propTable, ...children]`
 * - `raw` → `["w", value]`
 * - 标准 `element` → `["e", tagName, propRef, ...children]`
 * - 其余特殊节点 → `["n", fallback]` 保底无损还原
 */
export type PackedPropRef = 0 | number | Record<string, unknown>;

export type PackedHastNode =
  | string
  | 2
  | [0, string]
  | [1, string]
  | [3, ...PackedHastNode[]]
  | [number, ...PackedHastNode[]]
  | [number, PackedPropRef, ...PackedHastNode[]]
  | ["r", ...PackedHastNode[]]
  | ["d", string[], Record<string, unknown>[], ...PackedHastNode[]]
  | ["w", string]
  | ["e", string, PackedPropRef, ...PackedHastNode[]]
  | ["n", PackedFallbackNode];

const KNOWN_TEXT_KEYS = new Set(["type", "value"]);
const KNOWN_ROOT_KEYS = new Set(["type", "children"]);
const KNOWN_ELEMENT_KEYS = new Set(["type", "tagName", "properties", "children"]);

function hasOnlyKeys(obj: Record<string, unknown>, allowed: ReadonlySet<string>): boolean {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key) && obj[key] !== undefined) return false;
  }
  return true;
}

function isPureTextNode(node: CompiledNode | undefined): node is { type: "text"; value: string } {
  return (
    node !== undefined &&
    node.type === "text" &&
    typeof node.value === "string" &&
    node.tagName === undefined &&
    node.properties === undefined &&
    node.children === undefined &&
    hasOnlyKeys(node as Record<string, unknown>, KNOWN_TEXT_KEYS)
  );
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isExactClassProps(props: Record<string, unknown> | undefined, expected: readonly string[]): boolean {
  if (!isPlainRecord(props)) return false;
  const keys = Object.keys(props);
  if (keys.length !== 1 || keys[0] !== "className") return false;
  const cls = props.className;
  if (!Array.isArray(cls) || cls.length !== expected.length) return false;
  for (let i = 0; i < expected.length; i++) {
    if (cls[i] !== expected[i]) return false;
  }
  return true;
}

function isPackableClassList(cls: readonly unknown[]): cls is readonly string[] {
  if (cls.length === 0) return false;
  for (const item of cls) {
    if (typeof item !== "string" || item.length === 0 || /\s/.test(item)) return false;
  }
  return true;
}

function cloneJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(cloneJsonValue);
  if (isPlainRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) out[k] = cloneJsonValue(v);
    }
    return out;
  }
  return value;
}

function packElementProps(props: Record<string, unknown>): 0 | Record<string, unknown> {
  const entries = Object.entries(props).filter(([, v]) => v !== undefined);
  if (entries.length === 0) return 0;
  const out: Record<string, unknown> = {};
  for (const [key, value] of entries) {
    if (key === "className" && Array.isArray(value)) {
      const items: readonly unknown[] = value;
      out.className = isPackableClassList(items) ? items.join(" ") : items.map(cloneJsonValue);
    } else {
      out[key] = cloneJsonValue(value);
    }
  }
  return out;
}

function unpackElementProps(packed: 0 | Record<string, unknown>): Record<string, unknown> {
  if (packed === 0) return {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(packed)) {
    if (key === "className" && typeof value === "string") {
      out.className = value.split(" ");
    } else {
      out[key] = cloneJsonValue(value);
    }
  }
  return out;
}

function isStandardElement(node: CompiledNode): node is CompiledNode & {
  type: "element";
  tagName: string;
  properties: Record<string, unknown>;
  children: CompiledNode[];
} {
  return (
    node.type === "element" &&
    typeof node.tagName === "string" &&
    node.value === undefined &&
    isPlainRecord(node.properties) &&
    Array.isArray(node.children) &&
    hasOnlyKeys(node as Record<string, unknown>, KNOWN_ELEMENT_KEYS)
  );
}

function isWbrShortcut(
  node: CompiledNode & { tagName: string; properties: Record<string, unknown>; children: CompiledNode[] },
): boolean {
  return (
    node.tagName === "wbr" &&
    node.children.length === 0 &&
    Object.keys(node.properties).every((k) => node.properties[k] === undefined)
  );
}

function isWikiCellShortcut(
  node: CompiledNode & { tagName: string; properties: Record<string, unknown>; children: CompiledNode[] },
): 0 | 1 | null {
  if (node.tagName !== "span" || node.children.length !== 1 || !isPureTextNode(node.children[0])) return null;
  if (isExactClassProps(node.properties, ["wiki-cell"])) return 0;
  if (isExactClassProps(node.properties, ["wiki-cell", "is-wide"])) return 1;
  return null;
}

interface PackDictContext {
  readonly tagIndex: ReadonlyMap<string, number>;
  readonly propIndex: ReadonlyMap<string, number>;
}

interface UnpackDictContext {
  readonly tagTable: readonly string[];
  readonly propTable: readonly Record<string, unknown>[];
}

function buildDictForRoot(root: CompiledNode): {
  tagTable: string[];
  propTable: Record<string, unknown>[];
  ctx: PackDictContext;
} | null {
  const tagCounts = new Map<string, number>();
  const propCounts = new Map<string, { count: number; obj: Record<string, unknown> }>();

  const scan = (node: CompiledNode): void => {
    if (isStandardElement(node)) {
      if (isWbrShortcut(node) || isWikiCellShortcut(node) !== null) return;
      if (typeof node.properties.className !== "string") {
        if (node.tagName !== "span") {
          tagCounts.set(node.tagName, (tagCounts.get(node.tagName) ?? 0) + 1);
        }
        const packedProps = packElementProps(node.properties);
        if (packedProps !== 0) {
          const key = JSON.stringify(packedProps);
          const cur = propCounts.get(key);
          if (cur) cur.count += 1;
          else propCounts.set(key, { count: 1, obj: packedProps });
        }
      }
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) scan(child);
    }
  };

  scan(root);

  // Only intern tags/props that actually shrink the JSON representation.
  const tagEntries = [...tagCounts.entries()]
    .filter(([tag, count]) => count >= 3 && (tag.length + 5) * count > tag.length + 12)
    .sort((a, b) => b[1] * (b[0].length + 4) - a[1] * (a[0].length + 4));
  const propEntries = [...propCounts.entries()]
    .filter(([key, item]) => item.count >= 2 && key.length * (item.count - 1) > 10)
    .sort((a, b) => b[1].count * b[0].length - a[1].count * a[0].length);

  if (tagEntries.length === 0 && propEntries.length === 0) return null;

  const tagTable = tagEntries.map(([tag]) => tag);
  const propTable = propEntries.map(([, item]) => item.obj);
  const tagIndex = new Map<string, number>(tagTable.map((t, i) => [t, i]));
  const propIndex = new Map<string, number>(propEntries.map(([key], i) => [key, i]));
  return { tagTable, propTable, ctx: { tagIndex, propIndex } };
}

function packNodeWithDict(node: CompiledNode, ctx: PackDictContext | null): PackedHastNode {
  if (isPureTextNode(node)) {
    return node.value;
  }

  if (
    node.type === "raw" &&
    typeof node.value === "string" &&
    node.tagName === undefined &&
    node.properties === undefined &&
    node.children === undefined &&
    hasOnlyKeys(node as Record<string, unknown>, KNOWN_TEXT_KEYS)
  ) {
    return ["w", node.value];
  }

  if (
    node.type === "root" &&
    Array.isArray(node.children) &&
    node.tagName === undefined &&
    node.value === undefined &&
    node.properties === undefined &&
    hasOnlyKeys(node as Record<string, unknown>, KNOWN_ROOT_KEYS)
  ) {
    return ["r", ...node.children.map((c) => packNodeWithDict(c, ctx))];
  }

  if (isStandardElement(node)) {
    if (isWbrShortcut(node)) {
      return 2;
    }

    const cellKind = isWikiCellShortcut(node);
    if (cellKind !== null) {
      return [cellKind, (node.children[0] as { value: string }).value];
    }

    // 若原 properties.className 本身就是字符串而非数组，走保底分支避免 unpack 误拆为数组
    if (typeof node.properties.className !== "string") {
      const packedProps = packElementProps(node.properties);
      const children = node.children.map((c) => packNodeWithDict(c, ctx));

      if (ctx) {
        if (node.tagName === "span") {
          if (packedProps === 0) return [3, ...children];
          const pIdx = ctx.propIndex.get(JSON.stringify(packedProps));
          if (pIdx !== undefined) return [-(pIdx + 1), ...children];
          return ["e", "span", packedProps, ...children];
        }
        const propRef: PackedPropRef =
          packedProps === 0
            ? 0
            : (() => {
                const pIdx = ctx.propIndex.get(JSON.stringify(packedProps));
                return pIdx !== undefined ? pIdx + 1 : packedProps;
              })();
        const tIdx = ctx.tagIndex.get(node.tagName);
        if (tIdx !== undefined) {
          return [4 + tIdx, propRef, ...children];
        }
        return ["e", node.tagName, propRef, ...children];
      }

      return ["e", node.tagName, packedProps, ...children];
    }
  }

  const fallback: PackedFallbackNode = { type: node.type };
  if (node.tagName !== undefined) fallback.tagName = node.tagName;
  if (node.value !== undefined) fallback.value = node.value;
  if (node.properties !== undefined) {
    fallback.properties = cloneJsonValue(node.properties) as Record<string, unknown>;
  }
  if (node.children !== undefined) {
    fallback.children = node.children.map((c) => packNodeWithDict(c, ctx));
  }
  return ["n", fallback];
}

export function packCompiledNode(node: CompiledNode): PackedHastNode {
  if (
    node.type === "root" &&
    Array.isArray(node.children) &&
    node.tagName === undefined &&
    node.value === undefined &&
    node.properties === undefined &&
    hasOnlyKeys(node as Record<string, unknown>, KNOWN_ROOT_KEYS)
  ) {
    const dict = buildDictForRoot(node);
    if (dict) {
      return ["d", dict.tagTable, dict.propTable, ...node.children.map((c) => packNodeWithDict(c, dict.ctx))];
    }
  }
  return packNodeWithDict(node, null);
}

function resolvePropRef(rawProps: unknown, ctx: UnpackDictContext | null): Record<string, unknown> {
  if (rawProps === 0) return {};
  if (typeof rawProps === "number") {
    if (!ctx || !Number.isInteger(rawProps) || rawProps < 1 || rawProps > ctx.propTable.length) {
      throw new Error("非法的字典属性索引");
    }
    return unpackElementProps(ctx.propTable[rawProps - 1]!);
  }
  if (isPlainRecord(rawProps)) {
    return unpackElementProps(rawProps);
  }
  throw new Error("非法的 element 属性紧凑节点");
}

function unpackNodeWithDict(packed: PackedHastNode, ctx: UnpackDictContext | null): CompiledNode {
  if (typeof packed === "string") {
    return { type: "text", value: packed };
  }
  if (packed === 2) {
    return { type: "element", tagName: "wbr", properties: {}, children: [] };
  }
  if (!Array.isArray(packed) || packed.length === 0) {
    throw new Error("非法的紧凑 HAST 节点格式");
  }
  const tag = packed[0];
  if (tag === 0) {
    if (packed.length !== 2 || typeof packed[1] !== "string") {
      throw new Error("非法的 wiki-cell 紧凑节点");
    }
    return {
      type: "element",
      tagName: "span",
      properties: { className: ["wiki-cell"] },
      children: [{ type: "text", value: packed[1] }],
    };
  }
  if (tag === 1) {
    if (packed.length !== 2 || typeof packed[1] !== "string") {
      throw new Error("非法的 wiki-cell is-wide 紧凑节点");
    }
    return {
      type: "element",
      tagName: "span",
      properties: { className: ["wiki-cell", "is-wide"] },
      children: [{ type: "text", value: packed[1] }],
    };
  }
  if (tag === 3) {
    if (!ctx) throw new Error("字典上下文外出现 span 空属性快捷节点");
    const children: CompiledNode[] = [];
    for (let i = 1; i < packed.length; i++) {
      children.push(unpackNodeWithDict(packed[i] as PackedHastNode, ctx));
    }
    return { type: "element", tagName: "span", properties: {}, children };
  }
  if (typeof tag === "number") {
    if (!ctx || !Number.isInteger(tag)) throw new Error("非法的数字紧凑节点标记");
    if (tag < 0) {
      const pIdx = -tag - 1;
      if (pIdx >= ctx.propTable.length) throw new Error("span 字典属性索引越界");
      const children: CompiledNode[] = [];
      for (let i = 1; i < packed.length; i++) {
        children.push(unpackNodeWithDict(packed[i] as PackedHastNode, ctx));
      }
      return {
        type: "element",
        tagName: "span",
        properties: unpackElementProps(ctx.propTable[pIdx]!),
        children,
      };
    }
    if (tag >= 4) {
      const tIdx = tag - 4;
      if (tIdx >= ctx.tagTable.length || packed.length < 2) throw new Error("标签字典索引越界");
      const props = resolvePropRef(packed[1], ctx);
      const children: CompiledNode[] = [];
      for (let i = 2; i < packed.length; i++) {
        children.push(unpackNodeWithDict(packed[i] as PackedHastNode, ctx));
      }
      return {
        type: "element",
        tagName: ctx.tagTable[tIdx]!,
        properties: props,
        children,
      };
    }
    throw new Error("未知的数字紧凑 HAST 节点标记");
  }
  if (tag === "d") {
    if (packed.length < 3 || !Array.isArray(packed[1]) || !Array.isArray(packed[2])) {
      throw new Error("非法的字典紧凑 HAST 根节点");
    }
    const tagTable = packed[1] as string[];
    const propTable = packed[2] as Record<string, unknown>[];
    for (const t of tagTable) {
      if (typeof t !== "string") throw new Error("非法的 HAST 标签字典项");
    }
    for (const p of propTable) {
      if (!isPlainRecord(p)) throw new Error("非法的 HAST 属性字典项");
    }
    const nextCtx: UnpackDictContext = { tagTable, propTable };
    const children: CompiledNode[] = [];
    for (let i = 3; i < packed.length; i++) {
      children.push(unpackNodeWithDict(packed[i] as PackedHastNode, nextCtx));
    }
    return { type: "root", children };
  }
  if (tag === "r") {
    const children: CompiledNode[] = [];
    for (let i = 1; i < packed.length; i++) {
      children.push(unpackNodeWithDict(packed[i] as PackedHastNode, ctx));
    }
    return { type: "root", children };
  }
  if (tag === "w") {
    if (packed.length !== 2 || typeof packed[1] !== "string") {
      throw new Error("非法的 raw 紧凑节点");
    }
    return { type: "raw", value: packed[1] };
  }
  if (tag === "e") {
    if (packed.length < 3 || typeof packed[1] !== "string") {
      throw new Error("非法的 element 紧凑节点");
    }
    const props = resolvePropRef(packed[2], ctx);
    const children: CompiledNode[] = [];
    for (let i = 3; i < packed.length; i++) {
      children.push(unpackNodeWithDict(packed[i] as PackedHastNode, ctx));
    }
    return {
      type: "element",
      tagName: packed[1],
      properties: props,
      children,
    };
  }
  if (tag === "n") {
    if (packed.length !== 2 || !isPlainRecord(packed[1]) || typeof packed[1].type !== "string") {
      throw new Error("非法的 fallback 紧凑节点");
    }
    const raw = packed[1] as PackedFallbackNode;
    const out: CompiledNode = { type: raw.type };
    if (typeof raw.tagName === "string") out.tagName = raw.tagName;
    if (typeof raw.value === "string") out.value = raw.value;
    if (isPlainRecord(raw.properties)) {
      out.properties = cloneJsonValue(raw.properties) as Record<string, unknown>;
    }
    if (Array.isArray(raw.children)) {
      out.children = raw.children.map((c) => unpackNodeWithDict(c, ctx));
    }
    return out;
  }
  throw new Error("未知的紧凑 HAST 节点标记");
}

export function unpackCompiledNode(packed: PackedHastNode): CompiledNode {
  return unpackNodeWithDict(packed, null);
}

function isValidPropRef(props: unknown, ctx: { tagLen: number; propLen: number } | null): boolean {
  if (props === 0) return true;
  if (typeof props === "number") {
    return ctx !== null && Number.isInteger(props) && props >= 1 && props <= ctx.propLen;
  }
  return isPlainRecord(props);
}

function isPackedHastNodeInCtx(value: unknown, ctx: { tagLen: number; propLen: number } | null): boolean {
  if (typeof value === "string" || value === 2) return true;
  if (!Array.isArray(value) || value.length === 0) return false;
  const tag = value[0];
  if (tag === 0 || tag === 1 || tag === "w") {
    return value.length === 2 && typeof value[1] === "string";
  }
  if (tag === 3) {
    if (!ctx) return false;
    for (let i = 1; i < value.length; i++) {
      if (!isPackedHastNodeInCtx(value[i], ctx)) return false;
    }
    return true;
  }
  if (typeof tag === "number") {
    if (!ctx || !Number.isInteger(tag)) return false;
    if (tag < 0) {
      const pIdx = -tag - 1;
      if (pIdx >= ctx.propLen) return false;
      for (let i = 1; i < value.length; i++) {
        if (!isPackedHastNodeInCtx(value[i], ctx)) return false;
      }
      return true;
    }
    if (tag >= 4) {
      const tIdx = tag - 4;
      if (tIdx >= ctx.tagLen || value.length < 2 || !isValidPropRef(value[1], ctx)) return false;
      for (let i = 2; i < value.length; i++) {
        if (!isPackedHastNodeInCtx(value[i], ctx)) return false;
      }
      return true;
    }
    return false;
  }
  if (tag === "d") {
    if (value.length < 3 || !Array.isArray(value[1]) || !Array.isArray(value[2])) return false;
    const tagTable = value[1];
    const propTable = value[2];
    for (const t of tagTable) {
      if (typeof t !== "string") return false;
    }
    for (const p of propTable) {
      if (!isPlainRecord(p)) return false;
    }
    const nextCtx = { tagLen: tagTable.length, propLen: propTable.length };
    for (let i = 3; i < value.length; i++) {
      if (!isPackedHastNodeInCtx(value[i], nextCtx)) return false;
    }
    return true;
  }
  if (tag === "r") {
    for (let i = 1; i < value.length; i++) {
      if (!isPackedHastNodeInCtx(value[i], ctx)) return false;
    }
    return true;
  }
  if (tag === "e") {
    if (value.length < 3 || typeof value[1] !== "string") return false;
    if (!isValidPropRef(value[2], ctx)) return false;
    for (let i = 3; i < value.length; i++) {
      if (!isPackedHastNodeInCtx(value[i], ctx)) return false;
    }
    return true;
  }
  if (tag === "n") {
    if (value.length !== 2 || !isPlainRecord(value[1]) || typeof value[1].type !== "string") {
      return false;
    }
    const raw = value[1];
    if (raw.tagName !== undefined && typeof raw.tagName !== "string") return false;
    if (raw.value !== undefined && typeof raw.value !== "string") return false;
    if (raw.properties !== undefined && !isPlainRecord(raw.properties)) return false;
    if (raw.children !== undefined) {
      if (!Array.isArray(raw.children)) return false;
      for (const child of raw.children) {
        if (!isPackedHastNodeInCtx(child, ctx)) return false;
      }
    }
    return true;
  }
  return false;
}

export function isPackedHastNode(value: unknown): value is PackedHastNode {
  return isPackedHastNodeInCtx(value, null);
}

export function isPackedHastRoot(value: unknown): value is PackedHastNode {
  if (!Array.isArray(value) || value.length === 0) return false;
  if (value[0] === "r" || value[0] === "d") return isPackedHastNodeInCtx(value, null);
  if (value[0] === "n") {
    return (
      isPackedHastNodeInCtx(value, null) &&
      isPlainRecord(value[1]) &&
      value[1].type === "root" &&
      Array.isArray(value[1].children)
    );
  }
  return false;
}
