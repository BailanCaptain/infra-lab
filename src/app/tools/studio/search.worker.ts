import { runSearch, type SearchInput } from "./search";

self.onmessage = (event: MessageEvent<SearchInput>) => {
  try {
    self.postMessage({ result: runSearch(event.data) });
  } catch (err) {
    self.postMessage({ error: err instanceof Error ? err.message : "搜索未完成。" });
  }
};
