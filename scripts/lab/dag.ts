export interface LabTaskOutcome {
  readonly ok: boolean;
  readonly detail?: string | undefined;
}

export interface LabTaskNode<Ctx = unknown> {
  readonly id: string;
  readonly description: string;
  readonly deps: readonly string[];
  readonly run: (ctx: Ctx) => Promise<LabTaskOutcome> | LabTaskOutcome;
}

export interface LabStepRecord {
  readonly id: string;
  readonly description: string;
  readonly status: "ok" | "skipped" | "failed";
  readonly durationMs: number;
  readonly detail?: string | undefined;
}

export interface LabDagReport {
  readonly ok: boolean;
  readonly order: readonly string[];
  readonly waves: readonly (readonly string[])[];
  readonly steps: readonly LabStepRecord[];
  readonly totalMs: number;
}

export interface ExecuteDagOptions<Ctx = unknown> {
  readonly dryRun?: boolean | undefined;
  readonly maxConcurrency?: number | undefined;
  readonly onStepStart?: ((node: LabTaskNode<Ctx>) => void) | undefined;
  readonly onStepEnd?: ((record: LabStepRecord) => void) | undefined;
}

/**
 * Deterministic topological resolution of requested target node IDs.
 * Throws a descriptive error on unknown nodes, duplicates, or dependency cycles.
 */
export function resolveDagOrder<Ctx>(
  nodes: readonly LabTaskNode<Ctx>[],
  targets: readonly string[],
): LabTaskNode<Ctx>[] {
  const byId = new Map<string, LabTaskNode<Ctx>>();
  for (const node of nodes) {
    if (byId.has(node.id)) {
      throw new Error(`重复的 DAG 任务节点：${node.id}`);
    }
    byId.set(node.id, node);
  }

  const visited = new Set<string>();
  const visiting: string[] = [];
  const ordered: LabTaskNode<Ctx>[] = [];

  const visit = (id: string) => {
    const cycleIdx = visiting.indexOf(id);
    if (cycleIdx >= 0) {
      const cycle = [...visiting.slice(cycleIdx), id].join(" -> ");
      throw new Error(`检测到 DAG 依赖环：${cycle}`);
    }
    if (visited.has(id)) return;
    const node = byId.get(id);
    if (!node) {
      throw new Error(`未知的 DAG 任务节点：${id}`);
    }
    visiting.push(id);
    for (const dep of node.deps) {
      visit(dep);
    }
    visiting.pop();
    visited.add(id);
    ordered.push(node);
  };

  for (const target of targets) {
    visit(target);
  }
  return ordered;
}

/**
 * Groups a resolved DAG into deterministic topological concurrency waves where every
 * node in wave `k` depends only on nodes in waves `< k`.
 */
export function resolveDagWaves<Ctx>(
  nodes: readonly LabTaskNode<Ctx>[],
  targets: readonly string[],
): LabTaskNode<Ctx>[][] {
  const plan = resolveDagOrder(nodes, targets);
  const depthById = new Map<string, number>();
  const waves: LabTaskNode<Ctx>[][] = [];

  for (const node of plan) {
    let depth = 0;
    for (const dep of node.deps) {
      const depDepth = depthById.get(dep) ?? 0;
      if (depDepth + 1 > depth) depth = depDepth + 1;
    }
    depthById.set(node.id, depth);
    while (waves.length <= depth) waves.push([]);
    waves[depth]!.push(node);
  }

  return waves;
}

/**
 * Executes a DAG with true topological wave concurrency (bounded by `maxConcurrency`),
 * launching all ready nodes whose dependencies have succeeded in parallel while preserving
 * deterministic topological reporting and fail-fast downstream skipping.
 */
export async function executeDag<Ctx>(
  nodes: readonly LabTaskNode<Ctx>[],
  targets: readonly string[],
  ctx: Ctx,
  options?: ExecuteDagOptions<Ctx>,
): Promise<LabDagReport> {
  const startedAt = performance.now();
  const plan = resolveDagOrder(nodes, targets);
  const waves = resolveDagWaves(nodes, targets);
  const waveIds = waves.map((wave) => wave.map((n) => n.id));

  if (options?.dryRun) {
    const steps: LabStepRecord[] = plan.map((node) => {
      const record: LabStepRecord = {
        id: node.id,
        description: node.description,
        status: "skipped",
        durationMs: 0,
        detail: "dry-run",
      };
      options.onStepEnd?.(record);
      return record;
    });
    return {
      ok: true,
      order: plan.map((n) => n.id),
      waves: waveIds,
      steps,
      totalMs: Math.round((performance.now() - startedAt) * 100) / 100,
    };
  }

  const concurrencyLimit =
    typeof options?.maxConcurrency === "number" && Number.isFinite(options.maxConcurrency)
      ? Math.max(1, Math.floor(options.maxConcurrency))
      : Number.POSITIVE_INFINITY;

  const orderRank = new Map(plan.map((n, idx) => [n.id, idx]));
  const nodeById = new Map(plan.map((n) => [n.id, n]));
  const remainingDeps = new Map<string, number>();
  const dependents = new Map<string, string[]>();

  for (const node of plan) {
    const uniqueDeps = new Set(node.deps.filter((dep) => nodeById.has(dep)));
    remainingDeps.set(node.id, uniqueDeps.size);
    for (const dep of uniqueDeps) {
      const list = dependents.get(dep) ?? [];
      list.push(node.id);
      dependents.set(dep, list);
    }
  }

  const readyQueue: LabTaskNode<Ctx>[] = plan.filter((n) => (remainingDeps.get(n.id) ?? 0) === 0);
  const results = new Map<string, LabStepRecord>();
  let ok = true;

  await new Promise<void>((resolveAll) => {
    let activeCount = 0;

    const finishIfDone = () => {
      if (activeCount === 0 && (!ok || readyQueue.length === 0)) {
        resolveAll();
      }
    };

    const launchReady = () => {
      while (ok && activeCount < concurrencyLimit && readyQueue.length > 0) {
        const node = readyQueue.shift();
        if (!node) break;
        activeCount += 1;
        options?.onStepStart?.(node);
        const stepStart = performance.now();

        Promise.resolve()
          .then(() => node.run(ctx))
          .then(
            (outcome): LabStepRecord => ({
              id: node.id,
              description: node.description,
              status: outcome.ok ? "ok" : "failed",
              durationMs: Math.round((performance.now() - stepStart) * 100) / 100,
              ...(outcome.detail ? { detail: outcome.detail } : {}),
            }),
            (error): LabStepRecord => ({
              id: node.id,
              description: node.description,
              status: "failed",
              durationMs: Math.round((performance.now() - stepStart) * 100) / 100,
              detail: error instanceof Error ? error.message : String(error),
            }),
          )
          .then((record) => {
            activeCount -= 1;
            results.set(node.id, record);
            options?.onStepEnd?.(record);

            if (record.status !== "ok") {
              ok = false;
            } else if (ok) {
              const newlyReady: LabTaskNode<Ctx>[] = [];
              for (const depId of dependents.get(node.id) ?? []) {
                const nextCount = (remainingDeps.get(depId) ?? 1) - 1;
                remainingDeps.set(depId, nextCount);
                if (nextCount === 0) {
                  const depNode = nodeById.get(depId);
                  if (depNode) newlyReady.push(depNode);
                }
              }
              if (newlyReady.length > 0) {
                readyQueue.push(...newlyReady);
                readyQueue.sort((a, b) => (orderRank.get(a.id) ?? 0) - (orderRank.get(b.id) ?? 0));
              }
            }

            launchReady();
            finishIfDone();
          });
      }
      finishIfDone();
    };

    launchReady();
  });

  // Mark any unstarted downstream/unreached nodes as skipped in canonical topological order
  const steps: LabStepRecord[] = [];
  for (const node of plan) {
    const existing = results.get(node.id);
    if (existing) {
      steps.push(existing);
    } else {
      const skipped: LabStepRecord = {
        id: node.id,
        description: node.description,
        status: "skipped",
        durationMs: 0,
        detail: "upstream failed",
      };
      options?.onStepEnd?.(skipped);
      steps.push(skipped);
    }
  }

  return {
    ok,
    order: plan.map((n) => n.id),
    waves: waveIds,
    steps,
    totalMs: Math.round((performance.now() - startedAt) * 100) / 100,
  };
}
