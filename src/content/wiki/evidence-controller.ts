/**
 * Zod-free evidence view controller, URL builders, and runtime types.
 * Keeps `AppShell` -> `assistant-context.tsx` free of the ~55 KB Zod runtime on initial load.
 */
import type { RepoRef } from "./schema";

export interface EvidenceLine {
  number: number;
  text: string;
}

export type RepoUnavailableReason = "invalid-commit" | "missing-file" | "out-of-range" | "unknown-repo";

export type RawUnavailableReason =
  | "missing-raw"
  | "tampered-raw"
  | "unpublished-raw"
  | "out-of-range"
  | "invalid-raw-ref";

export type EvidenceEntry =
  | {
      ref: string;
      kind: "repo";
      status: "ok";
      repo: string;
      commit: string;
      path: string;
      versionRefs: string[];
      lineStart: number;
      lineEnd: number;
      totalLines: number;
      lines: EvidenceLine[];
      externalHref: string | null;
    }
  | {
      ref: string;
      kind: "repo";
      status: "unavailable";
      reason: RepoUnavailableReason;
      repo: string;
      commit: string;
      path: string;
      versionRefs: string[];
      lineStart?: number | undefined;
      lineEnd?: number | undefined;
      totalLines?: number | undefined;
      externalHref: string | null;
    }
  | {
      ref: string;
      kind: "raw";
      status: "ok";
      path: string;
      lineStart: number;
      lineEnd: number;
      totalLines: number;
      lines: EvidenceLine[];
      rawViewerHref: string | null;
    }
  | {
      ref: string;
      kind: "raw";
      status: "unavailable";
      reason: RawUnavailableReason;
      path?: string | undefined;
      lineStart?: number | undefined;
      lineEnd?: number | undefined;
      totalLines?: number | undefined;
      rawViewerHref: string | null;
    }
  | {
      ref: string;
      kind: "url";
      status: "external";
      externalHref: string;
    };

export interface DiagramPinEvidence {
  pinIndex: number;
  ref: string;
  symbols: string[];
}

export interface DiagramEvidenceGroup {
  diagramId: string;
  caption: string;
  pins: DiagramPinEvidence[];
}

export interface ReaderPageEvidence {
  version: 1;
  revision: string;
  pageId: string;
  pageSources: string[];
  diagrams: DiagramEvidenceGroup[];
  entries: Record<string, EvidenceEntry>;
}

export type EvidenceTarget =
  | { kind: "source"; sourceIndex: number }
  | { kind: "diagram"; diagramId: string; pinIndex: number }
  | { kind: "ref"; ref: string };

export interface EvidenceViewState {
  open: boolean;
  pageId: string | undefined;
  revision: string | undefined;
  target: EvidenceTarget | undefined;
  status: "idle" | "loading" | "ready" | "error";
  pack: ReaderPageEvidence | undefined;
  error: string | undefined;
}

export function resolveActiveEvidence(state: EvidenceViewState): {
  ref: string | undefined;
  entry: EvidenceEntry | undefined;
  diagramGroup: DiagramEvidenceGroup | undefined;
  selectedPin: DiagramPinEvidence | undefined;
} {
  const { pack, target } = state;
  if (!pack || !target) {
    return { ref: undefined, entry: undefined, diagramGroup: undefined, selectedPin: undefined };
  }
  if (target.kind === "source") {
    const ref = pack.pageSources[target.sourceIndex];
    return {
      ref,
      entry: ref ? pack.entries[ref] : undefined,
      diagramGroup: undefined,
      selectedPin: undefined,
    };
  }
  if (target.kind === "diagram") {
    const diagramGroup = pack.diagrams.find((d) => d.diagramId === target.diagramId);
    const selectedPin = diagramGroup?.pins[target.pinIndex] ?? diagramGroup?.pins[0];
    const ref = selectedPin?.ref;
    return { ref, entry: ref ? pack.entries[ref] : undefined, diagramGroup, selectedPin };
  }
  return {
    ref: target.ref,
    entry: pack.entries[target.ref],
    diagramGroup: undefined,
    selectedPin: undefined,
  };
}

function assertReaderPageEvidenceLite(input: unknown): ReaderPageEvidence {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("证据包结构无效");
  }
  const obj = input as Record<string, unknown>;
  if (
    obj.version !== 1 ||
    typeof obj.revision !== "string" ||
    !/^[a-f0-9]{64}$/.test(obj.revision) ||
    typeof obj.pageId !== "string" ||
    !obj.pageId ||
    !Array.isArray(obj.pageSources) ||
    !Array.isArray(obj.diagrams) ||
    !obj.entries ||
    typeof obj.entries !== "object" ||
    Array.isArray(obj.entries)
  ) {
    throw new Error("证据包字段不合法");
  }
  return input as ReaderPageEvidence;
}

const MAX_CONTROLLER_PACKS = 32;

export function createEvidenceViewController(deps: {
  loadPageEvidence: (pageId: string, revision: string) => Promise<ReaderPageEvidence>;
  validate?: ((input: unknown) => ReaderPageEvidence) | undefined;
}) {
  let state: EvidenceViewState = {
    open: false,
    pageId: undefined,
    revision: undefined,
    target: undefined,
    status: "idle",
    pack: undefined,
    error: undefined,
  };
  let requestSeq = 0;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };

  const packKey = (revision: string, pageId: string) => `${revision}\n${pageId}`;
  const readyPacks = new Map<string, ReaderPageEvidence>();
  const inflight = new Map<string, Promise<ReaderPageEvidence>>();
  const validate = deps.validate ?? assertReaderPageEvidenceLite;

  const remember = (requestedPageId: string, pack: ReaderPageEvidence) => {
    for (const id of new Set([requestedPageId, pack.pageId])) {
      const key = packKey(pack.revision, id);
      readyPacks.delete(key);
      readyPacks.set(key, pack);
    }
    while (readyPacks.size > MAX_CONTROLLER_PACKS) readyPacks.delete(readyPacks.keys().next().value!);
  };

  const peek = (pageId: string, revision: string): ReaderPageEvidence | undefined => {
    const key = packKey(revision, pageId);
    const hit = readyPacks.get(key);
    if (hit) {
      readyPacks.delete(key);
      readyPacks.set(key, hit);
    }
    return hit;
  };

  const load = (pageId: string, revision: string): Promise<ReaderPageEvidence> => {
    const key = packKey(revision, pageId);
    const existing = inflight.get(key);
    if (existing) return existing;
    let request: Promise<ReaderPageEvidence>;
    try {
      request = Promise.resolve(deps.loadPageEvidence(pageId, revision));
    } catch (error) {
      request = Promise.reject(error);
    }
    const task = request.then((input) => {
      const parsed = validate(input);
      remember(pageId, parsed);
      return parsed;
    });
    inflight.set(key, task);
    const cleanup = () => {
      if (inflight.get(key) === task) inflight.delete(key);
    };
    task.then(cleanup, cleanup);
    return task;
  };

  const openTarget = async (pageId: string, revision: string, target: EvidenceTarget): Promise<void> => {
    const seq = ++requestSeq;
    const cached = peek(pageId, revision);
    if (cached) {
      state = {
        open: true,
        pageId,
        revision: cached.revision,
        target,
        status: "ready",
        pack: cached,
        error: undefined,
      };
      notify();
      return;
    }
    state = { open: true, pageId, revision, target, status: "loading", pack: undefined, error: undefined };
    notify();
    try {
      const loaded = await load(pageId, revision);
      if (seq !== requestSeq || !state.open) return;
      state = { ...state, revision: loaded.revision, status: "ready", pack: loaded, error: undefined };
      notify();
    } catch (error) {
      if (seq !== requestSeq || !state.open) return;
      state = {
        ...state,
        status: "error",
        pack: undefined,
        error: error instanceof Error ? error.message : String(error),
      };
      notify();
    }
  };

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    prefetch(pageId: string, revision: string): Promise<void> {
      if (peek(pageId, revision)) return Promise.resolve();
      return load(pageId, revision).then(
        () => undefined,
        () => undefined,
      );
    },
    openForSource: (pageId: string, revision: string, sourceIndex: number) =>
      openTarget(pageId, revision, { kind: "source", sourceIndex }),
    openForDiagram: (pageId: string, revision: string, diagramId: string, pinIndex = 0) =>
      openTarget(pageId, revision, { kind: "diagram", diagramId, pinIndex }),
    openForRef: (pageId: string, revision: string, ref: string) =>
      openTarget(pageId, revision, { kind: "ref", ref }),
    selectPin(pinIndex: number) {
      if (!state.open || state.target?.kind !== "diagram") return;
      state = { ...state, target: { ...state.target, pinIndex } };
      notify();
    },
    selectSource(sourceIndex: number) {
      if (!state.open) return;
      state = { ...state, target: { kind: "source", sourceIndex } };
      notify();
    },
    syncContext(pageId: string | undefined, revision: string) {
      if (!state.open) return;
      if (!pageId || state.pageId !== pageId) {
        requestSeq++;
        state = {
          open: false,
          pageId: undefined,
          revision: undefined,
          target: undefined,
          status: "idle",
          pack: undefined,
          error: undefined,
        };
        notify();
        return;
      }
      if (state.revision !== revision && state.target) {
        void openTarget(pageId, revision, state.target);
      }
    },
    invalidateFallback(liveRevision: string) {
      for (const [key, pack] of [...readyPacks.entries()]) {
        if (pack.revision !== liveRevision) readyPacks.delete(key);
      }
      if (state.open && state.pageId && state.target && state.revision !== liveRevision) {
        void openTarget(state.pageId, liveRevision, state.target);
      }
    },
    retry(): Promise<void> {
      if (!state.pageId || !state.revision || !state.target) return Promise.resolve();
      return openTarget(state.pageId, state.revision, state.target);
    },
    close() {
      requestSeq++;
      state = { ...state, open: false, status: "idle", error: undefined };
      notify();
    },
  };
}

export type NormalizedLineRange =
  | { kind: "none" }
  | { kind: "valid"; lineStart: number; lineEnd: number }
  | { kind: "invalid" };

export function normalizeRequestedLineRange(lineStart?: number, lineEnd?: number): NormalizedLineRange {
  if (lineStart === undefined) return { kind: "none" };
  const end = lineEnd ?? lineStart;
  if (!Number.isSafeInteger(lineStart) || !Number.isSafeInteger(end) || lineStart < 1 || end < lineStart) {
    return { kind: "invalid" };
  }
  return { kind: "valid", lineStart, lineEnd: end };
}

export const REPO_GITHUB: Record<string, string> = {
  "vllm-ascend": "vllm-project/vllm-ascend",
  vllm: "vllm-project/vllm",
};

export function repoSourceUrl(ref: RepoRef): string | null {
  const slug = REPO_GITHUB[ref.repo];
  if (!slug) return null;
  const base = `https://github.com/${slug}/blob/${ref.commit}/${ref.path}`;
  const range = normalizeRequestedLineRange(ref.lineStart, ref.lineEnd);
  if (range.kind !== "valid") return base;
  return ref.lineEnd === undefined
    ? `${base}#L${range.lineStart}`
    : `${base}#L${range.lineStart}-L${range.lineEnd}`;
}

export function formatSeedVersionLabel(repo: string, ref: string): string {
  if (ref === "rfork:main" || (repo === "rfork" && ref === "main")) return "RFork 工作版";
  return ref.replace(/^releases\//, "");
}

export function formatSeedPinLabel(_repo: string, pin: string): string {
  if (pin === "glm-5-3-flash" || pin === "glm-5-3-flash-vllm") return "GLM-5.3-Flash 历史基线";
  const verMatch = pin.match(/^v(\d+)-(\d+)-(\d+)(rc\d*)?-(?:tag|tip|main2main)$/);
  if (verMatch) return `v${verMatch[1]}.${verMatch[2]}.${verMatch[3]}${verMatch[4] ?? ""} (历史基线)`;
  if (pin === "main-v1-archive" || pin === "main-phase1-archive") return "历史 main 基线";
  return `历史/案例基线 (${pin})`;
}

export function sortVersionLabels(refs: string[]): string[] {
  return [...new Set(refs)].sort(
    (a, b) => Number(a === "main") - Number(b === "main") || a.localeCompare(b, "en", { numeric: true }),
  );
}
