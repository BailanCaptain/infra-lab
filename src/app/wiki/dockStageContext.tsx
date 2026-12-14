import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

export type DockableKind = "specimen" | "scene" | "diagram";

export interface DockableTarget {
  readonly id: string;
  readonly kind: DockableKind;
  readonly title: string;
}

export interface DockStageContextValue {
  readonly docked: boolean;
  readonly activeTargetId: string | null;
  readonly targets: readonly DockableTarget[];
  readonly stageHost: HTMLDivElement | null;
  readonly setStageHost: (node: HTMLDivElement | null) => void;
  readonly registerTarget: (target: DockableTarget) => () => void;
  readonly dockTarget: (targetId: string) => void;
  readonly undock: () => void;
  readonly toggleDock: (targetId?: string) => void;
}

const DockStageContext = createContext<DockStageContextValue | null>(null);

const KIND_PRIORITY: Record<DockableKind, number> = {
  specimen: 0,
  scene: 1,
  diagram: 2,
};

export function pickDefaultTargetId(targets: readonly DockableTarget[]): string | null {
  if (targets.length === 0) return null;
  let best = targets[0]!;
  for (let i = 1; i < targets.length; i++) {
    const candidate = targets[i]!;
    if (KIND_PRIORITY[candidate.kind] < KIND_PRIORITY[best.kind]) {
      best = candidate;
    }
  }
  return best.id;
}

export function upsertDockTarget(
  prev: readonly DockableTarget[],
  target: DockableTarget,
): readonly DockableTarget[] {
  const idx = prev.findIndex((t) => t.id === target.id);
  if (idx >= 0) {
    const cur = prev[idx]!;
    if (cur.kind === target.kind && cur.title === target.title) return prev;
    const copy = prev.slice();
    copy[idx] = target;
    return copy;
  }
  return [...prev, target];
}

export function removeDockTarget(prev: readonly DockableTarget[], id: string): readonly DockableTarget[] {
  const next = prev.filter((t) => t.id !== id);
  return next.length === prev.length ? prev : next;
}

export function DockStageProvider({
  pageId,
  onWillDock,
  children,
}: {
  readonly pageId?: string | undefined;
  readonly onWillDock?: (() => void) | undefined;
  readonly children: ReactNode;
}) {
  const [docked, setDocked] = useState(false);
  const [activeTargetId, setActiveTargetId] = useState<string | null>(null);
  const [targets, setTargets] = useState<readonly DockableTarget[]>([]);
  const [stageHost, setStageHost] = useState<HTMLDivElement | null>(null);
  const targetsRef = useRef<readonly DockableTarget[]>(targets);
  targetsRef.current = targets;
  const onWillDockRef = useRef(onWillDock);
  onWillDockRef.current = onWillDock;

  // Switching pages resets docked split stage so stale portals never carry across articles.
  const prevPageRef = useRef(pageId);
  useEffect(() => {
    if (prevPageRef.current === pageId) return;
    prevPageRef.current = pageId;
    setDocked(false);
    setActiveTargetId(null);
  }, [pageId]);

  const registerTarget = useCallback((target: DockableTarget) => {
    setTargets((prev) => upsertDockTarget(prev, target));
    return () => {
      setTargets((prev) => removeDockTarget(prev, target.id));
    };
  }, []);

  const dockTarget = useCallback((targetId: string) => {
    onWillDockRef.current?.();
    setActiveTargetId(targetId);
    setDocked(true);
  }, []);

  const undock = useCallback(() => {
    setDocked(false);
  }, []);

  const toggleDock = useCallback(
    (targetId?: string) => {
      if (docked) {
        if (targetId && targetId !== activeTargetId) {
          onWillDockRef.current?.();
          setActiveTargetId(targetId);
          return;
        }
        setDocked(false);
        return;
      }
      const nextId = targetId ?? activeTargetId ?? pickDefaultTargetId(targetsRef.current);
      if (!nextId) return;
      onWillDockRef.current?.();
      setActiveTargetId(nextId);
      setDocked(true);
    },
    [docked, activeTargetId],
  );

  // If the active target unmounts while docked, fall back to another registered target or exit dock mode.
  useEffect(() => {
    if (!docked) return;
    if (activeTargetId && targets.some((t) => t.id === activeTargetId)) return;
    const fallback = pickDefaultTargetId(targets);
    if (fallback) setActiveTargetId(fallback);
    else setDocked(false);
  }, [docked, activeTargetId, targets]);

  // Global Cmd+\ / Ctrl+\ toggle for Docked Split Stage Mode.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      if (event.key !== "\\" && event.code !== "Backslash") return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
      ) {
        return;
      }
      if (!docked && targetsRef.current.length === 0) return;
      event.preventDefault();
      toggleDock();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [docked, toggleDock]);

  const value = useMemo<DockStageContextValue>(
    () => ({
      docked,
      activeTargetId,
      targets,
      stageHost,
      setStageHost,
      registerTarget,
      dockTarget,
      undock,
      toggleDock,
    }),
    [docked, activeTargetId, targets, stageHost, registerTarget, dockTarget, undock, toggleDock],
  );

  return <DockStageContext.Provider value={value}>{children}</DockStageContext.Provider>;
}

export function useOptionalDockStage(): DockStageContextValue | null {
  return useContext(DockStageContext);
}

export function useDockStage(): DockStageContextValue {
  const ctx = useContext(DockStageContext);
  if (!ctx) throw new Error("useDockStage 必须在 DockStageProvider 内调用");
  return ctx;
}
