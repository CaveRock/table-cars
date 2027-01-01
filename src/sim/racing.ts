import { CFG } from '../config';
import { liveCars } from './elimination';
import type { SimState } from './state';
import type { Gate, Track } from './track';
import type { CarState, Vec2 } from './types';

/** -1 before the gate line, +1 past it, 0 standing on it. Signed distance along the racing direction. */
function sideOfGate(at: Vec2, gate: Gate): number {
  const value =
    (at.x - gate.a.x) * gate.forward.x +
    (at.z - gate.a.z) * gate.forward.z;
  if (value > 1e-9) return 1;
  if (value < -1e-9) return -1;
  return 0;
}

/**
 * Did the car's step pass *between the ends* of the gate line, rather than around one of them? Both segments have to
 * straddle each other, which is what makes running wide around a checkpoint cost the lap instead of being free (§7.1).
 */
function passesBetweenEnds(from: Vec2, to: Vec2, gate: Gate): boolean {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const gx = gate.b.x - gate.a.x;
  const gz = gate.b.z - gate.a.z;
  if (Math.hypot(gx, gz) < 1e-9) return false;

  const side = (value: number): number => (value > 1e-9 ? 1 : value < -1e-9 ? -1 : 0);
  const ends = [
    side(dx * (gate.a.z - from.z) - dz * (gate.a.x - from.x)),
    side(dx * (gate.b.z - from.z) - dz * (gate.b.x - from.x)),
  ];
  const path = [
    side(gx * (from.z - gate.a.z) - gz * (from.x - gate.a.x)),
    side(gx * (to.z - gate.a.z) - gz * (to.x - gate.a.x)),
  ];
  return ends[0] !== 0 && ends[1] !== 0 && ends[0] !== ends[1] && path[0] !== path[1];
}

/**
 * Remembers which side of every gate line a car starts on, so the first crossing it makes is a real crossing and
 * not a side guessed from a standing start (§7.1).
 */
export function seedGateSides(car: CarState, track: Track): void {
  car.gateSides = track.gates.map((gate) => sideOfGate(car.pos, gate));
}

/** One flag per checkpoint gate: true when this lap attempt skipped it. HUD-only read-out (§12). */
function ensureMissedGates(car: CarState, total: number): void {
  if (car.missedGates.length !== total) car.missedGates = new Array(total).fill(false);
}

function resetMissedGates(car: CarState, total: number): void {
  ensureMissedGates(car, total);
  car.missedGates.fill(false);
}

/** The gates between what the car owed and what it actually crossed are the ones it missed. */
function flagMissedGates(car: CarState, total: number, owed: number, crossed: number): void {
  ensureMissedGates(car, total);
  for (let k = Math.max(0, owed); k < Math.min(total, crossed); k++) car.missedGates[k] = true;
}

/**
 * Gate crossings and lap counting (§7.1). `from` is where the car stood at the start of this sim step.
 *
 * A crossing is the car's step *segment* meeting the gate line between its ends, which is what makes running wide
 * around a checkpoint cost the lap instead of being free. Sides are remembered per gate so that a car landing
 * exactly on a line, stopping on it, or edging back and forth over it can never count the same crossing twice —
 * and so that crossing a gate line's infinite extension on the far side of the desk, which happens constantly on a
 * closed loop, is not mistaken for a checkpoint.
 *
 * Gates must be crossed in order and in the correct direction: missing one does not teleport or stop the car, it voids
 * that lap and flashes MISSED GATE; driving backwards through one does nothing except flash WRONG WAY.
 */
export function updateRaceProgress(car: CarState, track: Track, from: Vec2, time: number): void {
  if (car.state !== 'live') return;
  const dx = car.pos.x - from.x;
  const dz = car.pos.z - from.z;
  if (Math.hypot(dx, dz) < 1e-9) return;

  const checkpoints = track.gates.length - 1;

  for (let g = 0; g < track.gates.length; g++) {
    const gate = track.gates[g]!;
    const before = car.gateSides[g] ?? 0;
    const now = sideOfGate(car.pos, gate);
    car.gateSides[g] = now;

    // standing on the line (now === 0) counts as a crossing only if the car arrived from a definite side, because
    // that arrival is the crossing; leaving a line it was already standing on is not a new one
    const arrivedOnLine = now === 0 && before !== 0;
    const flipped = now !== 0 && before !== 0 && before !== now;
    if (!arrivedOnLine && !flipped) continue;
    if (!passesBetweenEnds(from, car.pos, gate)) continue; // it went around an end: no crossing here

    const forwards = dx * gate.forward.x + dz * gate.forward.z > 0;
    if (!forwards) {
      car.wrongWayUntil = time + CFG.race.flashTime;
      continue;
    }

    if (gate.kind === 'checkpoint') {
      if (g !== car.nextGate) {
        car.lapClean = false; // a gate before this one was never crossed: this lap will not count
        car.missedGateUntil = time + CFG.race.flashTime;
        flagMissedGates(car, checkpoints, car.nextGate, g);
      }
      car.nextGate = g + 1;
      continue;
    }

    // the finish line
    if (!car.lapArmed) {
      // the grid sits behind the line, so the first crossing starts lap 1 instead of finishing one
      car.lapArmed = true;
      car.nextGate = 0;
      car.lapClean = true;
      resetMissedGates(car, checkpoints);
      car.lapStartedAt = time;
      continue;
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
    resetMissedGates(car, checkpoints);
    car.lapStartedAt = time;
  }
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
    // the camera pivots to whoever is left; hold the out-of-view timers through it (§5.4).
    // The freeze is the §5.4 pause expressed in wall seconds at the heat's pace dial (§12): the out-of-view
    // clock itself ticks at `speedScale` × its rates, so the same relative pause at every dial.
    state.oovFreezeUntil = state.time + CFG.visibility.pauseOnEvent / state.speedScale;
  }

  const stillLive = liveCars(state.cars);
  if (stillLive.length === 0) {
    state.raceOver = true;
    return;
  }

  // The cap is a *race structure*, not a stopwatch (§6.2): it bounds the heat the §14 car would run, so the
  // lap goal stays reachable at every pace the dial offers. At 50 % the field gets twice the wall-clock;
  // at 100 % this is exactly `race.timeCap` again, unchanged from M6.
  if (state.time >= CFG.race.timeCap / state.speedScale) {
    for (const car of stillLive) {
      car.state = 'out';
      car.outReason = 'dnf';
      car.outAt = state.time;
      car.outProgress = car.progress;
    }
    state.raceOver = true;
    return;
  }

  // everyone else has been eliminated and nobody has finished: the last runner is declared the winner (§6.2).
  // If the winner is already over the line, the remaining runners *keep racing* until they finish, are out,
  // or the time cap scores them (§2.5, §6.2) — the heat is decided, but their positions are still earned.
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
