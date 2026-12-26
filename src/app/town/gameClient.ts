import { type GameReply, type GameRequest, protocol, type Settings, validReply } from "../../sim/town/replay";

export class GameClient {
  private worker: Worker | null = null;
  private latest = 0;
  constructor(private accept: (reply: GameReply) => void) {}
  private open() {
    const w = new Worker(new URL("./simulation.worker.ts", import.meta.url), {
      type: "module",
      name: "town-simulation",
    });
    w.onmessage = ({ data }: MessageEvent<GameReply>) => {
      if (this.worker === w && validReply(data, this.latest)) this.accept(data);
    };
    w.onerror = (event) => {
      if (this.worker === w) {
        this.accept({
          protocol,
          requestVersion: this.latest,
          error: event.message || "推演引擎载入失败，请重试",
        });
        this.dispose();
      }
    };
    return w;
  }
  run(settings: Settings) {
    const request: GameRequest = { settings, requestVersion: ++this.latest, protocol };
    try {
      this.worker ??= this.open();
      this.worker.postMessage(request);
    } catch (e) {
      this.accept({
        protocol,
        requestVersion: this.latest,
        error: e instanceof Error ? e.message : "工作线程不可用",
      });
      this.dispose();
    }
  }
  dispose() {
    this.latest++;
    this.worker?.terminate();
    this.worker = null;
  }
}
