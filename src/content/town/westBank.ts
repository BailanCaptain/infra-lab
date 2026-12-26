import type { Court } from "../../sim/town/world";
import { PRIMARY_READING_STOPS } from "../wiki/reading-paths";

// Keep the preview independent of the full registry. The content test checks every canonical title.
const chapters = {
  17: ["连续排班船闸", "continuous-batching", "Continuous Batching：每步退旧补新、一维紧拼，打破静态批等待"],
  18: ["沉降晶格池", "paged-attention", "PagedAttention：把 KV 显存切成等长物理块"],
  19: ["块表引线工坊", "block-table", "Block Table：请求里的第几个位置，落在缓存池的哪一格"],
  20: ["分块水车台", "chunked-prefill", "Chunked prefill：长提示词分几步算完，正在生成的请求不被卡住"],
  21: ["前缀留印莲池", "prefix-caching", "Prefix caching：相同的开头只算一次，靠什么认"],
  22: ["调度分水总闸", "vllm-scheduler", "Scheduler：每一步给哪些请求算几个 token"],
} as const satisfies Record<Court, readonly [string, string, string]>;
export const courts = (Object.keys(chapters).map(Number) as Court[]).map((id) => {
  const [name, chapterId, title] = chapters[id];
  const stop = PRIMARY_READING_STOPS[id - 1];
  if (stop?.act !== "act-5-shared-machine" || stop.id !== chapterId)
    throw Error(`西岸第 ${id} 院与顺读主干不匹配`);
  return { id, name, chapterId, title };
});
