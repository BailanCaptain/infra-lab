import type { StudioWorkerRequest, StudioWorkerResponse } from "./studioWorkerProtocol";

function fallbackErrorMessage(kind: StudioWorkerRequest["kind"]): string {
  switch (kind) {
    case "search":
      return "搜索未完成。";
    case "experiment":
      return "回放失败";
    case "measurement":
      return "文件读取失败。";
    case "traffic":
      return "请求轨迹读取失败";
  }
}

self.onmessage = async (event: MessageEvent<StudioWorkerRequest>) => {
  const req = event.data;
  try {
    if (req.kind === "measurement") {
      const mod = await import("./studioImportTasks");
      const result = await mod.runMeasurementImport(req.payload);
      const reply: StudioWorkerResponse = {
        id: req.id,
        kind: "measurement",
        type: "result",
        ok: true,
        result,
      };
      self.postMessage(reply);
      return;
    }
    if (req.kind === "traffic") {
      const mod = await import("./studioImportTasks");
      const result = await mod.runTrafficImport(req.payload);
      const reply: StudioWorkerResponse = {
        id: req.id,
        kind: "traffic",
        type: "result",
        ok: true,
        result,
      };
      self.postMessage(reply);
      return;
    }
    const mod = await import("./studioComputeTasks");
    if (req.kind === "search") {
      const result = await mod.executeSearchTask(req.payload);
      const reply: StudioWorkerResponse = {
        id: req.id,
        kind: "search",
        type: "result",
        ok: true,
        result,
      };
      self.postMessage(reply);
      return;
    }
    const { result, transfer } = await mod.executeExperimentTask(req.payload, (done, total) => {
      const progress: StudioWorkerResponse = {
        id: req.id,
        kind: "experiment",
        type: "progress",
        progress: { done, total },
      };
      self.postMessage(progress);
    });
    const reply: StudioWorkerResponse = {
      id: req.id,
      kind: "experiment",
      type: "result",
      ok: true,
      result,
    };
    self.postMessage(reply, { transfer });
  } catch (err) {
    const reply: StudioWorkerResponse = {
      id: req.id,
      kind: req.kind,
      type: "result",
      ok: false,
      error: err instanceof Error ? err.message : fallbackErrorMessage(req.kind),
    };
    self.postMessage(reply);
  }
};
