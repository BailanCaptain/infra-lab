import {
  Component,
  type ComponentType,
  type ErrorInfo,
  lazy,
  type ReactNode,
  type RefObject,
  Suspense,
  useCallback,
  useEffect,
  useState,
} from "react";
import type { SceneLessonId } from "../scene-ids";
import type { Scene2DLabState } from "./scene2dState";
import { compute2DSemanticKey } from "./semanticKey";
import "./Scenes2D.css";

export { compute2DSemanticKey };

export interface Scene2DPlaybackHandle {
  updateContinuous(progress: number): void;
}

export interface Scene2DRouterProps {
  readonly id: SceneLessonId;
  readonly step: number;
  readonly progress: number;
  readonly labState: Scene2DLabState;
  readonly onPatchLabState: (patch: Partial<Scene2DLabState>) => void;
  readonly onSeek: (progress: number) => void;
  readonly playbackRef?: RefObject<Scene2DPlaybackHandle | null> | undefined;
  readonly onSceneReady?: (() => void) | undefined;
  readonly onSceneError?: (() => void) | undefined;
}

interface SplitScene2DEntry<P extends object> {
  readonly key: string;
  readonly getLazy: () => ComponentType<P>;
  readonly getResolved: () => ComponentType<P> | undefined;
  readonly preload: () => Promise<void>;
  readonly resetForRetry: () => void;
}

function createSplitScene2D<P extends object>(
  key: string,
  loader: () => Promise<ComponentType<P>>,
): SplitScene2DEntry<P> {
  let resolved: ComponentType<P> | undefined;
  let inflight: Promise<{ default: ComponentType<P> }> | undefined;

  const load = (): Promise<{ default: ComponentType<P> }> => {
    if (resolved) return Promise.resolve({ default: resolved });
    if (!inflight) {
      inflight = loader()
        .then((comp) => {
          resolved = comp;
          return { default: comp };
        })
        .catch((err: unknown) => {
          inflight = undefined;
          throw err;
        });
    }
    return inflight;
  };

  let lazyComp: ComponentType<P> = lazy(load);
  return {
    key,
    getLazy: () => lazyComp,
    getResolved: () => resolved,
    preload: async () => {
      await load();
    },
    resetForRetry: () => {
      if (!resolved) {
        inflight = undefined;
        lazyComp = lazy(load);
      }
    },
  };
}

const CollectiveCommEntry = createSplitScene2D("collective", () =>
  import("./CollectiveCommScene2D").then((m) => m.CollectiveCommScene2D),
);
const AttentionQkvEntry = createSplitScene2D("attention-qkv", () =>
  import("./AttentionQkvScene2D").then((m) => m.AttentionQkvScene2D),
);
const PdDisaggregationEntry = createSplitScene2D("pd-disaggregation", () =>
  import("./PdDisaggregationScene2D").then((m) => m.PdDisaggregationScene2D),
);
const KvCpuOffloadEntry = createSplitScene2D("kv-cpu-offload", () =>
  import("./KvCpuOffloadScene2D").then((m) => m.KvCpuOffloadScene2D),
);
const SpRowSplitEntry = createSplitScene2D("sp-row-split", () =>
  import("./SpRowSplitScene2D").then((m) => m.SpRowSplitScene2D),
);
const PcpCausalBalancerEntry = createSplitScene2D("pcp-causal-balancer", () =>
  import("./PcpCausalBalancerScene2D").then((m) => m.PcpCausalBalancerScene2D),
);
const DcpLseMergerEntry = createSplitScene2D("dcp-lse-merger", () =>
  import("./DcpLseMergerScene2D").then((m) => m.DcpLseMergerScene2D),
);

if (import.meta.env.MODE === "test") {
  await Promise.all([
    CollectiveCommEntry.preload(),
    AttentionQkvEntry.preload(),
    PdDisaggregationEntry.preload(),
    KvCpuOffloadEntry.preload(),
    SpRowSplitEntry.preload(),
    PcpCausalBalancerEntry.preload(),
    DcpLseMergerEntry.preload(),
  ]);
}

export function isScene2DResolved(id: SceneLessonId, step: number): boolean {
  if (id === "collective-communication") return Boolean(CollectiveCommEntry.getResolved());
  if (id === "inference-mechanism") {
    if (step === 0) return Boolean(AttentionQkvEntry.getResolved());
    if (step === 2) return Boolean(PdDisaggregationEntry.getResolved());
    if (step === 6) return Boolean(KvCpuOffloadEntry.getResolved());
  }
  if (id === "parallel-mechanism") {
    if (step === 1) return Boolean(SpRowSplitEntry.getResolved());
    if (step === 2) return Boolean(PcpCausalBalancerEntry.getResolved());
    if (step === 3) return Boolean(DcpLseMergerEntry.getResolved());
  }
  return false;
}

function Scene2DMountBeacon({ onReady }: { readonly onReady?: (() => void) | undefined }) {
  useEffect(() => {
    onReady?.();
  }, [onReady]);
  return null;
}

interface Scene2DLoadBoundaryProps {
  readonly entryKey: string;
  readonly onError?: (() => void) | undefined;
  readonly onRetry: () => void;
  readonly children: ReactNode;
}

interface Scene2DLoadBoundaryState {
  readonly failed: boolean;
  readonly requiresReload: boolean;
}

function isModuleImportError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? "");
  return /dynamically imported module|importing a module script|failed to fetch|load failed|chunk/i.test(msg);
}

class Scene2DLoadBoundary extends Component<Scene2DLoadBoundaryProps, Scene2DLoadBoundaryState> {
  override state: Scene2DLoadBoundaryState = { failed: false, requiresReload: false };

  static getDerivedStateFromError(error: unknown): Scene2DLoadBoundaryState {
    return { failed: true, requiresReload: isModuleImportError(error) };
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    this.props.onError?.();
  }

  override componentDidUpdate(prevProps: Scene2DLoadBoundaryProps): void {
    if (prevProps.entryKey !== this.props.entryKey && this.state.failed) {
      this.setState({ failed: false, requiresReload: false });
    }
  }

  override render() {
    if (this.state.failed) {
      return (
        <div className="wiki-scene-loading" role="status">
          <span>图解模块暂未载入，步骤讲解与正文仍可阅读。</span>
          <button
            type="button"
            onClick={() => {
              // Browsers permanently cache rejected ES module URLs in the module map until document reload.
              if (this.state.requiresReload && typeof window !== "undefined") {
                window.location.reload();
                return;
              }
              this.props.onRetry();
              this.setState({ failed: false, requiresReload: false });
            }}
          >
            重新加载
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function SplitSceneHost<P extends object>({
  entry,
  sceneProps,
  onSceneReady,
  onSceneError,
}: {
  readonly entry: SplitScene2DEntry<P>;
  readonly sceneProps: P;
  readonly onSceneReady?: (() => void) | undefined;
  readonly onSceneError?: (() => void) | undefined;
}) {
  const [retryEpoch, setRetryEpoch] = useState(0);
  const handleRetry = useCallback(() => {
    entry.resetForRetry();
    setRetryEpoch((prev) => prev + 1);
  }, [entry]);

  // Synchronous Vitest SSR (`renderToStaticMarkup`) uses preloaded resolved modules directly.
  if (import.meta.env.MODE === "test") {
    const Resolved = entry.getResolved();
    if (Resolved) return <Resolved {...sceneProps} />;
  }

  // Client always keeps the exact same Boundary -> Suspense -> LazyComp tree identity across renders,
  // preventing React from unmounting the interactive lesson subtree on first interaction after load.
  const LazyComp = entry.getLazy();
  return (
    <Scene2DLoadBoundary entryKey={`${entry.key}:${retryEpoch}`} onError={onSceneError} onRetry={handleRetry}>
      <Suspense
        fallback={
          <div className="wiki-scene-loading" role="status">
            正在载入交互机制图…
          </div>
        }
      >
        <LazyComp {...sceneProps} />
        <Scene2DMountBeacon onReady={onSceneReady} />
      </Suspense>
    </Scene2DLoadBoundary>
  );
}

export function Scene2DRouter({
  id,
  step,
  progress,
  labState,
  onPatchLabState,
  onSeek,
  playbackRef,
  onSceneReady,
  onSceneError,
}: Scene2DRouterProps) {
  const hasContinuousMotion =
    id === "collective-communication" ||
    (id === "inference-mechanism" && (step === 2 || step === 6)) ||
    (id === "parallel-mechanism" && step === 3);
  useEffect(() => {
    if (!hasContinuousMotion && playbackRef) {
      playbackRef.current = null;
    }
  }, [hasContinuousMotion, playbackRef]);

  if (id === "collective-communication") {
    return (
      <SplitSceneHost
        entry={CollectiveCommEntry}
        sceneProps={{
          kind: step,
          progress,
          selection: labState.collectiveSelection,
          onChangeSelection: (collectiveSelection) => onPatchLabState({ collectiveSelection }),
          onSeek,
          playbackRef,
        }}
        onSceneReady={onSceneReady}
        onSceneError={onSceneError}
      />
    );
  }
  if (id === "inference-mechanism") {
    if (step === 0) {
      return (
        <SplitSceneHost
          entry={AttentionQkvEntry}
          sceneProps={{
            progress,
            q0: labState.attnQ0,
            focusCh: labState.attnFocusCh,
            onChangeQ0: (attnQ0) => onPatchLabState({ attnQ0 }),
            onChangeFocusCh: (attnFocusCh) => onPatchLabState({ attnFocusCh }),
            onSeek,
          }}
          onSceneReady={onSceneReady}
          onSceneError={onSceneError}
        />
      );
    }
    if (step === 2) {
      return (
        <SplitSceneHost
          entry={PdDisaggregationEntry}
          sceneProps={{
            progress,
            archMode: labState.pdArchMode,
            onChangeArchMode: (pdArchMode) => onPatchLabState({ pdArchMode }),
            onSeek,
            playbackRef,
          }}
          onSceneReady={onSceneReady}
          onSceneError={onSceneError}
        />
      );
    }
    if (step === 6) {
      return (
        <SplitSceneHost
          entry={KvCpuOffloadEntry}
          sceneProps={{
            progress,
            holdBarrier: labState.offloadHoldBarrier,
            onChangeHoldBarrier: (offloadHoldBarrier) => onPatchLabState({ offloadHoldBarrier }),
            onSeek,
            playbackRef,
          }}
          onSceneReady={onSceneReady}
          onSceneError={onSceneError}
        />
      );
    }
  }
  if (id === "parallel-mechanism") {
    if (step === 1) {
      return (
        <SplitSceneHost
          entry={SpRowSplitEntry}
          sceneProps={{
            progress,
            inspectRow: labState.spInspectRow,
            onChangeInspectRow: (spInspectRow) => onPatchLabState({ spInspectRow }),
            onSeek,
          }}
          onSceneReady={onSceneReady}
          onSceneError={onSceneError}
        />
      );
    }
    if (step === 2) {
      return (
        <SplitSceneHost
          entry={PcpCausalBalancerEntry}
          sceneProps={{
            progress,
            mode: labState.pcpMode,
            inspectedRow: labState.pcpInspectedRow,
            onChangeMode: (pcpMode) => onPatchLabState({ pcpMode }),
            onChangeInspectedRow: (pcpInspectedRow) => onPatchLabState({ pcpInspectedRow }),
            onSeek,
          }}
          onSceneReady={onSceneReady}
          onSceneError={onSceneError}
        />
      );
    }
    if (step === 3) {
      return (
        <SplitSceneHost
          entry={DcpLseMergerEntry}
          sceneProps={{
            progress,
            q0: labState.attnQ0,
            onChangeQ0: (attnQ0) => onPatchLabState({ attnQ0 }),
            onSeek,
            playbackRef,
          }}
          onSceneReady={onSceneReady}
          onSceneError={onSceneError}
        />
      );
    }
  }
  return null;
}
