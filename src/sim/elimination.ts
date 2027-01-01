import { CFG } from '../config';
import type { SimState } from './state';
import type { CarState } from './types';

export function liveCars(cars: CarState[]): CarState[] {
  return cars.filter((car) => car.state === 'live');
}

function byProgressDesc(a: CarState, b: CarState): number {
  return b.progress - a.progress;
}

/** The live car with the highest track progress. */
export function bestByProgress(cars: CarState[]): CarState | undefined {
  return liveCars(cars).sort(byProgressDesc)[0];
}

/**
 * Leader selection with hysteresis (§5.2). The camera only retargets once a challenger has led by more than
 * `leaderHysteresisGap` for longer than `leaderHysteresisTime`, which stops the camera thrashing when two
 * cars trade the lead through a corner.
 */
export function updateLeadership(state: SimState): void {
  const contenders = liveCars(state.cars).sort(byProgressDesc);
  const best = contenders[0];
  if (!best) {
    state.leaderId = -1;
    state.challengerId = -1;
    return;
  }

  const current = state.cars.find((car) => car.id === state.leaderId && car.state === 'live');

  // no leader yet, or the leader was eliminated: leadership moves instantly (§6.2)
  if (!current) {
    state.leaderId = best.id;
    state.challengerId = -1;
    state.leaderChangedAt = state.time;
    freezeOutOfView(state); // a camera pivot must not out anyone (§5.4)
    return;
  }
  if (best.id === current.id) {
    state.challengerId = -1;
    return;
  }

  const deficit = best.progress - current.progress;
  if (deficit < CFG.camera.leaderHysteresisGap) {
    state.challengerId = -1; // not a clear lead yet
    return;
  }
  if (state.challengerId !== best.id) {
    state.challengerId = best.id;
    state.challengerSince = state.time;
    return;
  }
  if (state.time - state.challengerSince >= CFG.camera.leaderHysteresisTime) {
    state.leaderId = best.id;
    state.challengerId = -1;
    state.leaderChangedAt = state.time;
    state.leaderChanges++;
    freezeOutOfView(state); // the frame is about to pivot: nobody's clock runs during it (§5.4a)
  }
}

/** Pause the whole field's out-of-view clocks for `pauseOnEvent` seconds (§5.4). */
function freezeOutOfView(state: SimState): void {
  state.oovFreezeUntil = Math.max(
    state.oovFreezeUntil,
    state.time + CFG.visibility.pauseOnEvent,
  );
}

export function leaderOf(state: SimState): CarState | undefined {
  return state.cars.find((car) => car.id === state.leaderId && car.state === 'live');
}

/**
 * Standings: finishers in the order they crossed the line, then live cars by progress, then eliminated cars by
 * the progress they had when they went out (§6.2).
 */
export function standingsOf(state: SimState): CarState[] {
  const rank = (car: CarState): number => (car.state === 'finished' ? 0 : car.state === 'live' ? 1 : 2);
  return [...state.cars].sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    if (ra === 0) return (a.finishPosition ?? 99) - (b.finishPosition ?? 99);
    if (ra === 2) {
      const gap = (b.outProgress ?? b.progress) - (a.outProgress ?? a.progress);
      if (gap !== 0) return gap;
      return (a.outAt ?? 0) - (b.outAt ?? 0);
    }
    return byProgressDesc(a, b);
  });
}

/** Metres of track a car is behind the leader (0 for the leader). */
export function gapToLeader(car: CarState, leader: CarState | undefined): number {
  if (!leader || leader.id === car.id) return 0;
  return Math.max(0, leader.progress - car.progress);
}

/**
 * That gap expressed in seconds, at the leader's current pace (§12 standings). A pace floor keeps it finite
 * when the leader is stopped against a wall.
 */
export function timeGapToLeader(car: CarState, leader: CarState | undefined): number {
  if (!leader || leader.id === car.id) return 0;
  const metres = gapToLeader(car, leader);
  if (metres <= 0) return 0;
  return metres / Math.max(0.25, leader.speed);
}
