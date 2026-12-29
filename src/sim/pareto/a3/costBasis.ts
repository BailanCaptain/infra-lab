const reflectApply = Reflect.apply;
const reflectOwnKeys = Reflect.ownKeys;
const getOwnPropDesc = Object.getOwnPropertyDescriptor;
const objectIs = Object.is;
const objectFreeze = Object.freeze;
const objectCreate = Object.create;
const objectFromEntries = Object.fromEntries;
const arrayIsArray = Array.isArray;
const numIsFinite = Number.isFinite;

export const stages = objectFreeze([
  "projection",
  "attention",
  "index",
  "state",
  "ffn",
  "experts",
  "norm",
  "communication",
  "head",
] as const);
export type Stage = (typeof stages)[number];

/** Stable semantic role of a charged operation, independent of kernel or
 * proxy display names. Unmeasured fused kernels stay a single semantic unit. */
export const semanticOps = objectFreeze([
  "input_quant",
  "attention_linear",
  "index_linear",
  "ffn_up",
  "ffn_activation",
  "ffn_down",
  "router_linear",
  "router_topk",
  "route_init",
  "route_duplicate",
  "route_quant",
  "route_local_reorder",
  "route_local_restore",
  "route_weighted_combine",
  "expert_gate_up",
  "expert_activation",
  "expert_activation_quant",
  "expert_down",
  "expert_fused",
  "mc2_dispatch",
  "mc2_combine",
  "collective_all_reduce",
  "collective_all_gather",
  "collective_reduce_scatter",
  "collective_all_to_all",
  "rms_norm",
  "mhc_pre",
  "mhc_post",
  "mhc_endpoint",
  "causal_conv",
  "linear_state",
  "attention_gate",
  "attention_core",
  "index_scores",
  "lm_head",
] as const);
export type SemanticOp = (typeof semanticOps)[number];

/** Where charged operator time came from. Each entry is a duration;
 * the fraction of exact hits is not a prediction error bound. */
export const bases = objectFreeze(["sample", "interpolation", "proxy", "estimate"] as const);
export type Basis = (typeof bases)[number];
export type BasisTimes = Record<Basis, number>;
export const emptyTimes = (): BasisTimes => ({ sample: 0, interpolation: 0, proxy: 0, estimate: 0 });

export const commDomains = objectFreeze(["tp", "ep", "dp", "pp"] as const);
export type CommDomain = (typeof commDomains)[number];

export const commPrimitives = objectFreeze([
  "allReduce",
  "alltoallv",
  "allGather",
  "reduceScatter",
  "mc2_dispatch",
  "mc2_combine",
] as const);
export type CommPrimitive = (typeof commPrimitives)[number];

export const opPhases = objectFreeze([
  "attn_in",
  "attn_out_proj",
  "attn_out",
  "shared_in",
  "shared_ffn",
  "shared_out",
  "moe_dispatch",
  "moe_combine",
  "ffn_out",
  "endpoint",
] as const);
export type OpPhase = (typeof opPhases)[number];

export function addStepUs(totalMs: BasisTimes, stepUs: BasisTimes) {
  for (const k of bases) totalMs[k] += stepUs[k] / 1000;
}

/** Shape and batch sizes vary within one scheduler trace. Retain just the
 * total per operator, stage and billing source, independent of trace length. */
export interface OperatorTime {
  stage: Stage;
  operator: string;
  basis: Basis;
  version?: string;
  us: number;
  layers?: readonly number[];
  payloadBytes?: number;
  commDomain?: CommDomain;
  participantRanks?: number;
  commPrimitive?: CommPrimitive;
  opPhase?: OpPhase;
}
export function sumOperators() {
  const entries = new Map<string, OperatorTime>();
  function add(charges: readonly OperatorTime[]) {
    for (const { stage, operator, basis, version, us } of charges) {
      const key = `${stage}\0${operator}\0${basis}\0${version ?? ""}`;
      const previous = entries.get(key);
      if (previous) previous.us += us;
      else entries.set(key, { stage, operator, basis, us, ...(version ? { version } : {}) });
    }
  }
  return { add, items: () => Array.from(entries.values()).sort((a, b) => b.us - a.us) };
}

export interface SemanticTime {
  stage: Stage;
  semanticOp: SemanticOp;
  basis: Basis;
  us: number;
}
export function sumSemanticOps() {
  const entries = new Map<string, SemanticTime>();
  function add(charges: readonly SemanticTime[]) {
    for (const { stage, semanticOp, basis, us } of charges) {
      const key = `${stage}\0${semanticOp}\0${basis}`;
      const previous = entries.get(key);
      if (previous) previous.us += us;
      else entries.set(key, { stage, semanticOp, basis, us });
    }
  }
  return { add, items: () => Array.from(entries.values()).sort((a, b) => b.us - a.us) };
}

const stageSet = new Set<string>(stages);
const basisSet = new Set<string>(bases);
const semanticSet = new Set<string>(semanticOps);
const commDomainSet = new Set<string>(commDomains);
const commPrimitiveSet = new Set<string>(commPrimitives);
const opPhaseSet = new Set<string>(opPhases);
const frozenSnapshots = new WeakSet<object>();
const graphKinds = new Set<string>(["decode", "mixed", "eager", "unknown"]);
const CONSERVATION_ERR = "算子账单耗时不守恒";
const POOL_STEP_ERR = "分池时钟返回了无效步长";

type Verifier = () => void;
type ScannedProp =
  | { key: string; kind: "data"; value: unknown }
  | { key: string; kind: "accessor"; get: (() => unknown) | undefined };

interface ScannedRecord {
  target: object;
  props: readonly ScannedProp[];
}

type ScannedElem<S> =
  | { kind: "data"; value: unknown; sub: S | undefined }
  | { kind: "accessor"; get: (() => unknown) | undefined };

interface ScannedArray<S = never> {
  arr: unknown[];
  len: number;
  elems: readonly ScannedElem<S>[];
}

const emptyKeys = objectFreeze([] as const);
const graphRequiredKeys = objectFreeze(["kind", "scheduled", "executed"] as const);

function hasKey(list: readonly string[], key: string): boolean {
  for (let i = 0; i < list.length; i++) {
    if (list[i] === key) return true;
  }
  return false;
}

function preScanRecord(
  obj: unknown,
  required: readonly string[],
  optional: readonly string[],
  verifiers: Verifier[],
  errMsg = CONSERVATION_ERR,
): ScannedRecord {
  if (typeof obj !== "object" || obj === null || arrayIsArray(obj)) throw Error(errMsg);
  const target = obj as object;
  const ownKeys = reflectOwnKeys(target);
  const props: ScannedProp[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < ownKeys.length; i++) {
    const rawKey = ownKeys[i];
    if (typeof rawKey !== "string" || (!hasKey(required, rawKey) && !hasKey(optional, rawKey))) {
      throw Error(errMsg);
    }
    const desc = getOwnPropDesc(target, rawKey);
    if (!desc || !desc.enumerable) throw Error(errMsg);
    seen.add(rawKey);
    props.push(
      "value" in desc
        ? { key: rawKey, kind: "data", value: desc.value }
        : { key: rawKey, kind: "accessor", get: desc.get },
    );
  }
  for (let i = 0; i < required.length; i++) {
    if (!seen.has(required[i]!)) throw Error(errMsg);
  }
  const omitted: string[] = [];
  for (let i = 0; i < optional.length; i++) {
    const k = optional[i]!;
    if (!seen.has(k)) {
      if (k in target) throw Error(errMsg);
      omitted.push(k);
    }
  }
  const verify = () => {
    if (reflectOwnKeys(target).length !== props.length) throw Error(errMsg);
    for (const p of props) {
      const d = getOwnPropDesc(target, p.key);
      if (!d || !d.enumerable) throw Error(errMsg);
      if (p.kind === "data") {
        if (!("value" in d) || !objectIs(d.value, p.value)) throw Error(errMsg);
      } else if (!("get" in d) || !objectIs(d.get, p.get)) {
        throw Error(errMsg);
      }
    }
    for (const k of omitted) {
      if (k in target) throw Error(errMsg);
    }
  };
  verifiers.push(verify);
  return { target, props };
}

function evalRecord(
  scanned: ScannedRecord,
  onAccessorProp?: (key: string, val: unknown) => void,
): Record<string, unknown> {
  const out: Record<string, unknown> = objectCreate(null);
  for (const p of scanned.props) {
    if (p.kind === "data") {
      out[p.key] = p.value;
    } else {
      const val = p.get ? reflectApply(p.get, scanned.target, []) : undefined;
      out[p.key] = val;
      if (onAccessorProp) onAccessorProp(p.key, val);
    }
  }
  return out;
}

function findDataProp(scanned: ScannedRecord, key: string): { hit: boolean; value: unknown } {
  for (const p of scanned.props) {
    if (p.key === key)
      return p.kind === "data" ? { hit: true, value: p.value } : { hit: false, value: undefined };
  }
  return { hit: false, value: undefined };
}

function preScanArray<S = never>(
  raw: unknown,
  verifiers: Verifier[],
  preScanDataElem?: (val: unknown) => S,
  errMsg = CONSERVATION_ERR,
): ScannedArray<S> {
  if (!arrayIsArray(raw)) throw Error(errMsg);
  const len = raw.length;
  if (reflectOwnKeys(raw).length !== len + 1) throw Error(errMsg);
  const elems: ScannedElem<S>[] = [];
  for (let i = 0; i < len; i++) {
    const desc = getOwnPropDesc(raw, i);
    if (!desc || !desc.enumerable) throw Error(errMsg);
    if ("value" in desc) {
      elems.push({
        kind: "data",
        value: desc.value,
        sub: preScanDataElem ? preScanDataElem(desc.value) : undefined,
      });
    } else {
      elems.push({ kind: "accessor", get: desc.get });
    }
  }
  const verify = () => {
    if (!arrayIsArray(raw) || raw.length !== len || reflectOwnKeys(raw).length !== len + 1) {
      throw Error(errMsg);
    }
    for (let i = 0; i < len; i++) {
      const d = getOwnPropDesc(raw, i);
      if (!d || !d.enumerable) throw Error(errMsg);
      const e = elems[i]!;
      if (e.kind === "data") {
        if (!("value" in d) || !objectIs(d.value, e.value)) throw Error(errMsg);
      } else if (!("get" in d) || !objectIs(d.get, e.get)) {
        throw Error(errMsg);
      }
    }
  };
  verifiers.push(verify);
  return { arr: raw, len, elems };
}

function evalArray<T, S = never>(
  scanned: ScannedArray<S>,
  mapElem: (val: unknown, sub: S | undefined) => T,
  preScanAccessorElem?: (val: unknown) => S,
): readonly T[] {
  const items: { val: unknown; sub: S | undefined }[] = [];
  for (const e of scanned.elems) {
    if (e.kind === "data") {
      items.push({ val: e.value, sub: e.sub });
    } else {
      const val = e.get ? reflectApply(e.get, scanned.arr, []) : undefined;
      const sub = preScanAccessorElem ? preScanAccessorElem(val) : undefined;
      items.push({ val, sub });
    }
  }
  const out: T[] = [];
  for (const item of items) {
    out.push(mapElem(item.val, item.sub));
  }
  return objectFreeze(out);
}

const poolBillRequiredKeys = objectFreeze(["ms"] as const);
const poolBillOptionalKeys = objectFreeze([
  "measured",
  "assumptions",
  "graph",
  "stageUs",
  "basisUs",
  "charges",
] as const);
const customBillRequiredKeys = objectFreeze(["ms", "stageUs", "basisUs", "charges"] as const);
const customBillOptionalKeys = objectFreeze(["measured", "assumptions", "graph"] as const);
const assertBillRequiredKeys = objectFreeze(["ms", "basisUs", "charges"] as const);
const assertBillOptionalKeys = objectFreeze(["stageUs", "assumptions", "measured", "graph"] as const);
const poolChargeRequiredKeys = objectFreeze(["stage", "operator", "basis", "us"] as const);
const poolChargeOptionalKeys = objectFreeze([
  "semanticOp",
  "version",
  "count",
  "rows",
  "dims",
  "weightBytes",
  "proxyReason",
  "axis",
  "layers",
  "payloadBytes",
  "commDomain",
  "participantRanks",
  "commPrimitive",
  "opPhase",
  "flopsPerCall",
  "hbmBytesPerCall",
] as const);
const customChargeRequiredKeys = objectFreeze([
  "stage",
  "semanticOp",
  "operator",
  "count",
  "rows",
  "dims",
  "us",
  "basis",
] as const);
const customChargeOptionalKeys = objectFreeze([
  "version",
  "weightBytes",
  "proxyReason",
  "axis",
  "layers",
  "payloadBytes",
  "commDomain",
  "participantRanks",
  "commPrimitive",
  "opPhase",
  "flopsPerCall",
  "hbmBytesPerCall",
] as const);

function evalKeyedNumbers<K extends string>(
  rawVal: unknown,
  scanned: ScannedRecord | undefined,
  expected: readonly K[],
  verifiers: Verifier[],
): Record<K, number> {
  const rec = evalRecord(scanned ?? preScanRecord(rawVal, expected, emptyKeys, verifiers));
  const copy = {} as Record<K, number>;
  for (const k of expected) {
    const v = rec[k];
    if (typeof v !== "number" || !numIsFinite(v) || v < 0) throw Error(CONSERVATION_ERR);
    copy[k] = v;
  }
  return objectFreeze(copy);
}

function evalAssumptions(
  rawVal: unknown,
  scanned: ScannedArray | undefined,
  verifiers: Verifier[],
): readonly string[] | undefined {
  if (rawVal === undefined) return undefined;
  return evalArray(scanned ?? preScanArray(rawVal, verifiers), (item) => {
    if (typeof item !== "string") throw Error(CONSERVATION_ERR);
    return item;
  });
}

function evalGraph(
  rawVal: unknown,
  scanned: ScannedRecord | undefined,
  verifiers: Verifier[],
): { kind: string; scheduled: number; executed: number } | undefined {
  if (rawVal === undefined) return undefined;
  const g = evalRecord(scanned ?? preScanRecord(rawVal, graphRequiredKeys, emptyKeys, verifiers));
  const { kind, scheduled, executed } = g;
  if (
    typeof kind !== "string" ||
    !graphKinds.has(kind) ||
    typeof scheduled !== "number" ||
    !numIsFinite(scheduled) ||
    scheduled < 0 ||
    typeof executed !== "number" ||
    !numIsFinite(executed) ||
    executed < 0
  ) {
    throw Error(CONSERVATION_ERR);
  }
  return objectFreeze({ kind, scheduled, executed });
}

function evalNumberArray(
  rawVal: unknown,
  scanned: ScannedArray | undefined,
  verifiers: Verifier[],
): readonly number[] {
  return evalArray(scanned ?? preScanArray(rawVal, verifiers), (d) => {
    if (typeof d !== "number" || !numIsFinite(d)) throw Error(CONSERVATION_ERR);
    return d;
  });
}

function evalAxis(
  rawVal: unknown,
  scanned: ScannedArray | undefined,
  verifiers: Verifier[],
): readonly [number, number] | undefined {
  if (rawVal === undefined) return undefined;
  const arr = evalNumberArray(rawVal, scanned, verifiers);
  if (arr.length !== 2) throw Error(CONSERVATION_ERR);
  return arr as unknown as readonly [number, number];
}

function evalLayerIndices(
  rawVal: unknown,
  scanned: ScannedArray | undefined,
  verifiers: Verifier[],
): readonly number[] | undefined {
  if (rawVal === undefined) return undefined;
  return evalArray(scanned ?? preScanArray(rawVal, verifiers), (d) => {
    if (typeof d !== "number" || !Number.isSafeInteger(d) || d < 0) throw Error(CONSERVATION_ERR);
    return d;
  });
}

interface ScannedCharge {
  rec: ScannedRecord;
  dims?: ScannedArray;
  axis?: ScannedArray;
  layers?: ScannedArray;
}

function preScanChargeNode(item: unknown, requireFullMeta: boolean, verifiers: Verifier[]): ScannedCharge {
  const rec = preScanRecord(
    item,
    requireFullMeta ? customChargeRequiredKeys : poolChargeRequiredKeys,
    requireFullMeta ? customChargeOptionalKeys : poolChargeOptionalKeys,
    verifiers,
  );
  const dimsData = findDataProp(rec, "dims");
  const dims =
    dimsData.hit && (requireFullMeta || dimsData.value !== undefined)
      ? preScanArray(dimsData.value, verifiers)
      : undefined;
  const axisData = findDataProp(rec, "axis");
  const axis =
    axisData.hit && axisData.value !== undefined ? preScanArray(axisData.value, verifiers) : undefined;
  const layersData = findDataProp(rec, "layers");
  const layers =
    layersData.hit && layersData.value !== undefined ? preScanArray(layersData.value, verifiers) : undefined;
  return {
    rec,
    ...(dims ? { dims } : {}),
    ...(axis ? { axis } : {}),
    ...(layers ? { layers } : {}),
  };
}

function evalChargeNode(
  rawItem: unknown,
  scanned: ScannedCharge | undefined,
  requireSemantic: boolean,
  requireFullMeta: boolean,
  verifiers: Verifier[],
) {
  const node = scanned ?? preScanChargeNode(rawItem, requireFullMeta, verifiers);
  const rec = evalRecord(node.rec, (key, val) => {
    if (key === "dims" && (requireFullMeta || val !== undefined)) {
      node.dims = preScanArray(val, verifiers);
    } else if (key === "axis" && val !== undefined) {
      node.axis = preScanArray(val, verifiers);
    } else if (key === "layers" && val !== undefined) {
      node.layers = preScanArray(val, verifiers);
    }
  });
  const {
    stage,
    operator,
    basis,
    us,
    semanticOp,
    version,
    count,
    rows,
    weightBytes,
    proxyReason,
    payloadBytes,
    commDomain,
    participantRanks,
    commPrimitive,
    opPhase,
    flopsPerCall,
    hbmBytesPerCall,
  } = rec;
  if (
    typeof us !== "number" ||
    !numIsFinite(us) ||
    us <= 0 ||
    typeof operator !== "string" ||
    !operator ||
    typeof stage !== "string" ||
    !stageSet.has(stage) ||
    typeof basis !== "string" ||
    !basisSet.has(basis) ||
    (version !== undefined && typeof version !== "string") ||
    (requireSemantic
      ? typeof semanticOp !== "string" || !semanticSet.has(semanticOp)
      : semanticOp !== undefined && (typeof semanticOp !== "string" || !semanticSet.has(semanticOp))) ||
    ((requireFullMeta || count !== undefined) &&
      (typeof count !== "number" || !numIsFinite(count) || count <= 0)) ||
    ((requireFullMeta || rows !== undefined) &&
      (typeof rows !== "number" || !numIsFinite(rows) || rows < 0)) ||
    (weightBytes !== undefined &&
      (typeof weightBytes !== "number" || !numIsFinite(weightBytes) || weightBytes < 0)) ||
    (proxyReason !== undefined && typeof proxyReason !== "string") ||
    (payloadBytes !== undefined &&
      (typeof payloadBytes !== "number" || !numIsFinite(payloadBytes) || payloadBytes < 0)) ||
    (commDomain !== undefined && (typeof commDomain !== "string" || !commDomainSet.has(commDomain))) ||
    (participantRanks !== undefined &&
      (typeof participantRanks !== "number" ||
        !Number.isSafeInteger(participantRanks) ||
        participantRanks < 1)) ||
    (commPrimitive !== undefined &&
      (typeof commPrimitive !== "string" || !commPrimitiveSet.has(commPrimitive))) ||
    (opPhase !== undefined && (typeof opPhase !== "string" || !opPhaseSet.has(opPhase))) ||
    (flopsPerCall !== undefined &&
      (typeof flopsPerCall !== "number" || !numIsFinite(flopsPerCall) || flopsPerCall < 0)) ||
    (hbmBytesPerCall !== undefined &&
      (typeof hbmBytesPerCall !== "number" || !numIsFinite(hbmBytesPerCall) || hbmBytesPerCall < 0))
  ) {
    throw Error(CONSERVATION_ERR);
  }
  const dims =
    requireFullMeta || rec.dims !== undefined ? evalNumberArray(rec.dims, node.dims, verifiers) : undefined;
  const axis = evalAxis(rec.axis, node.axis, verifiers);
  const layers = evalLayerIndices(rec.layers, node.layers, verifiers);
  return objectFreeze({
    stage: stage as Stage,
    ...(semanticOp !== undefined ? { semanticOp: semanticOp as SemanticOp } : {}),
    operator,
    ...(count !== undefined ? { count: count as number } : {}),
    ...(rows !== undefined ? { rows: rows as number } : {}),
    ...(dims !== undefined ? { dims } : {}),
    us,
    basis: basis as Basis,
    ...(version !== undefined ? { version } : {}),
    ...(weightBytes !== undefined ? { weightBytes: weightBytes as number } : {}),
    ...(proxyReason !== undefined ? { proxyReason } : {}),
    ...(axis !== undefined ? { axis } : {}),
    ...(layers !== undefined ? { layers } : {}),
    ...(payloadBytes !== undefined ? { payloadBytes: payloadBytes as number } : {}),
    ...(commDomain !== undefined ? { commDomain: commDomain as CommDomain } : {}),
    ...(participantRanks !== undefined ? { participantRanks: participantRanks as number } : {}),
    ...(commPrimitive !== undefined ? { commPrimitive: commPrimitive as CommPrimitive } : {}),
    ...(opPhase !== undefined ? { opPhase: opPhase as OpPhase } : {}),
    ...(flopsPerCall !== undefined ? { flopsPerCall: flopsPerCall as number } : {}),
    ...(hbmBytesPerCall !== undefined ? { hbmBytesPerCall: hbmBytesPerCall as number } : {}),
  });
}

interface ScannedBillTree {
  top: ScannedRecord;
  assumptions?: ScannedArray;
  graph?: ScannedRecord;
  stageUs?: ScannedRecord;
  basisUs?: ScannedRecord;
  charges?: ScannedArray<ScannedCharge>;
}

function preScanBillTree(
  raw: unknown,
  required: readonly string[],
  optional: readonly string[],
  requireStage: boolean,
  requireBasisAndCharges: boolean,
  requireFullChargeMeta: boolean,
  verifiers: Verifier[],
): ScannedBillTree {
  const top = preScanRecord(raw, required, optional, verifiers);
  const assumptionsData = findDataProp(top, "assumptions");
  const assumptions =
    assumptionsData.hit && assumptionsData.value !== undefined
      ? preScanArray(assumptionsData.value, verifiers)
      : undefined;
  const graphData = findDataProp(top, "graph");
  const graph =
    graphData.hit && graphData.value !== undefined
      ? preScanRecord(graphData.value, graphRequiredKeys, emptyKeys, verifiers)
      : undefined;
  const stageData = findDataProp(top, "stageUs");
  const stageUs =
    stageData.hit && (requireStage || stageData.value !== undefined)
      ? preScanRecord(stageData.value, stages, emptyKeys, verifiers)
      : undefined;
  const basisData = findDataProp(top, "basisUs");
  const basisUs =
    basisData.hit && (requireBasisAndCharges || basisData.value !== undefined)
      ? preScanRecord(basisData.value, bases, emptyKeys, verifiers)
      : undefined;
  const chargesData = findDataProp(top, "charges");
  const charges =
    chargesData.hit && (requireBasisAndCharges || chargesData.value !== undefined)
      ? preScanArray(chargesData.value, verifiers, (elem) =>
          preScanChargeNode(elem, requireFullChargeMeta, verifiers),
        )
      : undefined;
  return {
    top,
    ...(assumptions ? { assumptions } : {}),
    ...(graph ? { graph } : {}),
    ...(stageUs ? { stageUs } : {}),
    ...(basisUs ? { basisUs } : {}),
    ...(charges ? { charges } : {}),
  };
}

function evalTopRecord(
  tree: ScannedBillTree,
  requireStage: boolean,
  requireBasisAndCharges: boolean,
  requireFullChargeMeta: boolean,
  verifiers: Verifier[],
  invalidMsErr?: string,
): Record<string, unknown> {
  return evalRecord(tree.top, (key, val) => {
    if (key === "ms" && invalidMsErr !== undefined) {
      if (typeof val !== "number" || !numIsFinite(val) || val <= 0) throw Error(invalidMsErr);
    } else if (key === "assumptions" && val !== undefined) {
      tree.assumptions = preScanArray(val, verifiers);
    } else if (key === "graph" && val !== undefined) {
      tree.graph = preScanRecord(val, graphRequiredKeys, emptyKeys, verifiers);
    } else if (key === "stageUs" && (requireStage || val !== undefined)) {
      tree.stageUs = preScanRecord(val, stages, emptyKeys, verifiers);
    } else if (key === "basisUs" && (requireBasisAndCharges || val !== undefined)) {
      tree.basisUs = preScanRecord(val, bases, emptyKeys, verifiers);
    } else if (key === "charges" && (requireBasisAndCharges || val !== undefined)) {
      tree.charges = preScanArray(val, verifiers, (elem) =>
        preScanChargeNode(elem, requireFullChargeMeta, verifiers),
      );
    }
  });
}

function evalCharges(
  rawVal: unknown,
  scanned: ScannedArray<ScannedCharge> | undefined,
  requireSemantic: boolean,
  requireFullMeta: boolean,
  verifiers: Verifier[],
) {
  const scanElem = (elem: unknown) => preScanChargeNode(elem, requireFullMeta, verifiers);
  const arrScan = scanned ?? preScanArray(rawVal, verifiers, scanElem);
  return evalArray(
    arrScan,
    (elemVal, subScan) => evalChargeNode(elemVal, subScan, requireSemantic, requireFullMeta, verifiers),
    scanElem,
  );
}

function checkConservationMath(
  ms: number,
  basisUs: BasisTimes,
  stageUs: Record<Stage, number> | undefined,
  charges: readonly (OperatorTime & { semanticOp?: SemanticOp })[],
  requireSemantic: boolean,
) {
  const stepUs = ms * 1000;
  if (!numIsFinite(stepUs) || stepUs <= 0 || charges.length === 0) throw Error(CONSERVATION_ERR);
  const stageSum = objectFromEntries(stages.map((s) => [s, 0])) as Record<Stage, number>;
  const basisSum = emptyTimes();
  let chargesUs = 0;
  for (const c of charges) {
    if (requireSemantic && (!c.semanticOp || !semanticSet.has(c.semanticOp))) throw Error(CONSERVATION_ERR);
    chargesUs += c.us;
    stageSum[c.stage] += c.us;
    basisSum[c.basis] += c.us;
  }
  const tol = 1e-6 * Math.max(1, stepUs);
  if (!(Math.abs(chargesUs - stepUs) <= tol)) throw Error(CONSERVATION_ERR);
  for (const k of bases) {
    if (!(Math.abs(basisSum[k] - basisUs[k]) <= tol)) throw Error(CONSERVATION_ERR);
  }
  if (stageUs !== undefined) {
    for (const k of stages) {
      if (!(Math.abs(stageSum[k] - stageUs[k]) <= tol)) throw Error(CONSERVATION_ERR);
    }
  }
}

export function assertBasisConservation(ms: number, basisUs: BasisTimes) {
  if (typeof ms !== "number" || !numIsFinite(ms) || ms <= 0) throw Error(CONSERVATION_ERR);
  const stepUs = ms * 1000;
  if (!numIsFinite(stepUs) || stepUs <= 0) throw Error(CONSERVATION_ERR);
  const verifiers: Verifier[] = [];
  const captured = frozenSnapshots.has(basisUs)
    ? basisUs
    : evalKeyedNumbers(basisUs, undefined, bases, verifiers);
  for (const verify of verifiers) verify();
  let sum = 0;
  for (const k of bases) sum += captured[k];
  const tol = 1e-6 * Math.max(1, stepUs);
  if (!(Math.abs(sum - stepUs) <= tol)) throw Error(CONSERVATION_ERR);
}

export function assertBillConservation(
  bill: {
    ms: number;
    stageUs?: Record<Stage, number>;
    basisUs: BasisTimes;
    charges: readonly (OperatorTime & { semanticOp?: SemanticOp })[];
  },
  options: { requireSemantic?: boolean; requireStage?: boolean } = {},
) {
  if (typeof bill !== "object" || bill === null || arrayIsArray(bill)) throw Error(CONSERVATION_ERR);
  const requireSemantic = options.requireSemantic !== false;
  const requireStage = !!options.requireStage;
  if (frozenSnapshots.has(bill)) {
    if (requireStage && bill.stageUs === undefined) throw Error(CONSERVATION_ERR);
    checkConservationMath(bill.ms, bill.basisUs, bill.stageUs, bill.charges, requireSemantic);
    return;
  }
  const verifiers: Verifier[] = [];
  const tree = preScanBillTree(
    bill,
    requireStage ? customBillRequiredKeys : assertBillRequiredKeys,
    requireStage ? customBillOptionalKeys : assertBillOptionalKeys,
    requireStage,
    true,
    false,
    verifiers,
  );
  const top = evalTopRecord(tree, requireStage, true, false, verifiers);
  if (
    typeof top.ms !== "number" ||
    !numIsFinite(top.ms) ||
    top.ms <= 0 ||
    (top.measured !== undefined && typeof top.measured !== "boolean")
  ) {
    throw Error(CONSERVATION_ERR);
  }
  evalAssumptions(top.assumptions, tree.assumptions, verifiers);
  evalGraph(top.graph, tree.graph, verifiers);
  const basisUs = evalKeyedNumbers(top.basisUs, tree.basisUs, bases, verifiers);
  const stageUs =
    requireStage || top.stageUs !== undefined
      ? evalKeyedNumbers(top.stageUs, tree.stageUs, stages, verifiers)
      : undefined;
  const charges = evalCharges(top.charges, tree.charges, requireSemantic, false, verifiers);
  for (const verify of verifiers) verify();
  checkConservationMath(top.ms, basisUs, stageUs, charges, requireSemantic);
}

export function snapshotPoolStep<
  T extends {
    ms: number;
    measured?: boolean;
    assumptions?: readonly string[];
    stageUs?: Record<Stage, number>;
    basisUs?: BasisTimes;
    charges?: readonly (OperatorTime & { semanticOp?: SemanticOp })[];
  },
>(raw: T): T {
  if (typeof raw !== "object" || raw === null || arrayIsArray(raw)) throw Error(POOL_STEP_ERR);
  const msDesc = getOwnPropDesc(raw, "ms");
  if (
    !msDesc ||
    !msDesc.enumerable ||
    ("value" in msDesc &&
      (typeof msDesc.value !== "number" || !numIsFinite(msDesc.value) || msDesc.value <= 0))
  ) {
    throw Error(POOL_STEP_ERR);
  }
  const verifiers: Verifier[] = [];
  const tree = preScanBillTree(
    raw,
    poolBillRequiredKeys,
    poolBillOptionalKeys,
    false,
    false,
    false,
    verifiers,
  );
  const top = evalTopRecord(tree, false, false, false, verifiers, POOL_STEP_ERR);
  const ms = top.ms;
  if (typeof ms !== "number" || !numIsFinite(ms) || ms <= 0) throw Error(POOL_STEP_ERR);
  if (top.measured !== undefined && typeof top.measured !== "boolean") throw Error(CONSERVATION_ERR);
  const assumptions = evalAssumptions(top.assumptions, tree.assumptions, verifiers);
  const graph = evalGraph(top.graph, tree.graph, verifiers);
  const hasStage = top.stageUs !== undefined;
  const hasBasis = top.basisUs !== undefined;
  const hasCharges = top.charges !== undefined;
  const head = {
    ms,
    ...(top.measured !== undefined ? { measured: top.measured } : {}),
    ...(assumptions !== undefined ? { assumptions } : {}),
    ...(graph !== undefined ? { graph } : {}),
  };
  if (!hasStage && !hasBasis && !hasCharges) {
    for (const verify of verifiers) verify();
    return objectFreeze(head) as unknown as T;
  }
  if (hasBasis && !hasStage && !hasCharges) {
    const basisUs = evalKeyedNumbers(top.basisUs, tree.basisUs, bases, verifiers);
    for (const verify of verifiers) verify();
    frozenSnapshots.add(basisUs);
    assertBasisConservation(ms, basisUs);
    return objectFreeze({ ...head, basisUs }) as unknown as T;
  }
  if (!hasBasis || !hasCharges) throw Error(CONSERVATION_ERR);
  const basisUs = evalKeyedNumbers(top.basisUs, tree.basisUs, bases, verifiers);
  const stageUs = hasStage ? evalKeyedNumbers(top.stageUs, tree.stageUs, stages, verifiers) : undefined;
  const charges = evalCharges(top.charges, tree.charges, false, false, verifiers);
  for (const verify of verifiers) verify();
  const snap = objectFreeze({
    ...head,
    ...(stageUs !== undefined ? { stageUs } : {}),
    basisUs,
    charges,
  });
  frozenSnapshots.add(snap);
  assertBillConservation(snap, { requireSemantic: false });
  return snap as unknown as T;
}

export function snapshotCustomStepBill<
  T extends {
    ms: number;
    measured?: boolean;
    assumptions: readonly string[];
    graph?: { kind: string; scheduled: number; executed: number };
    stageUs: Record<Stage, number>;
    basisUs: BasisTimes;
    charges: readonly (OperatorTime & {
      semanticOp: SemanticOp;
      count: number;
      rows: number;
      dims: readonly number[];
      weightBytes?: number;
      proxyReason?: string;
      axis?: readonly [number, number];
      layers?: readonly number[];
    })[];
  },
>(raw: T): T {
  const verifiers: Verifier[] = [];
  const tree = preScanBillTree(
    raw,
    customBillRequiredKeys,
    customBillOptionalKeys,
    true,
    true,
    true,
    verifiers,
  );
  const top = evalTopRecord(tree, true, true, true, verifiers);
  const ms = top.ms;
  if (
    typeof ms !== "number" ||
    !numIsFinite(ms) ||
    ms <= 0 ||
    (top.measured !== undefined && typeof top.measured !== "boolean")
  ) {
    throw Error(CONSERVATION_ERR);
  }
  const assumptions = evalAssumptions(top.assumptions, tree.assumptions, verifiers) ?? objectFreeze([]);
  const graph = evalGraph(top.graph, tree.graph, verifiers);
  const stageUs = evalKeyedNumbers(top.stageUs, tree.stageUs, stages, verifiers);
  const basisUs = evalKeyedNumbers(top.basisUs, tree.basisUs, bases, verifiers);
  const charges = evalCharges(top.charges, tree.charges, true, true, verifiers) as unknown as T["charges"];
  for (const verify of verifiers) verify();
  const snap = objectFreeze({
    ...(graph !== undefined ? { graph } : {}),
    ...(top.measured !== undefined ? { measured: top.measured } : {}),
    assumptions,
    ms,
    stageUs,
    basisUs,
    charges,
  });
  frozenSnapshots.add(snap);
  assertBillConservation(snap, { requireSemantic: true, requireStage: true });
  return snap as unknown as T;
}
