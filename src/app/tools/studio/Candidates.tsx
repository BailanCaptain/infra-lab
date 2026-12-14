import { ArrowRight, GitCompareArrows, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { getAscendCalcCard } from "../../../sim/modelspec/deployCards";
import { SevenStageSection } from "../calc/CalcVerdictAndReconcile";
import type { Configuration } from "./archive";
import { CandidateReplayPanel } from "./CandidateReplayPanel";
import type { DetailProps } from "./Details";
import { type Plan, quant, solve } from "./plan";
import {
  formatSchedulerChanges,
  type SchedulerSearchMode,
  type SearchInput,
  type SearchResult,
} from "./search";

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return Object.fromEntries(entries.map(([k, v]) => [k, canonicalize(v)]));
  }
  return value;
}

export type SearchBasis = {
  m: Configuration["m"];
  s: Configuration["s"];
  w: Pick<Configuration["w"], "input" | "output" | "budget" | "isolated"> & Partial<Configuration["w"]>;
};

export function searchBasisKey(c: SearchBasis): string {
  return JSON.stringify([
    c.m.id,
    c.m.name,
    canonicalize(c.m.origin),
    canonicalize(c.m.quant ?? null),
    canonicalize(c.m.source),
    canonicalize(c.s),
    c.w.input,
    c.w.output,
    c.w.budget,
    c.w.isolated,
  ]);
}

export function errorBasisKey(c: SearchBasis): string {
  return JSON.stringify([searchBasisKey(c), canonicalize(c.w)]);
}

function formatPoolValue(plan: Plan, formatSide: (side: Plan | Plan["decode"]) => string): string {
  const primary = formatSide(plan);
  if (!plan.split) return primary;
  const decode = formatSide(plan.decode);
  return primary === decode ? primary : `Prefill ${primary} / Decode ${decode}`;
}

const ACCOUNTED_PRIMARY_ONLY_KEYS = new Set<string>([
  "split",
  "decode",
  "keepDecode",
  "inflight",
  "cliModelName",
  "version",
  "draft",
  "connector",
]);

const ACCOUNTED_POOL_KEYS = new Set<string>([
  "instanceCount",
  "tpSize",
  "ppSize",
  "dpSize",
  "pcpSize",
  "dcpSize",
  "enableEp",
  "maxModelLen",
  "autoMaxModelLen",
  "allowLongMaxModelLen",
  "maxNumBatchedTokens",
  "maxNumSeqs",
  "cudagraphMode",
  "enforceEager",
  "maxCudagraphCaptureSize",
  "cudagraphCaptureSizes",
  "blockSize",
  "userSpecifiedBlockSize",
  "prefillTokens",
  "decodeBatchSize",
  "decodeContextLen",
  "weightPrecision",
  "kvCacheDtype",
  "indexerKvDtype",
  "activationDtype",
  "enableEplb",
  "numRedundantExperts",
  "dynamicEplb",
  "enableSharedExpertDp",
  "dpLocalSize",
  "gpuMemoryUtilization",
  "cardId",
  "totalDeviceGiB",
  "weightNzMode",
  "enableMlapo",
  "hcclBuffsizeMiB",
  "useV2ModelRunner",
  "visibleDevices",
  "numSpecTokens",
  "speculativeConfig",
  "draftModelSpec",
  "draftWeightPrecision",
]);

function fixedComparisonDisclosure(base: Plan, next: Plan): string {
  const baseDecodeSide = base.split ? base.decode : base;
  const nextDecodeSide = next.split ? next.decode : next;
  const pushPoolDiff = (
    label: string,
    idOf: (side: Plan | Plan["decode"]) => unknown,
    fmt: (side: Plan | Plan["decode"]) => string,
  ) => {
    const beforeId = JSON.stringify(canonicalize([idOf(base), idOf(baseDecodeSide)]));
    const afterId = JSON.stringify(canonicalize([idOf(next), idOf(nextDecodeSide)]));
    if (beforeId === afterId) return;
    const before = formatPoolValue(base, fmt);
    const after = formatPoolValue(next, fmt);
    diffs.push(before === after ? `${label}（${before} 配置变更）` : `${label}（${before} → ${after}）`);
  };
  const fmtTri = (v: boolean | undefined) => (v === undefined ? "默认" : v ? "开启" : "关闭");
  const diffs: string[] = [];
  if (base.version !== next.version) diffs.push(`推理版本（${base.version} → ${next.version}）`);
  if ((base.cliModelName ?? null) !== (next.cliModelName ?? null)) {
    diffs.push(`模型命令标识（${base.cliModelName ?? "默认"} → ${next.cliModelName ?? "默认"}）`);
  }
  const sideAutoMaxLen = (p: Plan | Plan["decode"]) =>
    "autoMaxModelLen" in p && p.autoMaxModelLen !== undefined ? p.autoMaxModelLen : null;
  pushPoolDiff(
    "长度上限模式",
    (p) => sideAutoMaxLen(p),
    (p) => sideAutoMaxLen(p) ?? "显式数值",
  );
  const sideAllowLong = (p: Plan | Plan["decode"]) =>
    "allowLongMaxModelLen" in p && p.allowLongMaxModelLen !== undefined ? p.allowLongMaxModelLen : undefined;
  pushPoolDiff(
    "超长上下文许可",
    (p) => sideAllowLong(p) ?? null,
    (p) => fmtTri(sideAllowLong(p)),
  );
  pushPoolDiff(
    "权重精度",
    (p) => p.weightPrecision,
    (p) => quant[p.weightPrecision],
  );
  pushPoolDiff(
    "KV 精度",
    (p) => p.kvCacheDtype,
    (p) => p.kvCacheDtype,
  );
  pushPoolDiff(
    "索引 KV 精度",
    (p) => p.indexerKvDtype ?? null,
    (p) => (p.indexerKvDtype === "int8" ? "INT8" : "默认"),
  );
  pushPoolDiff(
    "激活精度",
    (p) => p.activationDtype ?? null,
    (p) => p.activationDtype ?? "自动",
  );
  pushPoolDiff(
    "EPLB",
    (p) => [p.enableEplb ?? null, p.dynamicEplb ?? null, p.numRedundantExperts ?? null],
    (p) => {
      if (p.enableEplb) {
        const parts: string[] = [];
        if (p.dynamicEplb) parts.push("动态");
        parts.push(`冗余 ${p.numRedundantExperts ?? 0}`);
        return `开启（${parts.join(" · ")}）`;
      }
      const orphan: string[] = [];
      if (p.enableEplb === false) orphan.push("显式关闭");
      if (p.dynamicEplb !== undefined) orphan.push(`动态=${String(p.dynamicEplb)}`);
      if (p.numRedundantExperts !== undefined) orphan.push(`冗余 ${p.numRedundantExperts}`);
      return orphan.length > 0 ? `关闭（${orphan.join(" · ")}）` : "关闭";
    },
  );
  pushPoolDiff(
    "共享专家 DP",
    (p) => p.enableSharedExpertDp ?? null,
    (p) => fmtTri(p.enableSharedExpertDp),
  );
  pushPoolDiff(
    "节点内 DP",
    (p) => p.dpLocalSize ?? null,
    (p) => (p.dpLocalSize !== undefined ? String(p.dpLocalSize) : "自动"),
  );
  pushPoolDiff(
    "显存利用率",
    (p) => p.gpuMemoryUtilization,
    (p) => String(p.gpuMemoryUtilization),
  );
  pushPoolDiff(
    "硬件卡型",
    (p) => p.cardId,
    (p) => getAscendCalcCard(p.cardId).shortName,
  );
  pushPoolDiff(
    "单卡显存",
    (p) => p.totalDeviceGiB ?? null,
    (p) =>
      p.totalDeviceGiB !== undefined
        ? `${p.totalDeviceGiB} GiB`
        : `默认 ${getAscendCalcCard(p.cardId).hbmGiB} GiB`,
  );
  pushPoolDiff(
    "权重排布 NZ",
    (p) => p.weightNzMode ?? null,
    (p) => (p.weightNzMode !== undefined ? String(p.weightNzMode) : "默认"),
  );
  pushPoolDiff(
    "MLAPO",
    (p) => p.enableMlapo ?? null,
    (p) => fmtTri(p.enableMlapo),
  );
  pushPoolDiff(
    "HCCL 缓冲",
    (p) => p.hcclBuffsizeMiB ?? null,
    (p) => (p.hcclBuffsizeMiB !== undefined ? `${p.hcclBuffsizeMiB} MiB` : "默认"),
  );
  pushPoolDiff(
    "ModelRunner V2",
    (p) => p.useV2ModelRunner ?? null,
    (p) => fmtTri(p.useV2ModelRunner),
  );
  pushPoolDiff(
    "设备顺序",
    (p) => (p.visibleDevices ? [...p.visibleDevices] : null),
    (p) =>
      p.visibleDevices === undefined
        ? "自动"
        : p.visibleDevices.length > 0
          ? p.visibleDevices.join(",")
          : "空列表",
  );
  const effectiveEnforceEager = (p: Plan | Plan["decode"]) =>
    "enforceEager" in p && p.enforceEager !== undefined ? p.enforceEager : p.cudagraphMode === "NONE";
  const planEagerIdentity = (plan: Plan) => {
    const primaryEff = effectiveEnforceEager(plan);
    const primaryRaw = Object.hasOwn(plan, "enforceEager")
      ? ["own", (plan as unknown as Record<string, unknown>).enforceEager ?? "undefined"]
      : ["derived"];
    const decSide = plan.split ? plan.decode : plan;
    const decodeEff = effectiveEnforceEager(decSide);
    const decodeRaw = !plan.split
      ? ["derived"]
      : !Object.hasOwn(plan.decode, "enforceEager")
        ? ["missing"]
        : plan.decode.enforceEager === (plan.decode.cudagraphMode === "NONE")
          ? ["derived"]
          : ["override", plan.decode.enforceEager ?? "undefined"];
    return JSON.stringify([
      [primaryEff, primaryRaw],
      [decodeEff, decodeRaw],
    ]);
  };
  if (planEagerIdentity(base) !== planEagerIdentity(next)) {
    const beforeEager = formatPoolValue(base, (p) => (effectiveEnforceEager(p) ? "开启" : "关闭"));
    const afterEager = formatPoolValue(next, (p) => (effectiveEnforceEager(p) ? "开启" : "关闭"));
    diffs.push(
      beforeEager === afterEager
        ? `强制 Eager（${beforeEager} 配置变更）`
        : `强制 Eager（${beforeEager} → ${afterEager}）`,
    );
  }
  const explicitBlockFlag = (p: Plan | Plan["decode"]) =>
    "userSpecifiedBlockSize" in p && p.userSpecifiedBlockSize !== undefined ? p.userSpecifiedBlockSize : null;
  pushPoolDiff(
    "显式块大小标记",
    (p) => explicitBlockFlag(p),
    (p) => {
      const f = explicitBlockFlag(p);
      return f === null ? "默认" : f ? "显式指定" : "自动";
    },
  );
  const pushStepSizingDiff = (
    label: string,
    key: "prefillTokens" | "decodeBatchSize" | "decodeContextLen",
  ) => {
    const decodeExplicit = (plan: Plan) =>
      plan.split ? (plan.decode as unknown as Record<string, unknown>)[key] : undefined;
    const idFor = (plan: Plan) => {
      const primary = plan[key] ?? null;
      const dec = decodeExplicit(plan);
      return [primary, dec !== undefined ? ["explicit", canonicalize(dec)] : ["inherited", primary]];
    };
    const beforeId = JSON.stringify(idFor(base));
    const afterId = JSON.stringify(idFor(next));
    if (beforeId === afterId) return;
    const fmtVal = (v: unknown) => (v === undefined || v === null ? "默认" : String(v));
    const fmtFor = (plan: Plan) => {
      const primary = fmtVal(plan[key]);
      const dec = decodeExplicit(plan);
      if (dec === undefined || fmtVal(dec) === primary) return primary;
      return `Prefill ${primary} / Decode ${fmtVal(dec)}`;
    };
    const before = fmtFor(base);
    const after = fmtFor(next);
    diffs.push(before === after ? `${label}（${before} 配置变更）` : `${label}（${before} → ${after}）`);
  };
  pushStepSizingDiff("预填充步长", "prefillTokens");
  pushStepSizingDiff("解码批大小", "decodeBatchSize");
  pushStepSizingDiff("解码上下文", "decodeContextLen");
  const formatSideSpec = (side: Plan | Plan["decode"], draft: Plan["draft"]): string => {
    const hasCfg = !!side.speculativeConfig && Object.keys(side.speculativeConfig).length > 0;
    const cfg = hasCfg ? (canonicalize(side.speculativeConfig) as Record<string, unknown>) : undefined;
    const method =
      typeof side.speculativeConfig?.method === "string" && side.speculativeConfig.method
        ? side.speculativeConfig.method
        : draft
          ? `草稿模型 ${draft.displayName}`
          : undefined;
    const rawTokens =
      side.numSpecTokens ??
      (typeof side.speculativeConfig?.num_speculative_tokens === "number"
        ? side.speculativeConfig.num_speculative_tokens
        : undefined);
    const tokens = rawTokens && rawTokens > 0 ? rawTokens : undefined;
    const sideDraftSpec = "draftModelSpec" in side ? side.draftModelSpec : undefined;
    const sideDraftPrec = "draftWeightPrecision" in side ? side.draftWeightPrecision : undefined;
    const hasDraft = !!draft || !!sideDraftSpec || sideDraftPrec !== undefined;
    if (!hasDraft && tokens === undefined && !cfg) return "停用";
    const parts: string[] = [];
    if (method) parts.push(method);
    if (tokens !== undefined) parts.push(`${tokens} tokens`);
    if (cfg) {
      const extra = Object.entries(cfg)
        .filter(([k]) => k !== "method" && k !== "num_speculative_tokens")
        .map(([k, v]) => `${k}=${JSON.stringify(v)}`);
      if (extra.length > 0) parts.push(extra.join(", "));
    }
    if (draft && method && !method.startsWith("草稿模型")) parts.push(draft.displayName);
    return parts.length > 0 ? parts.join(" · ") : "启用";
  };
  const sideSpecIdentity = (side: Plan | Plan["decode"], draft: Plan["draft"]) => {
    const sideDraftSpec = "draftModelSpec" in side ? side.draftModelSpec : undefined;
    const sideDraftPrec = "draftWeightPrecision" in side ? side.draftWeightPrecision : undefined;
    if (
      draft === undefined &&
      sideDraftSpec === undefined &&
      sideDraftPrec === undefined &&
      side.numSpecTokens === undefined &&
      side.speculativeConfig === undefined
    )
      return null;
    return [
      draft?.compactConfigJson ?? null,
      draft?.displayName ?? null,
      canonicalize(draft?.spec ?? null),
      canonicalize(sideDraftSpec ?? null),
      sideDraftPrec ?? null,
      side.numSpecTokens ?? null,
      side.speculativeConfig !== undefined ? canonicalize(side.speculativeConfig) : null,
    ];
  };
  const planSpecIdentity = (plan: Plan) =>
    JSON.stringify([
      sideSpecIdentity(plan, plan.draft),
      sideSpecIdentity(plan.split ? plan.decode : plan, plan.draft),
    ]);
  if (planSpecIdentity(base) !== planSpecIdentity(next)) {
    const beforeSpec = formatPoolValue(base, (p) => formatSideSpec(p, base.draft));
    const afterSpec = formatPoolValue(next, (p) => formatSideSpec(p, next.draft));
    diffs.push(
      beforeSpec === afterSpec
        ? `投机解码（${beforeSpec} 配置变更）`
        : `投机解码（${beforeSpec} → ${afterSpec}）`,
    );
  }
  if (base.connector !== next.connector) {
    diffs.push(`连接器（${base.connector} → ${next.connector}）`);
  }
  const baseDecode = baseDecodeSide as unknown as Record<string, unknown>;
  const nextDecode = nextDecodeSide as unknown as Record<string, unknown>;
  const baseRec = base as unknown as Record<string, unknown>;
  const nextRec = next as unknown as Record<string, unknown>;
  const extraKeys = new Set([
    ...Object.keys(baseRec),
    ...Object.keys(nextRec),
    ...Object.keys(baseDecode),
    ...Object.keys(nextDecode),
  ]);
  const extraSlot = (obj: Record<string, unknown>, key: string) => {
    if (!Object.hasOwn(obj, key)) return ["absent"] as const;
    const val = obj[key];
    if (val === undefined) return ["undefined"] as const;
    return ["value", typeof val, canonicalize(val)] as const;
  };
  for (const key of [...extraKeys].sort()) {
    if (ACCOUNTED_POOL_KEYS.has(key)) continue;
    const primarySlot = (rec: Record<string, unknown>) =>
      ACCOUNTED_PRIMARY_ONLY_KEYS.has(key) ? null : extraSlot(rec, key);
    const decodeSlot = (plan: Plan, dec: Record<string, unknown>) =>
      !plan.split && ACCOUNTED_PRIMARY_ONLY_KEYS.has(key) ? (["absent"] as const) : extraSlot(dec, key);
    const beforeVal = JSON.stringify([primarySlot(baseRec), decodeSlot(base, baseDecode)]);
    const afterVal = JSON.stringify([primarySlot(nextRec), decodeSlot(next, nextDecode)]);
    if (beforeVal !== afterVal) diffs.push(`${key}（配置变更）`);
  }
  return diffs.length > 0
    ? `已固定当前调度参数，比较${diffs.join("、")}及拓扑、并行度与副本数变化。`
    : "已固定当前调度参数，仅比较拓扑、并行度与副本数变化。";
}

export interface CandidatesState {
  readonly mode: SearchInput["mode"];
  readonly schedulerMode: SchedulerSearchMode;
  readonly more: boolean;
  readonly count: number;
  readonly busy: boolean;
  readonly error: string;
  readonly errorBasisKey?: string | undefined;
  readonly result?: SearchResult | undefined;
  readonly resultBasisKey?: string | undefined;
  readonly resultEpoch?: number | undefined;
  readonly index: number;
}

export function createCandidatesController(
  getCurrent: () => DetailProps["current"],
  onChange: () => void,
  makeWorker: () => Worker = () =>
    new Worker(new URL("./search.worker.ts", import.meta.url), { type: "module" }),
) {
  let task: { worker: Worker; basisKey: string; errorKey: string } | null = null;
  let nextResultEpoch = 1;
  let disposed = false;
  let state: CandidatesState = {
    mode: "all",
    schedulerMode: "joint",
    more: false,
    count: getCurrent().w.concurrency,
    busy: false,
    error: "",
    errorBasisKey: undefined,
    result: undefined,
    resultBasisKey: undefined,
    resultEpoch: undefined,
    index: 0,
  };
  const update = (patch: Partial<CandidatesState>) => {
    state = { ...state, ...patch };
    onChange();
  };
  const reset = (patch: Partial<CandidatesState>) => {
    task?.worker.terminate();
    task = null;
    update({
      ...patch,
      busy: false,
      result: undefined,
      resultBasisKey: undefined,
      resultEpoch: undefined,
      index: 0,
      error: "",
      errorBasisKey: undefined,
    });
  };
  function stop() {
    task?.worker.terminate();
    task = null;
    update({ busy: false });
  }
  function activate() {
    disposed = false;
  }
  function dispose() {
    disposed = true;
    nextResultEpoch++;
    task?.worker.terminate();
    task = null;
    state = {
      ...state,
      busy: false,
      result: undefined,
      resultBasisKey: undefined,
      resultEpoch: undefined,
      index: 0,
      error: "",
      errorBasisKey: undefined,
    };
  }
  function isDisposed() {
    return disposed;
  }
  function isActiveResult(epoch: number | undefined, current: SearchBasis = getCurrent()): boolean {
    return (
      !disposed &&
      epoch !== undefined &&
      state.result !== undefined &&
      state.resultEpoch === epoch &&
      state.resultBasisKey === searchBasisKey(current)
    );
  }
  function sync(current: SearchBasis = getCurrent()) {
    const currentKey = searchBasisKey(current);
    const currentErrKey = errorBasisKey(current);
    const staleTask = task !== null && task.basisKey !== currentKey;
    const staleResult = state.resultBasisKey !== undefined && state.resultBasisKey !== currentKey;
    const staleError = state.errorBasisKey !== undefined && state.errorBasisKey !== currentErrKey;
    if (!staleTask && !staleResult && !staleError) return;
    if (staleTask) {
      task?.worker.terminate();
      task = null;
    }
    update({
      busy: staleTask ? false : state.busy,
      result: staleResult ? undefined : state.result,
      resultBasisKey: staleResult ? undefined : state.resultBasisKey,
      resultEpoch: staleResult ? undefined : state.resultEpoch,
      index: staleResult ? 0 : state.index,
      error: staleTask || staleError ? "" : state.error,
      errorBasisKey: staleTask || staleError ? undefined : state.errorBasisKey,
    });
  }
  function getState(current: SearchBasis = getCurrent()): CandidatesState {
    const currentKey = searchBasisKey(current);
    const currentErrKey = errorBasisKey(current);
    const taskMatches = task === null || task.basisKey === currentKey;
    const resultMatches = state.resultBasisKey === undefined || state.resultBasisKey === currentKey;
    const errorMatches = state.errorBasisKey === undefined || state.errorBasisKey === currentErrKey;
    if (taskMatches && resultMatches && errorMatches) return state;
    return {
      ...state,
      busy: taskMatches ? state.busy : false,
      result: resultMatches ? state.result : undefined,
      resultBasisKey: resultMatches ? state.resultBasisKey : undefined,
      resultEpoch: resultMatches ? state.resultEpoch : undefined,
      index: resultMatches ? state.index : 0,
      error: taskMatches && errorMatches ? state.error : "",
      errorBasisKey: taskMatches && errorMatches ? state.errorBasisKey : undefined,
    };
  }
  function search() {
    task?.worker.terminate();
    task = null;
    const currentSnapshot = getCurrent();
    const { m, s, w } = currentSnapshot;
    const basisKey = searchBasisKey(currentSnapshot);
    const errorKey = errorBasisKey(currentSnapshot);
    const { mode, schedulerMode, more, count } = state;
    update({
      result: undefined,
      resultBasisKey: undefined,
      resultEpoch: undefined,
      index: 0,
      error: "",
      errorBasisKey: undefined,
      busy: true,
    });
    try {
      const worker = makeWorker();
      task = { worker, basisKey, errorKey };
      worker.onmessage = ({ data }: { data: { result?: SearchResult; error?: string } }) => {
        if (task?.worker !== worker) return;
        worker.terminate();
        task = null;
        const live = getCurrent();
        if (basisKey !== searchBasisKey(live)) {
          update({
            result: undefined,
            resultBasisKey: undefined,
            resultEpoch: undefined,
            index: 0,
            error: "",
            errorBasisKey: undefined,
            busy: false,
          });
          return;
        }
        if (data.result) {
          update({
            result: data.result,
            resultBasisKey: basisKey,
            resultEpoch: nextResultEpoch++,
            error: "",
            errorBasisKey: undefined,
            busy: false,
          });
          return;
        }
        const keepError = !!data.error && errorKey === errorBasisKey(live);
        update({
          result: undefined,
          resultBasisKey: undefined,
          resultEpoch: undefined,
          error: keepError ? (data.error ?? "") : "",
          errorBasisKey: keepError ? errorKey : undefined,
          busy: false,
        });
      };
      worker.onerror = () => {
        if (task?.worker !== worker) return;
        worker.terminate();
        task = null;
        const live = getCurrent();
        const keepError = basisKey === searchBasisKey(live) && errorKey === errorBasisKey(live);
        update({
          result: undefined,
          resultBasisKey: undefined,
          resultEpoch: undefined,
          index: 0,
          error: keepError ? "搜索引擎载入失败，请刷新重试。" : "",
          errorBasisKey: keepError ? errorKey : undefined,
          busy: false,
        });
      };
      worker.postMessage({
        m,
        s,
        w,
        mode,
        morePrecisions: more,
        concurrent: count,
        schedulerMode,
      } satisfies SearchInput);
    } catch (e) {
      task?.worker.terminate();
      task = null;
      update({
        result: undefined,
        resultBasisKey: undefined,
        resultEpoch: undefined,
        error: e instanceof Error ? e.message : "浏览器未能启动搜索。",
        errorBasisKey: errorKey,
        busy: false,
      });
    }
  }
  return {
    getState,
    isActiveResult,
    setMode: (mode: SearchInput["mode"]) => reset({ mode }),
    setSchedulerMode: (schedulerMode: SchedulerSearchMode) => reset({ schedulerMode }),
    setCount: (count: number) => reset({ count }),
    setMore: (more: boolean) => reset({ more }),
    pick: (index: number) => update({ index }),
    search,
    sync,
    stop,
    activate,
    dispose,
    isDisposed,
  };
}

export default function Candidates({
  current,
  apply,
  compare,
}: Pick<DetailProps, "current" | "apply" | "compare">) {
  const { m, s, w } = current;
  const currentRef = useRef(current);
  currentRef.current = current;
  const [, bump] = useState(0);
  const controllerRef = useRef<ReturnType<typeof createCandidatesController> | null>(null);
  if (!controllerRef.current || controllerRef.current.isDisposed()) {
    controllerRef.current = createCandidatesController(
      () => currentRef.current,
      () => bump((n) => n + 1),
    );
  }
  const ctl = controllerRef.current;
  const { input, output, budget, isolated } = w;
  const basisKey = useMemo(
    () => searchBasisKey({ m, s, w: { input, output, budget, isolated } }),
    [m, s, input, output, budget, isolated],
  );
  const errKey = useMemo(() => errorBasisKey({ m, s, w }), [m, s, w]);
  useEffect(() => {
    void basisKey;
    void errKey;
    ctl.sync(currentRef.current);
  }, [ctl, basisKey, errKey]);
  useEffect(() => {
    ctl.activate();
    return () => ctl.dispose();
  }, [ctl]);
  const { mode, schedulerMode, more, count, busy, error, result, resultBasisKey, resultEpoch, index } =
    ctl.getState(current);

  return (
    <div className="st-form st-search-plans">
      <p>
        {m.name} · {getAscendCalcCard(s.cardId).shortName} · 最多 {w.budget} 台 · {s.version} · {w.input} →{" "}
        {w.output} tokens
      </p>
      <form
        className="st-fields"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) ctl.search();
        }}
      >
        <label>
          候选部署模式
          <select
            disabled={busy}
            value={mode}
            onChange={(e) => ctl.setMode(e.target.value as SearchInput["mode"])}
          >
            <option value="all">混部和双池</option>
            <option value="single">仅混部</option>
            <option value="pd">仅双池</option>
          </select>
        </label>
        <label>
          调度参数策略
          <select
            disabled={busy}
            value={schedulerMode}
            onChange={(e) => ctl.setSchedulerMode(e.target.value as SchedulerSearchMode)}
          >
            <option value="joint">允许联合优化</option>
            <option value="fixed">固定调度参数</option>
          </select>
        </label>
        <label>
          服务总并发下限
          <input
            type="number"
            min={1}
            max={65536}
            required
            disabled={busy}
            value={count || ""}
            onChange={(e) => ctl.setCount(+e.target.value)}
          />
        </label>
        <label>
          <input
            type="checkbox"
            checked={more}
            disabled={busy || !!m.quant}
            onChange={(e) => ctl.setMore(e.target.checked)}
          />
          同时比较常用权重精度
        </label>
        {busy ? (
          <button type="button" className="mc-btn" onClick={() => ctl.stop()}>
            取消搜索
          </button>
        ) : (
          <button type="submit" className="mc-primary">
            <Search />
            搜索候选
          </button>
        )}
      </form>
      <p>
        按当前混部或 Prefill
        的硬件和利用率，按整卡放置，双池实例独占节点，每拓扑按满足目标并发的最小驻留副本数估算。排除支持矩阵明确不支持的特性与精度，按节点数、物理卡数和警告数排序。结果不保证请求速率或时延达标。
      </p>
      {(s.draft || s.visibleDevices || s.numSpecTokens || s.decode.visibleDevices) && (
        <p>搜索会重设设备顺序并停用投机解码。应用前可先和当前方案对比。</p>
      )}
      {busy && <div role="status">正在评估显存、并发容量与参数冲突…</div>}
      {error && <p role="alert">{error}</p>}
      {result && (
        <CandidateReport
          current={current}
          apply={(am, as, aw) => {
            if (ctl.isActiveResult(resultEpoch, currentRef.current)) apply(am, as, aw);
          }}
          compare={(snap) => {
            if (ctl.isActiveResult(resultEpoch, currentRef.current)) compare(snap);
          }}
          result={result}
          resultBasisKey={resultBasisKey}
          count={count}
          index={index}
          pick={ctl.pick}
        />
      )}
    </div>
  );
}
export function CandidateReport({
  current,
  apply,
  compare,
  result,
  resultBasisKey,
  count,
  index,
  pick,
}: Pick<DetailProps, "current" | "apply" | "compare"> & {
  result: SearchResult;
  resultBasisKey?: string | undefined;
  count: number;
  index: number;
  pick: (n: number) => void;
}) {
  const { m } = current;
  const currentBasisKey = searchBasisKey(current);
  const lifecycleRef = useRef<{ result: SearchResult; basisKey: string; revoked: boolean } | null>(null);
  if (!lifecycleRef.current || lifecycleRef.current.result !== result) {
    lifecycleRef.current = {
      result,
      basisKey: resultBasisKey ?? currentBasisKey,
      revoked: resultBasisKey !== undefined && resultBasisKey !== currentBasisKey,
    };
  } else if (lifecycleRef.current.basisKey !== currentBasisKey) {
    lifecycleRef.current.revoked = true;
  }
  const basisValid = !lifecycleRef.current.revoked && lifecycleRef.current.basisKey === currentBasisKey;
  const activeRef = useRef(false);
  activeRef.current = basisValid;
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const w = useMemo(() => ({ ...current.w, concurrency: count }), [current.w, count]);
  const row = result.rows[index];
  const reviewed = useMemo(() => (row ? solve(m, row.next, w.isolated) : undefined), [m, row, w.isolated]);
  if (!basisValid) return null;
  const side = row?.next.split ? row.next.decode : row?.next;
  const max = Math.max(count, ...result.rows.map((r) => r.capacity));
  const percent = (v: number) => (100 * v) / max + "%";
  const enteredReview = result.tested - result.solverEliminated;
  return (
    <>
      <div role="status">
        <strong>{result.count} 种候选拓扑</strong>　共检查 {result.tested} 个配置：初筛淘汰{" "}
        {result.solverEliminated} 个，进入复核 {enteredReview} 个（复核时淘汰 {result.rejected} 个，去重合并{" "}
        {result.deduplicated} 个，保留 {result.count} 个）；独立池评估 {result.poolEvaluated} 次。
      </div>
      {row && reviewed ? (
        <div className="st-content st-fits">
          <CandidateReplayPanel
            {...{
              m,
              s: current.s,
              w,
              rows: result.rows,
              schedulerMode: result.schedulerMode,
              index,
              pick,
            }}
          >
            <div className="mc-scroll">
              <table>
                <thead>
                  <tr>
                    <th>选择部署方案</th>
                    <th>节点</th>
                    <th>物理卡</th>
                    <th title="受每组 KV 和调度上限约束，双池按 Decode 常驻容量计算">常驻并发估算</th>
                    <th>显存余量</th>
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((r, i) => (
                    <tr key={r.id} data-changed={i === index}>
                      <td>
                        <button
                          type="button"
                          className="st-text"
                          aria-pressed={i === index}
                          onClick={() => pick(i)}
                        >
                          {r.label} · {quant[r.next.weightPrecision]}
                        </button>
                        <small>
                          {r.next.split ? "Decode " : ""}KV{" "}
                          {r.next.split ? r.next.decode.kvCacheDtype : r.next.kvCacheDtype} ·{" "}
                          {(r.next.split ? r.next.decode : r.next).cudagraphMode}
                        </small>
                        {r.schedulerChanges.length > 0 && (
                          <small>{formatSchedulerChanges(r.schedulerChanges)}</small>
                        )}
                      </td>
                      <td>{r.nodes}</td>
                      <td>{r.cards}</td>
                      <td>
                        {r.capacity}
                        <span
                          className="st-capacity"
                          title={`目标 ${count}，范围 ${r.low}–${r.high}`}
                          aria-hidden="true"
                        >
                          <span style={{ width: percent(r.capacity) }} />
                          <i style={{ left: percent(count) }} />
                        </span>
                      </td>
                      <td>{r.headroom.toFixed(2)} GiB</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p>
              短线为并发目标 {count}，色条为容量点估计。按每条输入 {w.input}、输出 {w.output} tokens
              计算。双池看 Decode 的常驻容量。应用或对比时同步总并发 {count}。
            </p>
          </CandidateReplayPanel>
          <div className="st-import-summary">
            <strong>
              {row.nodes} 台 · {row.cards} 卡 · {row.ranks} Ranks · {quant[row.next.weightPrecision]}
            </strong>
            <p>
              {row.next.split
                ? `${row.label}　Prefill 长度上限 ${row.next.maxModelLen} · 调度预算 ${row.next.maxNumBatchedTokens} · 每个 DP 组最多 ${row.next.maxNumSeqs} 条序列；Decode 长度上限 ${side!.maxModelLen} · 调度预算 ${side!.maxNumBatchedTokens} · 每个 DP 组最多 ${side!.maxNumSeqs} 条序列`
                : `${row.label}　长度上限 ${side!.maxModelLen} · 调度预算 ${side!.maxNumBatchedTokens} · 每个 DP 组最多 ${side!.maxNumSeqs} 条序列`}
            </p>
            {row.schedulerChanges.length > 0 ? (
              <p>{formatSchedulerChanges(row.schedulerChanges)}</p>
            ) : result.schedulerMode === "fixed" ? (
              <p>{fixedComparisonDisclosure(current.s, row.next)}</p>
            ) : null}
            <p>
              该负载常驻并发 {row.low}–{row.high}，点估计 {row.capacity} · 最小驻留副本数{" "}
              {side!.instanceCount} 个{row.next.split ? " Decode " : ""}实例 × DP {side!.dpSize}
              。余量已扣除录图与运行预留。
            </p>
            {row.warnings.length > 0 && <p>{row.warnings.join(" · ")}</p>}
            <details>
              <summary>逐项核对显存与 KV 块</summary>
              {reviewed.plans.map((plan, i) => (
                <div key={i === 0 ? "first" : "second"} className="st-fit-stage">
                  <strong>
                    {reviewed.pd ? (i ? "Decode" : "Prefill") : "混部"} · 可用 KV 块{" "}
                    {plan.fourQuestions.q2Capacity.usableBlocksPoint.toLocaleString("en-US")}
                  </strong>
                  <SevenStageSection plan={plan} />
                </div>
              ))}
            </details>
            <details>
              <summary>查看未校准的时延估算</summary>
              <p>
                理论算力和带宽模型　TTFT {Math.round(row.first)} ms · TPOT {row.nextMs.toFixed(1)}{" "}
                ms。仅用于对照候选，未覆盖排队、分位数和具体软件提交。不可据此判定 {w.percentile} 达标。
              </p>
            </details>
            <div className="st-actions">
              <button
                className="mc-btn"
                type="button"
                onClick={() => {
                  if (!mountedRef.current || !activeRef.current) return;
                  compare({ m, s: row.next, w, out: reviewed });
                }}
              >
                <GitCompareArrows />
                用作对比基准
              </button>
              <button
                className="mc-primary"
                type="button"
                onClick={() => {
                  if (!mountedRef.current || !activeRef.current) return;
                  apply(m, row.next, w);
                }}
              >
                应用到工作台 <ArrowRight />
              </button>
            </div>
          </div>
          {result.count > result.rows.length && <p>仅列出前 {result.rows.length} 种拓扑。</p>}
        </div>
      ) : (
        <p>当前枚举范围内没有满足资源和并发约束的配置。可尝试放宽节点上限、改变精度或降低并发。</p>
      )}
      {result.reasons.length > 0 && (
        <details>
          <summary>主要淘汰原因</summary>
          {result.reasons.map(([reason, n]) => (
            <p key={reason}>
              {n > 0 ? `${n} 次 · ` : ""}
              {reason}
            </p>
          ))}
        </details>
      )}
    </>
  );
}
