import { type GameReply, type GameRequest, protocol } from "../../sim/town/replay";
import { simulateGame } from "../../sim/town/scenarios";

const scope = self as unknown as DedicatedWorkerGlobalScope;
let latest = 0;
scope.onmessage = async ({ data }: MessageEvent<GameRequest>) => {
  const { requestVersion, settings } = data;
  if (requestVersion <= latest) return;
  latest = requestVersion;
  let reply: GameReply;
  try {
    if (data.protocol !== protocol) throw Error("仿真协议已更新，请刷新页面");
    const result = await simulateGame(settings);
    reply = { protocol, requestVersion, result };
  } catch (reason) {
    reply = { protocol, requestVersion, error: reason instanceof Error ? reason.message : "仿真失败" };
  }
  // A heavier case can await a code-split engine while a new run completes.
  if (requestVersion === latest) scope.postMessage(reply);
};
