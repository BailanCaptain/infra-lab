// One physical ledger for admission, block-table lookup and the visible
// water level. A cache entry is usable only after the producing prefill ends.
type Page = { id: number; key: string | null; refs: number; last: number };
type Lease = { ids: number[]; publish: Map<number, string> };
export interface Assignment {
  blocks: number[];
  cached: number;
  prefill: number;
}
export class TeachingBlockPool {
  private pages: Page[];
  private active = new Map<string, Lease>();
  private clock = 0;
  constructor(
    readonly capacity: number,
    readonly blockSize = 128,
  ) {
    if (
      !Number.isSafeInteger(capacity) ||
      capacity <= 0 ||
      !Number.isSafeInteger(blockSize) ||
      blockSize <= 0
    )
      throw RangeError("物理页数和块长必须是正整数");
    this.pages = Array.from({ length: capacity }, (_, id) => ({ id, key: null, refs: 0, last: 0 }));
  }
  get occupied() {
    return this.pages.filter((p) => p.refs > 0).length;
  }
  get free() {
    return this.capacity - this.occupied;
  }
  snapshot() {
    return this.pages.map(({ id, refs, key }) => ({ id, refs, cached: key !== null }));
  }
  table(owner: string) {
    return this.active.get(owner)?.ids.slice() ?? [];
  }

  // Select every destination before writing. In particular, an inactive
  // warm hit must never be reclaimed by the rest of the same request.
  private allocate(count: number, hits: Page[] = []) {
    if (!count) return [];
    const spare = this.pages
      .filter((p) => p.refs === 0 && !hits.includes(p))
      .sort((a, b) => Number(a.key !== null) - Number(b.key !== null) || a.last - b.last || a.id - b.id)
      .slice(0, count);
    if (spare.length !== count) return null;
    for (const p of spare) {
      p.key = null;
      p.refs = 1;
      p.last = ++this.clock;
    }
    return spare;
  }
  // The mixed scheduler supplies a physical page count, not token IDs.
  // Grow the private tail without renumbering already written pages.
  reserve(owner: string, count: number) {
    const lease: Lease = this.active.get(owner) ?? { ids: [], publish: new Map<number, string>() };
    if (!Number.isSafeInteger(count) || count < 1 || count < lease.ids.length)
      throw RangeError("扩展块表必须保留原页");
    const pages = this.allocate(count - lease.ids.length);
    if (!pages) return false;
    lease.ids.push(...pages.map((p) => p.id));
    this.active.set(owner, lease);
    return true;
  }
  // The final prompt position still has to produce logits. A complete page
  // ending at that position cannot be skipped. Identity includes the entire
  // preceding chain and the model namespace, not just the last 128 tokens.
  admit(owner: string, tokens: readonly number[], namespace: string, cache = true): Assignment | null {
    if (!tokens.length || !tokens.every(Number.isSafeInteger) || this.active.has(owner))
      throw Error("无效请求或重复入队");
    const n = Math.ceil(tokens.length / this.blockSize);
    if (n > this.capacity) return null;
    const prefixPages = Math.floor((tokens.length - 1) / this.blockSize);
    const chain: string[] = [];
    const hits: Page[] = [];
    let key = JSON.stringify(namespace);
    for (let i = 0; cache && i < Math.floor(tokens.length / this.blockSize); i++) {
      key += `|${tokens.slice(i * this.blockSize, (i + 1) * this.blockSize).join(",")}`;
      chain.push(key);
      if (i === hits.length && i < prefixPages) {
        const page = this.pages.find((p) => p.key === key);
        if (page) hits.push(page);
      }
    }
    const spare = this.allocate(n - hits.length, hits);
    if (!spare) return null;
    const ids = hits.map((p) => p.id);
    for (const p of hits) {
      p.refs++;
      p.last = ++this.clock;
    }
    const publish = new Map<number, string>();
    for (let i = hits.length; i < n; i++) {
      const page = spare[i - hits.length]!;
      ids.push(page.id);
      if (chain[i]) publish.set(page.id, chain[i]!);
    }
    this.active.set(owner, { ids, publish });
    const cached = hits.length * this.blockSize;
    return { blocks: ids.slice(), cached, prefill: tokens.length - cached };
  }
  commit(owner: string) {
    const lease = this.active.get(owner);
    if (!lease) throw Error("请求尚未占用物理页");
    for (const [id, key] of lease.publish) {
      // Two in-flight writes are private until complete. Publish just one
      // canonical copy. The other page becomes free on its owner's release.
      if (!this.pages.some((p) => p.key === key)) this.pages[id]!.key = key;
    }
    lease.publish.clear();
  }
  release(owner: string) {
    const lease = this.active.get(owner);
    if (!lease) throw Error("物理页已归还");
    for (const id of lease.ids) {
      const page = this.pages[id]!;
      page.refs--;
      page.last = ++this.clock;
    }
    this.active.delete(owner);
  }
}
