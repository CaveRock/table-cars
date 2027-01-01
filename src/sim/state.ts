import { CFG } from '../config';
import { updateAssist } from './assist';
import { createCar, stepCar } from './car';
import { resolveCarContacts } from './collision';
import { resolveDeskEdges } from './desk';
import { updateLeadership, leaderOf } from './elimination';
import { integrateFall, resolveFalling } from './fall';
import {
  DESK_PROPS,
  gripMultiplierAt,
  rampLaunch,
  resolvePropContacts,
  resolveVertical,
  type PropDef,
} from './props';
import { seedGateSides, updateRaceProgress, updateRaceState } from './racing';
import { createTrack, gridSpots, type DeskBounds, type Track, type TrackOptions } from './track';
import { updateOutOfView, type CameraFrame } from './visibility';
import { idleIntent, type CarState, type Intent } from './types';

/** Samples searched around a car's last known sample (~1.5 m). Keeps progress from snapping across the loop. */
const PROGRESS_WINDOW = 30;

/** The desk itself, with no clearance: gate lines are allowed to run right up to an edge (§7.1). */
const DESK_RECT: DeskBounds = { halfX: CFG.desk.halfX, halfZ: CFG.desk.halfZ, clearance: 0 };

/** Circuit shape, straight from the tunables (§14). */
export const TRACK_OPTIONS: TrackOptions = {
  checkpoints: CFG.race.checkpoints,
  gateHalfSpan: CFG.race.gateHalfSpan,
  bounds: DESK_RECT,
};

export interface SimState {
  seed: number;
  time: number;
  track: Track;
  /** the stationery on the desk (§7.3–§7.5). Static in M4. */
  props: PropDef[];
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
  /** car↔stationery impacts this heat, for the telemetry read-out and the M4 tests (§8.5) */
  propHits: number;
  /** car↔car impacts this heat, including shoved ones (§8.5) */
  carHits: number;
  /** jumps launched off ramps this heat (§8.4) */
  airJumps: number;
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

export function createSim(carCount = 2, seed = 1, props: PropDef[] = DESK_PROPS): SimState {
  const track = createTrack(TRACK_OPTIONS);
  const cars: CarState[] = gridSpots(track, carCount, GRID_BOUNDS).map((spot, i) =>
    createCar(i, spot, spot.heading, { index: track.indexAtS(spot.s), s: spot.s }),
  );
  // every car starts on a known side of every gate line, so the first crossing is a real crossing (§7.1)
  for (const car of cars) seedGateSides(car, track);
  return {
    seed,
    time: 0,
    track,
    props,
    cars,
    leaderId: cars[0]?.id ?? -1,
    challengerId: -1,
    challengerSince: 0,
    leaderChangedAt: 0,
    leaderChanges: 0,
    oovFreezeUntil: CFG.visibility.pauseOnEvent,
    contacts: 0,
    fellOff: 0,
    propHits: 0,
    carHits: 0,
    airJumps: 0,
    lapTarget: CFG.race.laps,
    finishedCount: 0,
    winnerId: -1,
    raceOver: false,
  };
}

/**
 * Eliminate a car, permanently for the race (§6.1). `fell` snaps the wreck onto the floor so it stays visible
 * below the desk as a legible reason; every elimination freezes the whole field's out-of-view clocks briefly,
 * so the field settles before anyone else's clock runs (§5.4).
 */
function eliminateCar(state: SimState, car: CarState, reason: 'fell' | 'offscreen'): void {
  if (car.state !== 'live') return;
  car.state = 'out';
  car.outReason = reason;
  car.outAt = state.time;
  car.outProgress = car.progress;
  if (reason === 'fell') {
    car.y = CFG.desk.floorY; // parked on the floor as a faded wreck, frozen where the sim stopped it
    car.vy = 0;
    state.fellOff++;
  }
  state.oovFreezeUntil = state.time + CFG.visibility.pauseOnEvent;
}

/**
 * One fixed sim step (§8.1). `cameraFrame` is the current camera contract, because the out-of-view rule is
 * defined in camera space (§5.3); rendering reads sim state and never writes it.
 *
 * M5 phase order: assist → drive/jump/land → stationery contacts → car↔car shoving → desk edges → progress.
 * Combat resolves before the desk so a car shoved *toward* an edge meets the lethal edge with the shove on it
 * (§8.5 × §8.6 — pushing a rival off the table is a legitimate tactic), and the support test gets the last word.
 */
export function stepSim(state: SimState, intents: Map<number, Intent>, dt: number, cameraFrame: CameraFrame): void {
  if (state.raceOver) return;
  state.time += dt;

  // 0. assist strengths for this step (§5.5), from last step's gaps and out-of-view clocks
  updateAssist(state, dt);

  // 1. cars already off the desk fall under gravity alone: no grip, no steering, a tumble (§8.6)
  for (const car of state.cars) {
    if (car.state !== 'live' || !car.falling) continue;
    if (integrateFall(car, dt)) eliminateCar(state, car, 'fell');
  }

  // where each car stood before driving, for the gate-crossing segment (§7.1)
  const before = new Map<number, { x: number; z: number }>();
  // cars that took a real impact this step — a teetering car's "one more contact" (§8.6)
  const hardContact = new Map<number, boolean>();

  // 2. drive on whatever the car is standing on (§8.3): paper and ruler grip more, ink grips far less,
  //    teetering halves grip (§8.6), and a trailing human's assist lifts speed, throttle and grip (§5.5)
  for (const car of state.cars) {
    if (car.state !== 'live' || car.falling) continue;
    before.set(car.id, { x: car.pos.x, z: car.pos.z });
    const intent = intents.get(car.id);
    const gripMul =
      gripMultiplierAt(car, state.props, state.time) * (car.teetering ? CFG.fall.teeterGripMul : 1);
    stepCar(car, intent ?? idleIntent(), dt, state.time, { gripMul, airborne: !car.grounded }, car.assist);

    // ramps: leaving a lip fast enough turns the drive into a jump (§8.4)
    const at = before.get(car.id)!;
    const launch = rampLaunch(state.props, at, car.pos, car.speed, car.heading);
    if (launch) {
      car.vy = launch.vy;
      car.grounded = false;
      state.airJumps++;
    }
    resolveVertical(car, state.props, dt, state.time);
  }

  // 3. stationery contacts, resolved before car↔car so a bounce off a book stack can start a shove
  for (const car of state.cars) {
    if (car.state !== 'live' || car.falling) continue;
    const propContact = resolvePropContacts(car, state.props, state.time);
    if (propContact.hit) {
      state.propHits++;
      hardContact.set(car.id, true);
    }
  }

  // 4. car↔car shoving with the shove bonus (§8.5)
  for (const contact of resolveCarContacts(state.cars, state.time)) {
    if (!contact.hit) continue;
    state.carHits++;
    hardContact.set(contact.a, true);
    hardContact.set(contact.b, true);
  }

  // 5. desk edges: lethal mode runs the support test (§8.6); walls/safe containment is the test harness
  //    and (for 'safe') the M6 rescue placeholder
  for (const car of state.cars) {
    if (car.state !== 'live' || car.falling) continue;

    if (CFG.desk.edgeMode === 'lethal') {
      resolveFalling(car, hardContact.get(car.id) ?? false);
      // a jump that flew past the edge lands on nothing: gone when it drops past the elimination height (§8.6)
      if (!car.grounded && car.y < CFG.fall.eliminateY) {
        eliminateCar(state, car, 'fell');
        continue;
      }
    } else {
      const contact = resolveDeskEdges(car, state.time);
      if (contact.hit) state.contacts++;
    }

    const at = before.get(car.id);
    if (!at) continue;
    updateTrackProgress(car, state.track);
    updateRaceProgress(car, state.track, at, state.time);
  }

  updateLeadership(state);

  // the leader becoming airborne freezes every clock: the camera target is about to wobble (§5.4b)
  const leader = leaderOf(state);
  if (leader && !leader.grounded) {
    state.oovFreezeUntil = Math.max(state.oovFreezeUntil, state.time + CFG.visibility.pauseOnEvent);
  }

  // out-of-view clocks, and elimination the moment one runs out (§5.4)
  if (updateOutOfView(state.cars, cameraFrame, dt, state.time, state.oovFreezeUntil) > 0) {
    state.oovFreezeUntil = state.time + CFG.visibility.pauseOnEvent; // the field got a car shorter: freeze the rest (§5.4c)
  }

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
export function lapOf(car: CarState | undefined, lapTarget: number): number {
  return Math.min(lapTarget, (car?.laps ?? 0) + 1);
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
