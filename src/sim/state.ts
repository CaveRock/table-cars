import { CFG } from '../config';
import { createCar, stepCar } from './car';
import { updateLeadership } from './elimination';
import { resolveDeskEdges } from './desk';
import { updateRaceProgress, updateRaceState } from './racing';
import { createTrack, gridSpots, type DeskBounds, type Track, type TrackOptions } from './track';
import { updateOutOfView, type CameraFrame } from './visibility';
import type { CarState, Intent } from './types';

/** Samples searched around a car's last known sample (~1.5 m). Keeps progress from snapping across the loop. */
const PROGRESS_WINDOW = 30;

/** Circuit shape, straight from the tunables (§14). */
const TRACK_OPTIONS: TrackOptions = {
  checkpoints: CFG.race.checkpoints,
  gateHalfSpan: CFG.race.gateHalfSpan,
};

export interface SimState {
  seed: number;
  time: number;
  track: Track;
  cars: CarState[];
  leaderId: number;
  challengerId: number;
  challengerSince: number;
  leaderChangedAt: number;
  leaderChanges: number;
  /** out-of-view timers are frozen for every live car until this sim time (§5.4) */
  oovFreezeUntil: number;
  contacts: number;
  fellOff: number;
  /** laps a car must complete to finish the heat (§14) */
  lapTarget: number;
  /** cars that have finished so far, which is also their position order (§6.2) */
  finishedCount: number;
  /** id of the first car over the line, -1 while nobody has finished */
  winnerId: number;
  /** true once the heat is decided: everyone finished/out, or the time cap was reached (§6.2) */
  raceOver: boolean;
}

/** Where the grid may park cars: the desk, less enough clearance that a whole car fits (§7.3). */
const GRID_BOUNDS: DeskBounds = {
  halfX: CFG.desk.halfX,
  halfZ: CFG.desk.halfZ,
  clearance: CFG.desk.carHalfLength + CFG.desk.gridClearance,
};

export function createSim(carCount = 2, seed = 1): SimState {
  const track = createTrack(TRACK_OPTIONS);
  const cars: CarState[] = gridSpots(track, carCount, GRID_BOUNDS).map((spot, i) =>
    createCar(i, spot, spot.heading, { index: track.indexAtS(spot.s), s: spot.s }),
  );
  return {
    seed,
    time: 0,
    track,
    cars,
    leaderId: cars[0]?.id ?? -1,
    challengerId: -1,
    challengerSince: 0,
    leaderChangedAt: 0,
    leaderChanges: 0,
    oovFreezeUntil: CFG.visibility.pauseOnEvent,
    contacts: 0,
    fellOff: 0,
    lapTarget: CFG.race.laps,
    finishedCount: 0,
    winnerId: -1,
    raceOver: false,
  };
}

/**
 * One fixed sim step (§8.1). `cameraFrame` is the current camera contract, because the out-of-view rule is
 * defined in camera space (§5.3); rendering reads sim state and never writes it.
 */
export function stepSim(state: SimState, intents: Map<number, Intent>, dt: number, cameraFrame: CameraFrame): void {
  if (state.raceOver) return;
  state.time += dt;

  for (const car of state.cars) {
    if (car.state !== 'live') continue;
    const intent = intents.get(car.id);
    const before = { x: car.pos.x, z: car.pos.z };
    stepCar(car, intent ?? { throttle: 0, brake: 0, steer: 0 }, dt, state.time);

    const contact = resolveDeskEdges(car, state.time);
    if (contact.hit) state.contacts++;
    if (contact.fell) {
      car.state = 'out';
      car.outReason = 'fell';
      car.outAt = state.time;
      car.outProgress = car.progress;
      state.fellOff++;
      state.oovFreezeUntil = state.time + CFG.visibility.pauseOnEvent;
      continue;
    }

    updateTrackProgress(car, state.track);
    updateRaceProgress(car, state.track, before, state.time);
  }

  updateLeadership(state);
  updateOutOfView(state.cars, cameraFrame, dt, state.time, state.oovFreezeUntil);
  updateRaceState(state);
}

/** Monotonic arc-length progress: lap wraps and reversing are handled by wrapping the delta (§7.1). */
export function updateTrackProgress(car: CarState, track: Track): void {
  const index = track.nearestIndex(car.pos.x, car.pos.z, car.trackIndex, PROGRESS_WINDOW);
  const s = track.samples[index]!.s;
  car.progress += track.wrapDelta(s - car.trackS);
  car.trackIndex = index;
  car.trackS = s;
}

/**
 * The lap a car is on, 1-based, counting only laps that cleared every gate (§7.1). Capped at the heat length so
 * the HUD never reads "lap 6/4" while a finished car keeps rolling.
 */
export function lapOf(car: CarState, lapTarget: number): number {
  return Math.min(lapTarget, car.laps + 1);
}

/**
 * Fraction of the current lap completed, 0..1, measured from the start/finish line. 0 until the car has crossed
 * the line once, because the grid sits behind it (§7.3).
 */
export function lapFraction(car: CarState, track: Track): number {
  if (!car.lapArmed) return 0;
  const wrapped = ((car.progress % track.length) + track.length) % track.length;
  return wrapped / track.length;
}
