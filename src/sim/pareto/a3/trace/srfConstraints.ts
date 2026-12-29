import type { WorkbenchConfigOverrides } from "./types";

/** vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1400-L1419 */
export function shortRequestFirstBlocker(cfg: WorkbenchConfigOverrides): string | null {
  if (!cfg.shortRequestFirst?.enabled) return null;
  if ((cfg.schedulingPolicy ?? "fcfs") !== "fcfs")
    return "短请求优先要求 FCFS 调度策略（--scheduling-policy fcfs）。";
  if (cfg.batchJobSchedEnabled) return "短请求优先与批作业调度器 batch_job_sched_config 互斥。";
  if (cfg.kvRole === "kv_consumer")
    return "短请求优先仅支持预填充或混部节点，不能用于 kv_consumer 解码节点。";
  return null;
}
