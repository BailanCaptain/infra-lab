// The made-up numbers of layer 0 (09-26; the user: "我们不需要真正的数字……编造数据演示每个部分怎么算的"): the weights are
// invented by one rule (demo/weights.json), every result is the official formula of the step before (demo/make_l00.py
// computed them into demo/l00.bin). The page shows any weight by making it again from the rule, and any result from the
// file, so a dot product it writes out (dot(this row, this column) = 0.37) is true to the numbers it shows.
const M1 = 0x7feb352d, M2 = 0x846ca68b;
export function lowbias32(x) {
  x = x >>> 0;
  x ^= x >>> 16; x = Math.imul(x, M1) >>> 0;
  x ^= x >>> 15; x = Math.imul(x, M2) >>> 0;
  x ^= x >>> 16;
  return x >>> 0;
}
export function fnv1a(s) {
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(s)) h = Math.imul(h ^ b, 0x01000193) >>> 0;
  return h >>> 0;
}

const SLAB_NEXT_ORDER = {
  ends: 'l00',
  l00: 'l04',
  l04: 'l03',
  l03: 'ends',
};

export const SLAB_LABELS = {
  ends: '首尾词表与输出头（约 2.3 MB）',
  l00: '第 0 层 KDA+稠密数值（约 8.8 MB）',
  l04: '第 4 层 KDA+MoE 数值（约 11.1 MB）',
  l03: '第 3 层 MLA+MoE 数值（约 6.7 MB）',
};

export function slabKeyForSegment(seg) {
  if (!seg || seg.global) return 'ends';
  if (seg.layer === 0) return 'l00';
  if (seg.layer === 3) return 'l03';
  if (seg.layer === 4) return 'l04';
  return 'ends';
}

function resolveDemoBaseUrl(base) {
  const origin = typeof window !== 'undefined' ? window.location.href : import.meta.url;
  if (base instanceof URL) return base;
  const normalized = typeof base === 'string' && base.length > 0
    ? (base.endsWith('/') ? base : `${base}/`)
    : 'experiences/glm-flow/master/demo/continuous/';
  return new URL(normalized, origin);
}

/**
 * Lazy per-slab demo store: downloads only `chain.json` + the slab required by the active segment
 * (`ends` 2.3 MB / `l00` 8.8 MB / `l04` 11.1 MB / `l03` 6.7 MB) instead of blocking startup on all 28.9 MB.
 */
export function createDemoStore(base, { signal, wordIds, preloadedChain } = {}) {
  const baseUrl = resolveDemoBaseUrl(base);
  const fetchOpt = signal ? { signal } : undefined;

  const fetchJson = async (file, errMsg) => {
    const r = await fetch(new URL(file, baseUrl), fetchOpt);
    if (!r.ok) {
      throw new Error(errMsg ? `${errMsg} (${file}: HTTP ${r.status})` : `Failed to load ${file}: HTTP ${r.status}`);
    }
    return r.json();
  };
  const fetchBin = async (file) => {
    const r = await fetch(new URL(file, baseUrl), fetchOpt);
    if (!r.ok) throw new Error(`Failed to load ${file}: HTTP ${r.status}`);
    return r.arrayBuffer();
  };

  const container = {
    ids: Array.isArray(wordIds) ? wordIds : [105087, 100325, 3837, 121267, 98401, 103349],
    chain: null,
    ends: null,
    l00: null,
    layers: {},
    // Legacy compatibility forwarders for layer-0 lookups when l00 is loaded
    get W() { return container.l00?.W; },
    get: (...args) => container.l00.get(...args),
    at: (...args) => container.l00.at(...args),
    weight: (...args) => container.l00.weight(...args),
    row: (...args) => container.l00.row(...args),
    kdaHead: (...args) => container.l00.kdaHead(...args),
    has: (...args) => Boolean(container.l00?.has(...args)),
  };

  let chainPromise = null;
  const slabPromises = new Map();
  let pendingPreloadedChain = preloadedChain ?? null;

  function ensureChain() {
    if (container.chain) return Promise.resolve(container.chain);
    if (!chainPromise) {
      const source = pendingPreloadedChain
        ? Promise.resolve(pendingPreloadedChain).catch(() => fetchJson('chain.json', 'Missing continuous layer data'))
        : fetchJson('chain.json', 'Missing continuous layer data');
      pendingPreloadedChain = null;
      chainPromise = source
        .then((chain) => {
          container.chain = chain;
          return chain;
        })
        .catch((err) => {
          chainPromise = null;
          throw err;
        });
    }
    return chainPromise;
  }

  function hasSlab(key) {
    if (key === 'ends') return Boolean(container.ends);
    if (key === 'l00') return Boolean(container.l00);
    if (key === 'l03') return Boolean(container.layers[3]);
    if (key === 'l04') return Boolean(container.layers[4]);
    return false;
  }

  function ensureSlab(key) {
    if (hasSlab(key)) return Promise.resolve(container);
    if (!slabPromises.has(key)) {
      let loader;
      if (key === 'ends') {
        loader = Promise.all([fetchJson('ends.json'), fetchBin('ends.bin')]).then(([endidx, endbin]) => {
          container.ends = makeDemo(endidx.weights, endidx, new Float32Array(endbin));
          if (Array.isArray(endidx.ids)) container.ids = endidx.ids;
          return container;
        });
      } else if (key === 'l00') {
        loader = Promise.all([fetchJson('weights.json'), fetchJson('l00.json'), fetchBin('l00.bin')]).then(
          ([W, idx, bin]) => {
            container.l00 = makeDemo(W, idx, new Float32Array(bin));
            if (Array.isArray(idx.ids)) container.ids = idx.ids;
            return container;
          },
        );
      } else if (key === 'l03') {
        loader = Promise.all([fetchJson('l03.json'), fetchBin('l03.bin')]).then(([idx3, bin3]) => {
          container.layers[3] = makeDemo(idx3.weights, idx3, new Float32Array(bin3));
          return container;
        });
      } else if (key === 'l04') {
        loader = Promise.all([fetchJson('l04.json'), fetchBin('l04.bin')]).then(([idx4, bin4]) => {
          container.layers[4] = makeDemo(idx4.weights, idx4, new Float32Array(bin4));
          return container;
        });
      } else {
        return Promise.reject(new Error(`Unknown GLM demo slab: ${key}`));
      }
      const wrapped = loader.catch((err) => {
        slabPromises.delete(key);
        throw err;
      });
      slabPromises.set(key, wrapped);
    }
    return slabPromises.get(key);
  }

  function requiredSlabsForSegment(seg) {
    const slabs = [slabKeyForSegment(seg)];
    const needsEnds =
      seg?.n === 38 ||
      Boolean(
        seg?.beats?.some(
          (b) => b?.op && (b.op.token !== undefined || b.op.last || b.op.append || b.op.cycle),
        ),
      );
    if (needsEnds && !slabs.includes('ends')) slabs.push('ends');
    return slabs;
  }

  function hasForSegment(seg) {
    if (!container.chain) return false;
    return requiredSlabsForSegment(seg).every(hasSlab);
  }

  async function ensureForSegment(seg) {
    const slabs = requiredSlabsForSegment(seg);
    await Promise.all([ensureChain(), ...slabs.map(ensureSlab)]);
    return container;
  }

  function prefetchNext(seg) {
    const curKey = slabKeyForSegment(seg);
    const nextKey = SLAB_NEXT_ORDER[curKey];
    if (nextKey && !hasSlab(nextKey)) {
      ensureSlab(nextKey).catch(() => {});
    }
  }

  return {
    demo: container,
    ensureChain,
    ensureSlab,
    hasSlab,
    hasForSegment,
    ensureForSegment,
    requiredSlabsForSegment,
    prefetchNext,
    slabKeyForSegment,
  };
}

// Legacy eager loader kept for external/test callers (without static import.meta.url asset warning).
export async function loadDemo(base, { signal } = {}) {
  const store = createDemoStore(base, { signal });
  await Promise.all([
    store.ensureChain(),
    store.ensureSlab('l00'),
    store.ensureSlab('l04'),
    store.ensureSlab('l03'),
    store.ensureSlab('ends'),
  ]);
  return store.demo;
}

export function makeDemo(W, idx, all) {
  const seeds = new Map();
  const seedOf = name => { if (!seeds.has(name)) seeds.set(name, lowbias32(fnv1a(name))); return seeds.get(name) };
  const flat = (shape, ix) => ix.reduce((a, v, k) => a * shape[k] + v, 0);
  // one weight: element i (row-major in the official shape) = scale × u + add, rounded to float32 as the file's were
  // (rows: some rows' scale × their own factor)
  function weight(name, ...ix) {
    const t = W.tensors[name]; if (!t) throw new Error('no weight ' + name);
    const i = ix.length === 1 ? ix[0] : flat(t.shape, ix), u = (lowbias32((i ^ seedOf(t.seedName||name) ^ (t.hashHigh ? lowbias32(Math.floor(i / 2 ** 32)) : 0)) >>> 0) >>> 8) / 2 ** 23 - 1;
    const k = t.rows ? t.rows[Math.floor(i / t.shape.slice(1).reduce((a, b) => a * b, 1))] ?? 1 : 1;
    return Math.fround(t.scale * k * u + (t.add || 0));
  }
  function row(name, r) { const t = W.tensors[name], n = t.shape.slice(1).reduce((a, b) => a * b, 1), out = new Float32Array(n); for (let c = 0; c < n; c++) out[c] = weight(name, r * n + c); return out }
  function get(id) { const t = idx.tensors[id]; if (!t) throw new Error('no tensor ' + id); const n = t.shape.reduce((a, b) => a * b, 1); return { a: all.subarray(t.off, t.off + n), shape: t.shape } }
  function at(id, ...ix) { const { a, shape } = get(id); return a[flat(shape, ix)] }
  // KDA of head h, word by word (official recurrent_kimi_delta_attention, 430–480; make_l00.py the same): for each word t
  // {q, k (L2-normalised; q × 1/√d), v, eg (e^g), beta, old (S before), dec (S × e^g, row r by eg[r]), mem (what S recalls
  // for k), delta ((v − mem) × β), S (after the write), o (read with q)}; S is [d (k's channels), d (v's)], row-major
  const kdaMemo = new Map();
  function kdaHead(h) {
    if (kdaMemo.has(h)) return kdaMemo.get(h);
    const T = idx.ids.length, H = get('beta').shape[1], d = get('Q_conv').shape[1] / H, out = [];
    const part = (id, t) => Array.from({ length: d }, (_, i) => at(id, t, h * d + i));
    const l2 = a => { const n = Math.sqrt(a.reduce((s, v) => s + v * v, 0) + 1e-6); return a.map(v => v / n) };
    let S = new Float64Array(d * d);
    for (let t = 0; t < T; t++) {
      const q = l2(part('Q_conv', t)).map(v => v / Math.sqrt(d)), k = l2(part('K_conv', t)), v = part('V_conv', t), eg = part('g', t).map(Math.exp), beta = at('beta', t, h);
      const old = S, dec = new Float64Array(d * d);
      for (let r = 0; r < d; r++) for (let c = 0; c < d; c++) dec[r * d + c] = old[r * d + c] * eg[r];
      const mem = Array.from({ length: d }, (_, c) => { let s = 0; for (let r = 0; r < d; r++) s += dec[r * d + c] * k[r]; return s });
      const delta = mem.map((m, c) => (v[c] - m) * beta);
      S = new Float64Array(d * d);
      for (let r = 0; r < d; r++) for (let c = 0; c < d; c++) S[r * d + c] = dec[r * d + c] + k[r] * delta[c];
      const o = Array.from({ length: d }, (_, c) => { let s = 0; for (let r = 0; r < d; r++) s += S[r * d + c] * q[r]; return s });
      out.push({ q, k, v, eg, beta, old, dec, mem, delta, S, o });
    }
    kdaMemo.set(h, out); return out;
  }
  return { W, ids: idx.ids, get, at, weight, row, kdaHead, has: id => !!idx.tensors[id] };
}
