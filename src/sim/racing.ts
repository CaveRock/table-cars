import { CFG } from '../config';
import { liveCars } from './elimination';
import type { SimState } from './state';
import type { Gate, Track } from './track';
import type { CarState, Vec2 } from './types';

/** Signed 2D cross product in the x–z plane. */
function cross(ax: number, az: number, bx: number, bz: number): number {
  return ax * bz - az * bx;
}

/**
 * Does the car's step from → to sweep across the gate line? A position test would miss a car that crosses and
 * comes back inside one step, and it cannot tell direction, so both segments are tested properly (§7.1).
 */
function crossesGate(from: Vec2, to: Vec2, gate: Gate): boolean {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const gx = gate.b.x - gate.a.x;
  const gz = gate.b.z - gate.a.z;

  const d1 = cross(dx, dz, gate.a.x - from.x, gate.a.z - from.z);
  const d2 = cross(dx, dz, gate.b.x - from.x, gate.b.z - from.z);
  if (Math.sign(d1) === Math.sign(d2)) return false; // whole gate line on one side of the car's path

  const d3 = cross(gx, gz, from.x - gate.a.x, from.z - gate.a.z);
  const d4 = cross(gx, gz, to.x - gate.a.x, to.z - gate.a.z);
  return Math.sign(d3) !== Math.sign(d4);
}

/**
 * Gate crossings and lap counting (§7.1). `from` is where the car stood at the start of this sim step.
 *
 * Gates must be crossed in order and in the correct direction. Cutting a corner and missing a gate does not
 * teleport the car or stop it — it makes that lap not count, flashes MISSED GATE, and the gates reset for the
 * next lap attempt. Driving backwards through a gate does nothing except flash WRONG WAY.
 */
export function updateRaceProgress(car: CarState, track: Track, from: Vec2, time: number): void {
  if (car.state !== 'live') return;
  const dx = car.pos.x - from.x;
  const dz = car.pos.z - from.z;
  if (Math.hypot(dx, dz) < 1e-9) return;

  const checkpoints = track.gates.length - 1;

  for (let g = 0; g < checkpoints; g++) {
    const gate = track.gates[g]!;
    if (!crossesGate(from, car.pos, gate)) continue;
    if (dx * gate.forward.x + dz * gate.forward.z <= 0) {
      car.wrongWayUntil = time + CFG.race.flashTime;
      continue;
    }
    if (g !== car.nextGate) car.lapClean = false; // a gate was skipped: this lap will not count
    car.nextGate = g + 1;
  }

  const finish = track.gates[checkpoints]!;
  if (!crossesGate(from, car.pos, finish)) return;
  if (dx * finish.forward.x + dz * finish.forward.z <= 0) {
    car.wrongWayUntil = time + CFG.race.flashTime;
    return;
  }

  if (!car.lapArmed) {
    // the grid sits behind the line, so the first crossing starts lap 1 instead of finishing one
    car.lapArmed = true;
    car.nextGate = 0;
    car.lapClean = true;
    car.lapStartedAt = time;
    return;
  }

  if (car.lapClean && car.nextGate >= checkpoints) {
    car.laps += 1;
    car.lastLap = time - car.lapStartedAt;
    car.bestLap = car.bestLap > 0 ? Math.min(car.bestLap, car.lastLap) : car.lastLap;
  } else {
    car.missedGateUntil = time + CFG.race.flashTime;
  }

  car.nextGate = 0;
  car.lapClean = true;
  car.lapStartedAt = time;
}

/**
 * Finishing, walkover, and the race time cap (§6.2). Runs after each sim step, once positions and out-of-view
 * state are settled.
 */
export function updateRaceState(state: SimState): void {
  if (state.raceOver) return;

  for (const car of liveCars(state.cars)) {
    if (car.laps < state.lapTarget) continue;
    car.state = 'finished';
    car.finishedAt = state.time;
    car.finishPosition = ++state.finishedCount;
    if (state.winnerId < 0) state.winnerId = car.id;
    // the camera pivots to whoever is left; hold the out-of-view timers through it (§5.4)
    state.oovFreezeUntil = state.time + CFG.visibility.pauseOnEvent;
  }

  const stillLive = liveCars(state.cars);
  if (stillLive.length === 0) {
    state.raceOver = true;
    return;
  }

  if (state.time >= CFG.race.timeCap) {
    for (const car of stillLive) {
      car.state = 'out';
      car.outReason = 'dnf';
      car.outAt = state.time;
      car.outProgress = car.progress;
    }
    state.raceOver = true;
    return;
  }

  // everyone else has been eliminated and nobody has finished: the last runner takes it (§6.2)
  const eliminated = state.cars.filter((car) => car.state === 'out').length;
  if (stillLive.length === 1 && eliminated > 0 && state.winnerId < 0) {
    const last = stillLive[0]!;
    last.state = 'finished';
    last.finishedAt = state.time;
    last.finishPosition = ++state.finishedCount;
    last.walkover = true;
    state.winnerId = last.id;
    state.raceOver = true;
  }
}
