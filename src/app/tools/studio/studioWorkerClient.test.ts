import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { getCatalogModel } from "../../../sim/modelspec/catalog";
import { modelslimLoader } from "../../../sim/modelspec/modelslim";
import { corpusLoader, EMPTY_CORPUS, getCorpusOrEmpty } from "../../../sim/pareto/a3/corpus";
import { forwardWindowsLoader } from "../../../sim/pareto/a3/forwardWindows";
import { kernelsLoader } from "../../../sim/pareto/a3/kernels";
import { setGlobalSimJsonLoaderOptionsForTest } from "../../../sim/shared/simJsonLoader";
import { pack, unpack } from "./archive";
import { buildSimulationRequest } from "./browserExperiment";
import ForwardProfile from "./ForwardTrace";
import Performance from "./PerformanceView";
import { defaultLoad } from "./performance";
import { solve, starter } from "./plan";
import { executeExperimentTask, executeSearchTask } from "./studioComputeTasks";
import { runMeasurementImport, runTrafficImport } from "./studioImportTasks";
import { createStudioWorkerLease } from "./studioWorkerClient";
import type {
  StudioTaskKind,
  StudioTaskResultMap,
  StudioWorkerRequest,
  StudioWorkerResponse,
} from "./studioWorkerProtocol";

class MockStudioWorker {
  onmessage: ((event: MessageEvent<StudioWorkerResponse>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  requests: StudioWorkerRequest[] = [];
  terminated = false;

  postMessage(req: StudioWorkerRequest) {
    this.requests.push(req);
  }
  terminate() {
    this.terminated = true;
  }
  emitProgress(id: number, done: number, total: number) {
    this.onmessage?.({
      data: { id, kind: "experiment", type: "progress", progress: { done, total } },
    } as MessageEvent<StudioWorkerResponse>);
  }
  emitResult<K extends StudioTaskKind>(id: number, kind: K, result: StudioTaskResultMap[K]) {
    this.onmessage?.({
      data: { id, kind, type: "result", ok: true, result },
    } as MessageEvent<StudioWorkerResponse>);
  }
  emitError(id: number, kind: StudioTaskKind, error: string) {
    this.onmessage?.({
      data: { id, kind, type: "result", ok: false, error },
    } as MessageEvent<StudioWorkerResponse>);
  }
}

describe("StudioWorkerLease", () => {
  it("isolates concurrent leases so cancelling search never disturbs in-flight experiment or measurement", async () => {
    const searchWorkers: MockStudioWorker[] = [];
    const expWorkers: MockStudioWorker[] = [];
    const measWorkers: MockStudioWorker[] = [];

    const searchLease = createStudioWorkerLease({
      workerFactory: () => {
        const w = new MockStudioWorker();
        searchWorkers.push(w);
        return w as unknown as Worker;
      },
      idleTtlMs: 60_000,
    });
    const expLease = createStudioWorkerLease({
      workerFactory: () => {
        const w = new MockStudioWorker();
        expWorkers.push(w);
        return w as unknown as Worker;
      },
      idleTtlMs: 60_000,
    });
    const measLease = createStudioWorkerLease({
      workerFactory: () => {
        const w = new MockStudioWorker();
        measWorkers.push(w);
        return w as unknown as Worker;
      },
      idleTtlMs: 60_000,
    });

    const m = getCatalogModel("qwen3-8b")!;
    const s = starter(m);
    const searchRun = searchLease.run("search", {
      m,
      s,
      w: defaultLoad,
      mode: "single",
      morePrecisions: false,
      concurrent: 4,
      schedulerMode: "fixed",
    });
    const progressEvents: Array<{ done: number; total: number }> = [];
    const expInput = buildSimulationRequest({
      m,
      s,
      input: 128,
      output: 4,
      concurrency: 2,
      isolated: false,
      simQps: 1,
      simReserve: 20,
      requests: 4,
      arrival: "burst",
    });
    const expRun = expLease.run("experiment", expInput, {
      onProgress: (p) => progressEvents.push(p),
    });
    const fakeFile = new File(["{}"], "bench.json", { type: "application/json" });
    const measRun = measLease.run("measurement", fakeFile);

    // Cancel search in-flight -> terminates ONLY search's worker.
    searchRun.cancel();
    await expect(searchRun.promise).rejects.toMatchObject({ name: "AbortError" });
    expect(searchWorkers[0]!.terminated).toBe(true);
    expect(expWorkers[0]!.terminated).toBe(false);
    expect(measWorkers[0]!.terminated).toBe(false);

    // Experiment progress + result and measurement result complete normally.
    expWorkers[0]!.emitProgress(expRun.reqId, 2, 4);
    expect(progressEvents).toEqual([{ done: 2, total: 4 }]);
    const expResult = (await executeExperimentTask(expInput, () => {})).result;
    expWorkers[0]!.emitResult(expRun.reqId, "experiment", expResult);
    await expect(expRun.promise).resolves.toBe(expResult);

    const measResult = { report: { n: 1 } } as unknown as StudioTaskResultMap["measurement"];
    measWorkers[0]!.emitResult(measRun.reqId, "measurement", measResult);
    await expect(measRun.promise).resolves.toBe(measResult);

    // Both completed leases keep warm workers until dispose().
    expect(expLease.hasWarmWorker()).toBe(true);
    expect(measLease.hasWarmWorker()).toBe(true);
    searchLease.dispose();
    expLease.dispose();
    measLease.dispose();
    expect(expWorkers[0]!.terminated).toBe(true);
    expect(measWorkers[0]!.terminated).toBe(true);
  });

  it("reuses warm worker across sequential completed tasks, recycles on idle TTL, and recovers after fatal error", async () => {
    const workers: MockStudioWorker[] = [];
    const lease = createStudioWorkerLease({
      workerFactory: () => {
        const w = new MockStudioWorker();
        workers.push(w);
        return w as unknown as Worker;
      },
      idleTtlMs: 30,
    });

    const m = getCatalogModel("qwen3-8b")!;
    const s = starter(m);
    const input = {
      m,
      s,
      w: { ...defaultLoad, budget: 2, input: 128, output: 4, concurrency: 2 },
      mode: "single" as const,
      morePrecisions: false,
      concurrent: 2,
      schedulerMode: "fixed" as const,
    };

    const first = lease.run("search", input);
    const searchResult = await executeSearchTask(input);
    workers[0]!.emitResult(first.reqId, "search", searchResult);
    await expect(first.promise).resolves.toBe(searchResult);
    expect(workers).toHaveLength(1);
    expect(workers[0]!.terminated).toBe(false);

    // Second run reuses the exact same warm Worker instance.
    const second = lease.run("search", input);
    expect(workers).toHaveLength(1);
    workers[0]!.emitResult(second.reqId, "search", searchResult);
    await expect(second.promise).resolves.toBe(searchResult);

    // Wait beyond idleTtlMs -> warm Worker is automatically terminated.
    await new Promise((r) => setTimeout(r, 60));
    expect(workers[0]!.terminated).toBe(true);
    expect(lease.hasWarmWorker()).toBe(false);

    // Fatal worker error terminates and next run spawns a fresh Worker cleanly.
    const third = lease.run("search", input);
    expect(workers).toHaveLength(2);
    workers[1]!.onerror?.({ message: "boom" } as ErrorEvent);
    await expect(third.promise).rejects.toThrow("搜索引擎载入失败");
    expect(workers[1]!.terminated).toBe(true);

    const fourth = lease.run("search", input);
    expect(workers).toHaveLength(3);
    workers[2]!.emitResult(fourth.reqId, "search", searchResult);
    await expect(fourth.promise).resolves.toBe(searchResult);

    // Replacing an in-flight run, calling cancelActive(), or calling dispose() rejects the previous promise cleanly.
    const superseded = lease.run("search", input);
    const replacement = lease.run("search", input);
    await expect(superseded.promise).rejects.toMatchObject({ name: "AbortError" });
    lease.cancelActive();
    await expect(replacement.promise).rejects.toMatchObject({ name: "AbortError" });

    const disposedRun = lease.run("search", input);
    lease.dispose();
    await expect(disposedRun.promise).rejects.toMatchObject({ name: "AbortError" });
  });

  it("executes measurement/traffic import tasks and experiment transfer extraction cleanly", async () => {
    const benchJson = JSON.stringify({
      num_prompts: 2,
      completed: 2,
      failed: 0,
      max_concurrency: 2,
      request_rate: "inf",
      duration: 1,
      input_lens: [128, 128],
      output_lens: [4, 4],
      ttfts: [0.1, 0.2],
      latencies: [0.5, 0.6],
      start_times: [1, 1.1],
      total_input_tokens: 256,
      total_output_tokens: 8,
      output_throughput: 8,
    });
    const measOut = await runMeasurementImport(new File([benchJson], "bench.json"));
    expect("report" in measOut && measOut.report.n).toBe(2);

    const traceJson = JSON.stringify([
      { arrivalMs: 0, input: 128, output: 16 },
      { arrivalMs: 50, input: 256, output: 32 },
    ]);
    const traceOut = await runTrafficImport(new File([traceJson], "trace.json"));
    expect(traceOut.jobs).toHaveLength(2);

    const m = getCatalogModel("qwen3-8b")!;
    const s = starter(m);
    const expInput = buildSimulationRequest({
      m,
      s,
      input: 128,
      output: 4,
      concurrency: 2,
      isolated: false,
      simQps: 1,
      simReserve: 20,
      requests: 4,
      arrival: "burst",
    });
    const { result, transfer } = await executeExperimentTask(expInput, () => {});
    expect("mode" in result && result.mode).toBe("mixed");
    expect(transfer.length).toBeGreaterThan(0);
    expect(transfer[0]).toBeInstanceOf(ArrayBuffer);
  });

  it("renders PerformanceView (load & evidence), ForwardProfile (Qwen3-32B), and local-module Plans offline without throwing", () => {
    const m = getCatalogModel("qwen3-8b")!;
    const s = starter(m);
    const out = solve(m, s, defaultLoad.isolated);
    const packedLocal = pack({ m, s, w: defaultLoad }, "Offline BF16");

    setGlobalSimJsonLoaderOptionsForTest({ disableNodeFsFallback: true });
    kernelsLoader.resetForTest();
    corpusLoader.resetForTest();
    modelslimLoader.resetForTest();
    forwardWindowsLoader.resetForTest();

    try {
      expect(getCorpusOrEmpty()).toBe(EMPTY_CORPUS);

      const loadHtml = renderToStaticMarkup(
        createElement(Performance, {
          view: "load",
          select: () => {},
          m,
          s,
          out,
          w: defaultLoad,
          set: () => {},
          change: () => {},
          openSearch: () => {},
          goalRevision: 0,
        }),
      );
      expect(loadHtml).toContain("当前方案的吞吐要求");
      expect(loadHtml).toContain("正在载入公开实测基线");

      const evidenceHtml = renderToStaticMarkup(
        createElement(Performance, {
          view: "evidence",
          select: () => {},
          m,
          s,
          out,
          w: defaultLoad,
          set: () => {},
          change: () => {},
          openSearch: () => {},
          goalRevision: 0,
        }),
      );
      expect(evidenceHtml).toContain("公开实测");
      expect(evidenceHtml).toContain("正在载入公开实测基线");

      const forwardHtml = renderToStaticMarkup(createElement(ForwardProfile, { model: "Qwen3-32B" }));
      expect(forwardHtml).toContain("单 rank 执行轨迹");
      expect(forwardHtml).toContain("正在读取设备轨迹");

      // Non-modelscope plans still unpack synchronously offline with zero modelslim fetches.
      const unpacked = unpack(packedLocal);
      expect(unpacked.m.id).toBe(m.id);
    } finally {
      setGlobalSimJsonLoaderOptionsForTest(null);
      kernelsLoader.resetForTest();
      corpusLoader.resetForTest();
      modelslimLoader.resetForTest();
      forwardWindowsLoader.resetForTest();
    }
  });
});
