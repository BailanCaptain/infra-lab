import type { WorkbenchSfxKind } from "../../sim/town/arcade";

const MUTE_STORAGE_KEY = "infra-lab:town-arcade-muted:v1";

type ToneNote = {
  freq: number;
  endFreq?: number;
  dur: number;
  delay?: number;
  type?: OscillatorType;
  gain?: number;
};

export class ArcadeSynthesizer {
  private ctx: AudioContext | null = null;
  private muted: boolean;

  constructor() {
    let saved = false;
    try {
      saved = localStorage.getItem(MUTE_STORAGE_KEY) === "1";
    } catch {
      // Ignore restricted storage environments
    }
    this.muted = saved;
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(next: boolean): boolean {
    this.muted = next;
    try {
      localStorage.setItem(MUTE_STORAGE_KEY, next ? "1" : "0");
    } catch {
      // Ignore storage errors
    }
    return this.muted;
  }

  toggleMute(): boolean {
    return this.setMuted(!this.muted);
  }

  private ensureContext(): AudioContext | null {
    if (this.muted || typeof window === "undefined") return null;
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    if (!this.ctx) {
      try {
        this.ctx = new Ctor();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private schedule(notes: readonly ToneNote[]) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const base = ctx.currentTime;
    for (const n of notes) {
      const osc = ctx.createOscillator();
      const amp = ctx.createGain();
      const start = base + (n.delay ?? 0);
      const stop = start + n.dur;
      osc.type = n.type ?? "square";
      osc.frequency.setValueAtTime(n.freq, start);
      if (n.endFreq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, n.endFreq), stop);
      const peak = n.gain ?? 0.055;
      amp.gain.setValueAtTime(0.0001, start);
      amp.gain.linearRampToValueAtTime(peak, start + 0.008);
      amp.gain.exponentialRampToValueAtTime(0.0001, stop);
      osc.connect(amp);
      amp.connect(ctx.destination);
      osc.start(start);
      osc.stop(stop + 0.01);
    }
  }

  play(kind: WorkbenchSfxKind) {
    if (this.muted) return;
    switch (kind) {
      case "click":
        this.schedule([{ freq: 540, endFreq: 720, dur: 0.045, type: "triangle", gain: 0.045 }]);
        break;
      case "switch":
        this.schedule([
          { freq: 330, endFreq: 490, dur: 0.05, type: "triangle", gain: 0.06 },
          { freq: 620, dur: 0.045, delay: 0.04, type: "square", gain: 0.035 },
        ]);
        break;
      case "slice":
        this.schedule([
          { freq: 880, endFreq: 310, dur: 0.07, type: "sawtooth", gain: 0.06 },
          { freq: 660, endFreq: 990, dur: 0.06, delay: 0.05, type: "square", gain: 0.045 },
        ]);
        break;
      case "perfect":
        this.schedule([
          { freq: 783.99, dur: 0.055, type: "triangle", gain: 0.065 },
          { freq: 1046.5, dur: 0.06, delay: 0.045, type: "square", gain: 0.055 },
          { freq: 1318.5, dur: 0.12, delay: 0.095, type: "triangle", gain: 0.065 },
        ]);
        break;
      case "slot":
        this.schedule([
          { freq: 523.25, dur: 0.055, type: "triangle", gain: 0.055 },
          { freq: 783.99, dur: 0.08, delay: 0.045, type: "triangle", gain: 0.055 },
        ]);
        break;
      case "stamp":
        this.schedule([
          { freq: 587.33, dur: 0.06, type: "triangle", gain: 0.06 },
          { freq: 880, dur: 0.09, delay: 0.05, type: "sine", gain: 0.065 },
        ]);
        break;
      case "dispatch":
        this.schedule([
          { freq: 392, endFreq: 587.33, dur: 0.09, type: "triangle", gain: 0.055 },
          { freq: 783.99, dur: 0.07, delay: 0.08, type: "square", gain: 0.04 },
        ]);
        break;
      case "combo":
        this.schedule([
          { freq: 523.25, dur: 0.05, type: "square", gain: 0.045 },
          { freq: 659.25, dur: 0.05, delay: 0.045, type: "square", gain: 0.045 },
          { freq: 783.99, dur: 0.05, delay: 0.09, type: "square", gain: 0.05 },
          { freq: 1046.5, dur: 0.11, delay: 0.135, type: "square", gain: 0.055 },
        ]);
        break;
      case "jam":
        this.schedule([
          { freq: 175, endFreq: 92, dur: 0.16, type: "sawtooth", gain: 0.075 },
          { freq: 140, endFreq: 80, dur: 0.18, delay: 0.1, type: "square", gain: 0.055 },
        ]);
        break;
      case "warn":
        this.schedule([
          { freq: 310, dur: 0.07, type: "sawtooth", gain: 0.05 },
          { freq: 260, dur: 0.09, delay: 0.08, type: "sawtooth", gain: 0.05 },
        ]);
        break;
      case "hurt":
        this.schedule([{ freq: 240, endFreq: 95, dur: 0.18, type: "sawtooth", gain: 0.07 }]);
        break;
      case "gameover":
        this.schedule([
          { freq: 392, dur: 0.12, type: "sawtooth", gain: 0.06 },
          { freq: 349.23, dur: 0.12, delay: 0.12, type: "sawtooth", gain: 0.06 },
          { freq: 293.66, dur: 0.14, delay: 0.24, type: "sawtooth", gain: 0.06 },
          { freq: 196, endFreq: 110, dur: 0.32, delay: 0.38, type: "sawtooth", gain: 0.07 },
        ]);
        break;
      case "victory":
        this.schedule([
          { freq: 523.25, dur: 0.08, type: "square", gain: 0.05 },
          { freq: 659.25, dur: 0.08, delay: 0.08, type: "square", gain: 0.05 },
          { freq: 783.99, dur: 0.08, delay: 0.16, type: "square", gain: 0.055 },
          { freq: 1046.5, dur: 0.26, delay: 0.24, type: "triangle", gain: 0.07 },
        ]);
        break;
    }
  }

  dispose() {
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}

export const arcadeSfx = new ArcadeSynthesizer();
