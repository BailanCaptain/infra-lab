import { ChevronLeft, ChevronRight, Pause, Play, RotateCcw } from "lucide-react";
import {
  type CSSProperties,
  lazy,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Model } from "../../sim/modelspec/catalog";
import type { DeployPlanReport } from "../../sim/modelspec/deployCalculator";
import { resolveCatalogLayerSpec } from "../../sim/modelspec/draftWeights";
import type { LayerGraph } from "../../sim/modelspec/graph";
import {
  buildLayerExecution,
  type ComputePhase,
  kvDtypeBytes,
  stepIndexForOp,
  weightPrecisionBytes,
} from "../../sim/modelspec/layerExecution";
import type { QuantLayerPrecisionEntry, QuantModuleRole } from "../../sim/modelspec/types";
import { LayerComputeStage, type LayerComputeStageHandle } from "./LayerComputeStage";
import { motionAt, stageAt } from "./layerFlow";

const OP_KEY_QUANT_ROLES: Readonly<Record<string, readonly QuantModuleRole[]>> = {
  engram: ["engram.wkv", "ple.key_proj", "ple.value_proj"],
  "linear_attn.qkv": ["linear_qkvz_proj", "qkv_proj", "q_proj"],
  "linear_attn.gate": ["linear_ba_proj", "linear_gate_proj", "f_a_proj", "g_a_proj", "g_proj"],
  "self_attn.q_a": ["q_a_proj", "qkv_a_proj"],
  "self_attn.q": ["q_b_proj", "q_proj", "qkv_proj"],
  "self_attn.kv": ["kv_a_proj_with_mqa", "k_proj", "v_proj", "qkv_proj"],
  "self_attn.cache": ["compressor.wkv", "compressor.wgate"],
  "self_attn.index": ["indexer", "indexer.compressor.wkv", "indexer.compressor.wgate"],
  "self_attn.attend": ["kv_b_proj"],
  "self_attn.gate": ["g_proj"],
  "attn.o_proj": ["o_proj", "o_a_proj", "o_b_proj"],
  "mlp.up": ["mlp.gate_up_proj", "mlp.gate_proj", "mlp.up_proj"],
  "mlp.down": ["mlp.down_proj"],
  "mlp.routed_down": ["routed_expert_down_proj"],
  "mlp.routed_up": ["routed_expert_up_proj"],
  "mlp.shared": ["shared_experts", "shared_experts.gate_proj", "shared_experts.down_proj"],
};

function resolveWeightedPrecisionBytes(
  counts: Readonly<Record<string, number>> | undefined,
  total: number | undefined,
): number | undefined {
  if (!counts || !total || total <= 0) return undefined;
  let weighted = 0;
  let sum = 0;
  for (const [tok, cnt] of Object.entries(counts)) {
    if (cnt > 0) {
      weighted += cnt * weightPrecisionBytes(tok);
      sum += cnt;
    }
  }
  return sum > 0 ? weighted / sum : undefined;
}

function resolveLayerOpWeightBytes(
  entry: QuantLayerPrecisionEntry | undefined,
  opKey: string,
): number | undefined {
  if (!entry) return undefined;
  if (opKey === "mlp.experts") {
    const weighted = resolveWeightedPrecisionBytes(entry.expertPrecisionCounts, entry.expertTotalCount);
    if (weighted !== undefined) return weighted;
    const tok = entry.modules.experts;
    return tok ? weightPrecisionBytes(tok) : undefined;
  }
  if (opKey === "mlp.shared") {
    const weighted = resolveWeightedPrecisionBytes(
      entry.sharedExpertPrecisionCounts,
      entry.sharedExpertTotalCount,
    );
    if (weighted !== undefined) return weighted;
  }
  const roles = OP_KEY_QUANT_ROLES[opKey];
  if (!roles) return undefined;
  for (const role of roles) {
    const tok = entry.modules[role];
    if (tok) return weightPrecisionBytes(tok);
  }
  return undefined;
}

export const ModelScene = lazy(() => import("./ModelScene"));

const phaseTitle = { read: "读取输入", process: "执行算子", write: "写出结果" };

interface DiscretePlayState {
  readonly index: number;
  readonly phase: "read" | "process" | "write";
  readonly ended: boolean;
}

/** 60fps/120fps imperative playhead driving the multi-rank LayerComputeStage with zero per-frame React setState. */
export function Walkthrough({
  graph,
  initial,
  seekRequest,
  onChange,
  spec,
  plan,
  rank = 0,
}: {
  graph: LayerGraph;
  initial: number;
  seekRequest?: { step: number; nonce: number } | null | undefined;
  onChange: (n: number) => void;
  spec: Model["spec"];
  plan?: DeployPlanReport | undefined;
  rank?: number | undefined;
}) {
  const defaultTp = plan?.inputSummary.tpSize ?? 1;
  const defaultPp = plan?.inputSummary.ppSize ?? 1;
  const defaultDp = plan?.inputSummary.dpSize ?? 1;
  const defaultPcp = plan?.inputSummary.pcpSize ?? 1;
  const defaultDcp = plan?.inputSummary.dcpSize ?? 1;
  const defaultSharedExpertDp = Boolean(plan?.inputSummary.enableSharedExpertDp);
  const defaultEp = plan?.inputSummary.enableEp ? (plan.inputSummary.epWorldSize ?? 1) : 1;
  const isMoeLayer = resolveCatalogLayerSpec(spec, graph.index)?.layer.mlp.kind === "moe";
  const defaultMoeFlatWidth = isMoeLayer ? defaultTp * defaultDp * defaultPcp : 1;
  const defaultSharded = defaultTp > 1 || defaultEp > 1 || defaultMoeFlatWidth > 1;
  const defaultPrefillTokens = plan?.roofline.prefillTokens ?? 512;
  const defaultDecodeBatch = plan?.roofline.decodeBatchSize ?? 16;
  const defaultContextLen = plan?.roofline.decodeContextLen ?? 4096;
  const effectivePrec =
    plan?.inputSummary.effectiveWeightPrecision ?? plan?.inputSummary.weightPrecision ?? "";
  const weightBytes = plan ? weightPrecisionBytes(effectivePrec) : spec.bytesPerParam || 2;
  const staticNoMoe = Boolean(plan && /MoE.*(?:FP16|BF16)/i.test(effectivePrec));
  const expertWeightBytes = plan ? (staticNoMoe ? spec.bytesPerParam || 2 : weightBytes) : weightBytes;
  const kvBytes = plan ? kvDtypeBytes(plan.inputSummary.kvCacheDtype) : 2;
  const quantLayerEntry = plan?.quantPrecisionMap?.layers[graph.index];
  const moduleWeightBytes = useMemo(
    () =>
      quantLayerEntry ? (opKey: string) => resolveLayerOpWeightBytes(quantLayerEntry, opKey) : undefined,
    [quantLayerEntry],
  );

  const [phase, setPhase] = useState<ComputePhase>("decode");
  const [sharded, setSharded] = useState<boolean>(defaultSharded);
  const [previewMultiRank, setPreviewMultiRank] = useState<boolean>(false);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);

  // Sync sharded default when left-hand deployment config changes
  useEffect(() => {
    setSharded(defaultTp > 1 || defaultEp > 1 || defaultMoeFlatWidth > 1);
    setPreviewMultiRank(false);
  }, [defaultTp, defaultEp, defaultMoeFlatWidth]);

  const effectiveTp = sharded ? (defaultTp > 1 ? defaultTp : previewMultiRank ? 4 : 1) : 1;
  const effectiveEp = sharded ? (defaultEp > 1 ? defaultEp : previewMultiRank && isMoeLayer ? 4 : 1) : 1;
  const useRealTopology = sharded && !previewMultiRank;
  const effectivePp = useRealTopology ? defaultPp : 1;
  const effectiveDp = useRealTopology ? defaultDp : 1;
  const effectivePcp = useRealTopology ? defaultPcp : 1;
  const effectiveDcp = useRealTopology ? defaultDcp : 1;

  const execPlan = useMemo(
    () =>
      buildLayerExecution(spec, graph.index, {
        phase,
        prefillTokens: defaultPrefillTokens,
        decodeBatch: defaultDecodeBatch,
        contextLen: defaultContextLen,
        tp: effectiveTp,
        ep: effectiveEp,
        pp: effectivePp,
        dp: effectiveDp,
        pcp: effectivePcp,
        dcp: effectiveDcp,
        enableSharedExpertDp: useRealTopology && defaultSharedExpertDp,
        weightBytes,
        expertWeightBytes,
        moduleWeightBytes,
        kvBytes,
        rank,
        sharded:
          sharded &&
          (effectiveTp > 1 ||
            effectiveEp > 1 ||
            (isMoeLayer && effectiveTp * effectiveDp * effectivePcp > 1)),
      }),
    [
      spec,
      graph.index,
      phase,
      defaultPrefillTokens,
      defaultDecodeBatch,
      defaultContextLen,
      effectiveTp,
      effectiveEp,
      effectivePp,
      effectiveDp,
      effectivePcp,
      effectiveDcp,
      useRealTopology,
      defaultSharedExpertDp,
      weightBytes,
      expertWeightBytes,
      moduleWeightBytes,
      kvBytes,
      rank,
      sharded,
      isMoeLayer,
    ],
  );

  const count = execPlan.steps.length;
  const initialStep = stepIndexForOp(execPlan, initial);
  const positionRef = useRef<number>(initialStep);
  const anchorRef = useRef<{ stepId: string; opId: string; opIndex: number; frac: number }>({
    stepId: execPlan.steps[initialStep]?.id ?? "",
    opId: execPlan.steps[initialStep]?.opId ?? "",
    opIndex: execPlan.steps[initialStep]?.opIndex ?? initial,
    frac: 0,
  });
  const stageRef = useRef<LayerComputeStageHandle>(null);
  const regionRef = useRef<HTMLDivElement>(null);
  const scrubWrapRef = useRef<HTMLDivElement>(null);
  const scrubInputRef = useRef<HTMLInputElement>(null);
  const readDotRef = useRef<HTMLElement>(null);
  const writeDotRef = useRef<HTMLElement>(null);
  const lastSeekNonce = useRef(seekRequest?.nonce ?? 0);

  const [discrete, setDiscrete] = useState<DiscretePlayState>(() => {
    const st = stageAt(initialStep, count);
    return { index: st.index, phase: st.phase, ended: st.ended };
  });
  const discreteRef = useRef<DiscretePlayState>(discrete);

  const commitDiscreteIfChanged = useCallback(
    (st: { index: number; phase: "read" | "process" | "write"; ended: boolean }) => {
      const prev = discreteRef.current;
      if (prev.index !== st.index || prev.phase !== st.phase || prev.ended !== st.ended) {
        const next: DiscretePlayState = { index: st.index, phase: st.phase, ended: st.ended };
        discreteRef.current = next;
        setDiscrete(next);
      }
    },
    [],
  );

  const syncImperativeDom = useCallback(
    (pos: number) => {
      const clamped = Math.max(0, Math.min(count, pos));
      const { fraction, phase: ph } = stageAt(clamped, count);
      const motion = motionAt(fraction);
      stageRef.current?.setFraction(fraction);
      if (scrubWrapRef.current) {
        scrubWrapRef.current.style.setProperty("--cursor", `${(100 * clamped) / Math.max(1, count)}%`);
      }
      if (scrubInputRef.current) {
        scrubInputRef.current.value = String(Math.round(clamped * 100) / 100);
      }
      if (readDotRef.current) {
        const showRead = ph === "read";
        readDotRef.current.style.opacity = showRead ? "1" : "0";
        readDotRef.current.style.transform = `translate3d(${(motion.read * 100).toFixed(2)}%, 0, 0)`;
      }
      if (writeDotRef.current) {
        const showWrite = ph === "write";
        writeDotRef.current.style.opacity = showWrite ? "1" : "0";
        writeDotRef.current.style.transform = `translate3d(${(motion.write * 100).toFixed(2)}%, 0, 0)`;
      }
    },
    [count],
  );

  const applyPosition = useCallback(
    (nextPos: number) => {
      const clamped = Math.max(0, Math.min(count, nextPos));
      positionRef.current = clamped;
      const st = stageAt(clamped, count);
      const curStep = execPlan.steps[Math.min(st.index, count - 1)];
      if (curStep) {
        anchorRef.current = {
          stepId: curStep.id,
          opId: curStep.opId,
          opIndex: curStep.opIndex,
          frac: st.ended ? 0 : st.fraction,
        };
      }
      commitDiscreteIfChanged(st);
      syncImperativeDom(clamped);
    },
    [count, execPlan.steps, commitDiscreteIfChanged, syncImperativeDom],
  );

  // Anchor to the exact same operator (opId) whenever plan changes (Prefill <-> Decode, Logical <-> Sharded)
  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    let targetIdx = execPlan.steps.findIndex((s) => s.id === anchor.stepId);
    if (targetIdx < 0) {
      targetIdx = execPlan.steps.findIndex((s) => s.opId === anchor.opId && !s.isCommStep);
    }
    if (targetIdx < 0) {
      targetIdx = stepIndexForOp(execPlan, anchor.opIndex);
    }
    const nextPos = Math.min(count - 0.001, Math.max(0, targetIdx + Math.min(0.99, anchor.frac)));
    applyPosition(nextPos);
  }, [execPlan, count, applyPosition]);

  // Honor explicit jump requests from right-side Operation panel
  useLayoutEffect(() => {
    if (!seekRequest || seekRequest.nonce === lastSeekNonce.current) return;
    lastSeekNonce.current = seekRequest.nonce;
    const targetStep = stepIndexForOp(execPlan, seekRequest.step);
    setPlaying(false);
    applyPosition(targetStep);
  }, [seekRequest, execPlan, applyPosition]);

  const activeStep = execPlan.steps[Math.min(discrete.index, count - 1)]!;
  const activeOp = graph.ops[activeStep.opIndex]!;

  // Sync only discrete operator index back to ModelStructure (never 60fps floats)
  useEffect(() => {
    onChange(activeStep.opIndex);
  }, [onChange, activeStep.opIndex]);

  // Native VSync 60fps/120fps playback loop with zero 30fps throttle and zero wasted React state setter calls
  useEffect(() => {
    if (!playing) return;
    let previous = performance.now();
    let frame = 0;

    function tick(t: number) {
      const dt = Math.max(0, Math.min(t - previous, 50));
      previous = t;
      const next = Math.min(count, positionRef.current + (dt * speed) / 2200);
      positionRef.current = next;

      const st = stageAt(next, count);
      const curStep = execPlan.steps[Math.min(st.index, count - 1)];
      if (curStep) {
        anchorRef.current = {
          stepId: curStep.id,
          opId: curStep.opId,
          opIndex: curStep.opIndex,
          frac: st.ended ? 0 : st.fraction,
        };
      }
      syncImperativeDom(next);
      commitDiscreteIfChanged(st);

      if (next >= count) {
        setPlaying(false);
        return;
      }
      frame = requestAnimationFrame(tick);
    }

    let seen = true;
    const syncVisibility = () => {
      cancelAnimationFrame(frame);
      if (seen && !document.hidden) {
        previous = performance.now();
        frame = requestAnimationFrame(tick);
      }
    };

    const observer =
      typeof IntersectionObserver !== "undefined" && regionRef.current
        ? new IntersectionObserver(([entry]) => {
            seen = entry ? entry.isIntersecting : true;
            syncVisibility();
          })
        : null;
    if (observer && regionRef.current) observer.observe(regionRef.current);
    else syncVisibility();

    document.addEventListener("visibilitychange", syncVisibility);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      document.removeEventListener("visibilitychange", syncVisibility);
    };
  }, [count, execPlan.steps, playing, speed, syncImperativeDom, commitDiscreteIfChanged]);

  const jump = useCallback(
    (value: number) => {
      setPlaying(false);
      applyPosition(value);
    },
    [applyPosition],
  );

  const isModified = phase !== "decode" || sharded !== defaultSharded || previewMultiRank;

  const resetDefaults = () => {
    setPlaying(false);
    setPhase("decode");
    setSharded(defaultSharded);
    setPreviewMultiRank(false);
    applyPosition(0);
  };

  const upstreamSteps = activeStep.upstreamStepIndices
    .map((idx) => execPlan.steps[idx])
    .filter((s): s is (typeof execPlan.steps)[number] => Boolean(s));
  const downstreamSteps = activeStep.downstreamStepIndices
    .map((idx) => execPlan.steps[idx])
    .filter((s): s is (typeof execPlan.steps)[number] => Boolean(s));
  const initialFrac = stageAt(positionRef.current, count).fraction;

  return (
    <div className="mx-walk" ref={regionRef}>
      <div className="mx-compute-controls" role="toolbar" aria-label="计算演示自变量控制">
        <fieldset className="mx-ctrl-group" aria-label="推理阶段切换">
          <button type="button" aria-pressed={phase === "prefill"} onClick={() => setPhase("prefill")}>
            Prefill · T={defaultPrefillTokens}
          </button>
          <button type="button" aria-pressed={phase === "decode"} onClick={() => setPhase("decode")}>
            Decode · B={defaultDecodeBatch}×1
          </button>
        </fieldset>

        <fieldset className="mx-ctrl-group" aria-label="单卡与并行切分切换">
          <button
            type="button"
            aria-pressed={!sharded}
            onClick={() => {
              setSharded(false);
              setPreviewMultiRank(false);
            }}
          >
            逻辑单卡
          </button>
          <button
            type="button"
            aria-pressed={sharded}
            onClick={() => {
              setSharded(true);
              if (!defaultSharded) setPreviewMultiRank(true);
            }}
          >
            {defaultSharded
              ? `当前部署 (TP=${defaultTp}${isMoeLayer && defaultEp > 1 ? ` · EP=${defaultEp}` : ""})`
              : `模拟切分 (TP=4${isMoeLayer ? " · EP=4" : ""})`}
          </button>
        </fieldset>

        <div className="mx-ctrl-meta">
          <span>上下文 {defaultContextLen.toLocaleString("en-US")}</span>
          {isModified && (
            <button type="button" className="mx-ctrl-reset" onClick={resetDefaults}>
              <RotateCcw />
              复位配置
            </button>
          )}
        </div>
      </div>

      <div className="mx-field mx-field-compute">
        <LayerComputeStage
          ref={stageRef}
          plan={execPlan}
          stepIndex={discrete.index}
          initialFraction={initialFrac}
          inspectedRank={rank}
          onSelectStep={jump}
        />
      </div>

      <section
        className="mx-play mx-play-fixed"
        data-phase={discrete.phase}
        data-step={discrete.index}
        data-ended={discrete.ended}
      >
        <div className="mx-timeline">
          <button
            type="button"
            className="mx-toggle"
            onClick={() => {
              if (discrete.ended) applyPosition(0);
              setPlaying((p) => !p);
            }}
          >
            {playing ? <Pause /> : discrete.ended ? <RotateCcw /> : <Play />}
            {playing ? "暂停" : discrete.ended ? "重播" : "播放"}
          </button>
          <button
            type="button"
            aria-label="上一步"
            disabled={discrete.index === 0}
            onClick={() => jump(discrete.index - 1)}
          >
            <ChevronLeft />
          </button>
          <div
            ref={scrubWrapRef}
            className="mx-scrub"
            style={
              {
                "--cursor": `${(100 * positionRef.current) / Math.max(1, count)}%`,
                "--segment": `${100 / Math.max(1, count)}%`,
              } as CSSProperties
            }
          >
            <input
              ref={scrubInputRef}
              type="range"
              aria-label="计算步骤"
              aria-valuetext={`第 ${discrete.index + 1} 步，${activeStep.name}，${phaseTitle[discrete.phase]}`}
              min={0}
              max={count}
              step={0.01}
              defaultValue={positionRef.current}
              onInput={(e) => jump(+e.currentTarget.value)}
            />
          </div>
          <button
            type="button"
            aria-label="下一步"
            disabled={discrete.ended}
            onClick={() => jump(discrete.index + 1)}
          >
            <ChevronRight />
          </button>
          <code>
            {String(discrete.index + 1).padStart(2, "0")} / {count}
          </code>
          <select aria-label="播放速度" value={speed} onChange={(e) => setSpeed(+e.target.value)}>
            {[0.5, 1, 2].map((n) => (
              <option key={n} value={n}>
                {n}×
              </option>
            ))}
          </select>
        </div>

        <div className="mx-transfer mx-transfer-fixed">
          <div className="mx-sources">
            <small>读取自（上游）</small>
            {upstreamSteps.length > 0 ? (
              <div>
                {upstreamSteps.map((src) => (
                  <button
                    key={src.id}
                    type="button"
                    onClick={() => jump(src.stepIndex)}
                    title={`${src.name} · ${src.localOutputShape}`}
                  >
                    {src.shortLabel}
                  </button>
                ))}
              </div>
            ) : (
              <b>{graph.index === 0 ? "Token ID" : `L${graph.index - 1} 输出`}</b>
            )}
          </div>
          <span className="mx-edge">
            <span className="mx-edge-track" ref={readDotRef} style={{ opacity: 0 }}>
              <i />
            </span>
          </span>
          <div className="mx-active-op">
            <b title={activeStep.name}>{activeStep.shortLabel}</b>
            <small>{discrete.ended ? "本层完成" : phaseTitle[discrete.phase]}</small>
          </div>
          <span className="mx-edge">
            <span className="mx-edge-track" ref={writeDotRef} style={{ opacity: 0 }}>
              <i />
            </span>
          </span>
          <div className="mx-destination">
            <small>
              {activeStep.isCommStep ? "归约输出至（下游）" : activeOp.shape ? "输出至（下游）" : "缓存去向"}
            </small>
            {downstreamSteps.length > 0 ? (
              <div className="mx-consumers">
                {downstreamSteps.map((dst) => (
                  <button
                    key={dst.id}
                    type="button"
                    className="mx-consumer-chip"
                    data-writing={discrete.phase === "write" || undefined}
                    onClick={() => jump(dst.stepIndex)}
                    title={`${dst.name} · 读取 ${dst.localInputShape}`}
                  >
                    {dst.shortLabel}
                  </button>
                ))}
              </div>
            ) : (
              <span className="mx-terminal-tag">
                {graph.index + 1 < spec.numLayers ? `移交 L${graph.index + 1}` : "移交输出头"}
              </span>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
