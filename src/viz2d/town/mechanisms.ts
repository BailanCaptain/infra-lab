import { percentages, temperature } from "../../sim/town/chain";
import {
  blockAt,
  fraction,
  iterationTime,
  addresses as physical,
  type Study,
  turnover,
} from "../../sim/town/demonstration";
import { craneAt, intervalMeter, milestoneMs } from "../../sim/town/equipment";
import { candidates, logits, topP } from "../../sim/town/examples";
import { type Plot, podium } from "../../sim/town/park";
import { islands, lotus, lotusStream, sideSockets, sockets } from "../../sim/town/world";

export function manifestHeight(p: number, s: Study | undefined, i: number) {
  const ratio =
    s?.lesson?.key === "hardware"
      ? (s.lesson.sample.weights + s.lesson.sample.other) / s.lesson.sample.budget
      : 1 / (1 << i);
  return Math.max(0.046, ratio * (0.82 + 0.18 * fraction(3 * p - i)));
}

export function pressStroke(p: number, s?: Study) {
  let strike = 0;
  for (let i = 0; i < 3; i++) strike += Math.sin(craneAt(s, p, 1, i) * Math.PI) ** 4;
  return strike;
}

export const dieHeight = (strike: number) => 1.165 - 0.492 * strike;
export const sheetRatio = (p: number) => 1 / (1 << Math.min(2, Math.floor(p * 3)));

export const benchHeight = (plot: Plot) => podium(plot) + 0.18;
export const roundBench = (n: number) => n === 3 || n === 6 || n === 10 || n === 31 || n === 34;
export const flumePiers = [
  [-0.946, -0.671],
  [0.946, -0.671],
  [0, 0.543],
] as const;
export const rack = { z: 0.642, seat: 0.212, scale: 1.132, channels: 5 } as const;
// The organ has five bores. Normalize over the full vocabulary before
// selecting the visible channels. The sampling wheel still needs all eight.
const mass = candidates.map((c) => c.probability);
const restingLevels = mass.slice(0, rack.channels);
const logitLevels = logits.slice(0, rack.channels).map((value) => value / logits[0]!);
const emptyPipes = logitLevels.map(() => 0);
// The three overlaps in drawAct3Phase0. Recompute from the playhead so
// seeking into the middle of a stroke never depends on the previous frame.
export function pipeStroke(s?: Study) {
  if (s?.act !== 3 || s.phase !== 0 || s.branch) return { select: 1, feed: 0, fill: 1 };
  const u = fraction((s.progress - 0.05) / 0.35);
  return {
    select: u < 0.5 ? 4 * u ** 3 : 1 - 4 * (1 - u) ** 3,
    feed: 1 - (1 - fraction((s.progress - 0.34) / 0.32)) ** 3,
    fill: 1 - (1 - fraction((s.progress - 0.5) / 0.38)) ** 3,
  };
}
export function pipeLevels(s?: Study) {
  if (!s || s.act !== 3) return restingLevels;
  if (s.phase === 0 && !s.branch) {
    const { fill } = pipeStroke(s);
    return fill === 0 ? emptyPipes : fill === 1 ? logitLevels : logitLevels.map((h) => h * fill);
  }
  return s.phase === 1 || s.branch ? percentages(s).slice(0, rack.channels) : restingLevels;
}
export function sliderPosition(p: number, s?: Study) {
  return 2.2 * (topP * (s?.phase === 2 ? fraction(p * 2) : 1) - 0.5);
}
// Unlike the five glass tubes, the sampling rule spans the whole vocabulary.
export function samplingDial(p: number, s?: Study) {
  const drawing = s?.phase === 2 && !s.branch;
  const temp = s ? temperature(s) : 0.2 + 1.1 * (0.5 + 0.5 * Math.sin(2 * Math.PI * p));
  return {
    drawing,
    mass: s ? percentages(s) : mass,
    angle: drawing ? 2 * Math.PI * fraction(p * 1.24) * 2.125 : temp * Math.PI,
  };
}
// Concentric clearances are measured in 3D from the central bearing,
// independent of the clocks' relative angles.
export const orrery = {
  height: 1.2,
  arch: 1.16,
  rim: 0.95,
  tilt: Math.PI / 3,
  tracks: [
    { y: 0.606, r: 0.41, turns: 3 },
    { y: 0.91, r: 0.65, turns: 2 },
  ],
} as const;
// One swing at arrival and first token, the other on admission. Derive
// the damped angle from the shared clock even when scrubbing backwards.
export function bellSwing(side: 0 | 1, p: number, s?: Study) {
  const sample = s?.lesson?.key === "request" ? s.lesson.sample : undefined;
  const duration = sample?.baseline ?? milestoneMs[3];
  function impulse(ms: number) {
    const age = p - ms / duration;
    return age > 0 ? 0.123 * Math.sin(16 * Math.PI * age) * Math.exp(-12 * age) : 0;
  }
  return side === 1
    ? impulse(sample?.wait ?? milestoneMs[1])
    : -impulse(0) - impulse(sample?.ttft ?? milestoneMs[2]);
}
export const raisedPort = 0.762;
export const portCentre = 0.512;
export const splitterPorts = Array.from({ length: 8 }, (_, i) => {
  const angle = ((i + 1) * Math.PI) / 4;
  return { x: 1.169 * Math.sin(angle), z: -1.109 * Math.cos(angle) };
});
// Return around opposite rims of the manifold to the residual port.
// Going straight across would hide the light stream inside the hub.
function returnPath(index: number) {
  const turns = index === 1 ? -3 : 2;
  const steps = Math.abs(turns) * 5;
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps,
      a = ((index + 1 + turns * t) * Math.PI) / 4;
    const bow = 4 * t * (1 - t);
    return {
      x: (1.169 + 0.258 * bow) * Math.sin(a),
      y: raisedPort + (0.459 - raisedPort) * t + 0.21 * bow,
      z: -(1.109 + 0.249 * bow) * Math.cos(a),
    };
  });
}
export const returns = { 1: returnPath(1), 4: returnPath(4) };
export const millRows = [-0.49, 0.49] as const;
export const mill = { x: 1.037, y: 1.432, z: 0.051 } as const;
export const rampHeight = (x: number) => Math.min(1.068, 0.696 + (x + 0.487) * Math.tan(0.49));
export const loadX = (transfer: number) => -1.181 + 1.728 * transfer;
// The signal light on a request float measures time to first token.
// Its centre is the attachment point for both renderers and the probe.
export const hatchTilt = (t: number, blocked: boolean) => 1.408 * Math.min(t * 1.681, blocked ? 0.453 : 1);
export const hatchLoad = (t: number, blocked: boolean) => (blocked ? 0 : fraction((t - 0.451) * 2.45));

export const buoy = { zero: 0.235, z: 0.021, step: 0.00148, cap: 0.223, lamp: 0.057 };
export const buoyRise = (ms: number) => buoy.step * Math.min(1010, ms);
export const buoyLight = (ms: number) => buoy.zero + buoy.cap + buoyRise(ms) + buoy.lamp;

// One independent queue per lane. On every tick one boat clears the
// downstream sill and its successor enters without waiting for the other lane.
export const lanes = [-18.59, -17.01] as const;
const arrival = (lane: number, t: number) => (lane ? 0.49 : 0.17) + t / (lane ? 3.23 : 2.36);
export const outlet = -0.68;
export const inlet = -4.98;
const mooring = 0.19;
const upstream = -5.91;
// Count input and fed-back tokens. Both vessels pause at their moorings
// once done, so the end of the clip is inspectable after either completes.
function release(p: number) {
  return upstream + (mooring - upstream) * p;
}
export function boat(lane: number, slot: number, t: number, s?: Study) {
  const cargo = 1 + ((slot + lane * 2) % 3);
  const berth = (z: number, id: string) => ({ z, cargo, phase: 1, id, present: true });
  const empty = { z: upstream, cargo, phase: 0, id: "", present: false };
  const game = s?.game;
  const step = game?.tick.iteration;
  if (game && step) {
    if (slot !== 0) return empty;
    const job = step.jobs[lane]!;
    if (job.phase === "pending") return empty;
    const p = fraction((game.now - step.start) / (game.tick.end - step.start));
    const z = release((job.computed + p * job.rows) / job.work);
    return berth(z, lane ? "B" : "A");
  }
  if (s?.act === 5 && s.phase === 2 && !game) {
    const p = s.progress;
    if (lane === 0) {
      if (slot === 0) {
        const z =
          p < turnover.admit
            ? upstream + (inlet - upstream) * fraction((p - turnover.exit) / (turnover.admit - turnover.exit))
            : inlet + (2.422 * (p - turnover.admit)) / (1 - turnover.admit);
        return berth(z, "D");
      }
      if (slot === 1) return berth(Math.min(mooring, outlet + 4.862 * (p - turnover.exit)), "B");
    } else {
      if (slot === 0) return berth(-4.8 + 1.634 * p, "A");
      if (slot === 1) return berth(-2.642 + 1.527 * p, "C");
    }
    return empty;
  }
  const phase = (slot + arrival(lane, t)) % 3;
  return { z: -6.46 + phase * 2.62, cargo, phase, id: "", present: true };
}
export function lockClock(t: number, s?: Study) {
  const step = s && iterationTime(s);
  if (step !== undefined) return { tick: Math.floor(step), swing: 0.34 * Math.cos(Math.PI * step) };
  if (s?.act === 5 && s.phase === 2 && !s.game)
    return {
      tick: 2 + Number(s.progress >= turnover.exit) + Number(s.progress >= turnover.admit),
      swing: 0.34 * Math.cos((Math.PI * (s.progress - turnover.exit)) / (turnover.admit - turnover.exit)),
    };
  const sill = (outlet + 6.46) / 2.62;
  const a = arrival(0, t) - sill,
    b = arrival(1, t) - sill;
  return {
    tick: Math.floor(a) + Math.floor(b) + 7,
    swing: 0.33 * Math.cos(2 * Math.PI * a) + 0.14 * Math.cos(2 * Math.PI * b),
  };
}

// A removable set of brass interval pins seats in the mill race, clear
// of the bridge abutment. The map and the model use the same graduations.
export const comb = { x: -5.657, z: -0.119, y: 0.217, width: 1.437, count: 15 };
export function pins(study?: Study) {
  const m = intervalMeter(study);
  if (!m) return;
  const pitch = comb.width / m.levels.length;
  const perMs = study?.game ? 0.0148 : 0.0103;
  return m.levels.map(
    (ms, i) =>
      ({
        x: (i + 0.5) * pitch - comb.width * 0.5,
        width: pitch * 0.69,
        height: ms * perMs,
        status: ms > m.limit ? "late" : i < m.done ? "sent" : "open",
      }) as const,
  );
}

// Phase zero is the single shared hit. At half a cycle the outgoing pair
// submerges downstream and the next pair enters at the upstream sill.
export const stampCycle = { period: 4, offset: 0.19 };
export function stampPhase(time: number) {
  return (time / stampCycle.period + stampCycle.offset) % 1;
}
export function prefixPath(side: number, phase: number) {
  const outgoing = phase < 0.5;
  const island = islands[outgoing ? 1 : 0]!;
  const tip = outgoing ? island.north : island.south;
  const end = outgoing ? 12.63 : island.north + 0.2;
  const travel = 2 * (outgoing ? phase : 1 - phase);
  const z = lotus.z + (end - lotus.z) * travel;
  const bank = lotusStream.section(z),
    spit = island.section(z);
  const mid = (bank.x + spit.x + side * (bank.r + spit.r)) / 2;
  // In open water ease the two centre lines together at the seal.
  const f = Math.min(1, (z - lotus.z) / (tip - lotus.z));
  const x = lotus.x + (mid - lotus.x) * f * f * (3 - 2 * f);
  return { x, z, travel };
}
// Physical addresses of the four selected output jacks, in logical row order.
export const addresses = physical.map((id) => blockAt.indexOf(id));
// Two leads per owner on the capacity challenge: the new decode
// page, then its preceding full page. The two outlets past the pool
// are real addresses 16 and 17, never folded into a vacant lower slot.
export const outlets = [
  ...sockets.map((v, i) => ({ ...v, id: blockAt[i]!, tip: v.y + 0.215 })),
  ...sideSockets.map((v, i) => ({ ...v, id: 16 + i, gold: i === 1, tip: 0.687 + 0.1535 })),
];
const outletIndex = outlets.map((_, id) => outlets.findIndex((p) => p.id === id));
export function connectedSocket(row: number, live: Uint8Array, study?: Study) {
  const tick = study?.game?.tick;
  let slot = addresses[row]!;
  if (study?.game?.id === 2) {
    const id = tick?.tables?.find((t) => t.owner === (row < 2 ? "A" : "B"))?.pages[8 - (row % 2)];
    if (id === undefined) return;
    slot = outletIndex[id]!;
  }
  if (slot < sockets.length && !live[slot]) return;
  return outlets[slot];
}
export const gateX = [15.37, 16.86, 18.35] as const;
export const signals = [0x68ffed, 0xffcc69, 0xff9469] as const;
export const gateZ = 12.54;
export function gateLift(i: number, t: number, study?: Study) {
  if (study?.game) {
    const { running, waiting, evicted, rows } = study.game.tick;
    return i === 0
      ? Math.min(0.96, 0.11 + 0.31 * (running ?? 0) + 0.25 * ((rows ?? 0) / 512))
      : i === 1
        ? waiting
          ? 0.87
          : 0.06
        : evicted
          ? 0.93
          : 0.05;
  }
  if (study?.act === 5 && study.phase === 2) {
    const u = Math.max(0, Math.min(1, (study.progress - turnover.exit) / (turnover.admit - turnover.exit)));
    // B's release frees the berth. Admit D only when all budgets permit it.
    return i === 0 ? 0.86 : i === 1 ? 0.1 + 0.76 * Math.sin(Math.PI * u) : 0.06;
  }
  const step = Math.floor(t / 0.78) % 8;
  const opening = (beat: number) =>
    i === 0
      ? beat < 5
        ? 0.89
        : 0.5
      : i === 1
        ? beat === 5 || beat === 6
          ? 0.72
          : 0.09
        : beat === 7
          ? 0.8
          : 0.19;
  const f = Math.min(1, (t % 0.78) / 0.31);
  return opening(step) + (opening((step + 1) % 8) - opening(step)) * f * f * (3 - 2 * f);
}
