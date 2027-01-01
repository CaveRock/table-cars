import { CFG } from '../config';
import { updateAssist } from './assist';
import { createCar, stepCar } from './car';
import { resolveCarContacts } from './collision';
import { resolveDeskEdges, rescueOffDeskAirborne, type DeskEdgeMode } from './desk';
import { updateLeadership, leaderOf } from './elimination';
import type { SimEvent } from './events';
import { integrateFall, resolveFalling } from './fall';
import {
  DESK_PROPS,
  applyPropImpulse,
  createPropMotions,
  flingDebris,
  gripMultiplierAt,
  rampLaunch,
  resolvePropContacts,
  resolveVertical,
  stepPropMotions,
  type PropDef,
  type PropMotion,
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
  /** the stationery on the desk (§7.3–§7.5): the authored line-up, which never moves */
  props: PropDef[];
  /**
   * Live state of the dynamic props in that line-up (§8.7): loose pens, the seesaw ruler, the paper aeroplane. Empty for a
   * line-up with none, which is what the M4/M5/M6 measurement harnesses build.
   */
  propMotions: Map<string, PropMotion>;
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
  /** which desk-edge rule this heat runs under (§7.6): lethal, or SAFE DESK with rescues (§14) */
  edgeMode: DeskEdgeMode;
  /**
   * The heat's pace dial (§12): 1 runs the §14 car, less than 1 scales top speed, throttle and braking together so a
   * slower heat is the same handling at a lower ceiling. Clamped to `[car.paceMin, 1]`.
   */
  speedScale: number;
  /** rescues this heat under SAFE DESK (§7.6), for the telemetry read-out and the soak checks */
  rescues: number;
  /** cars that have finished so far, which is also their position order (§6.2) */
  finishedCount: number;
  /** id of the first car over the line, -1 while nobody has finished */
  winnerId: number;
  /** true once the heat is decided: everyone finished/out, or the time cap was reached (§6.2) */
  raceOver: boolean;
  /**
   * What this step just did, for the presentation layers (§11): hits, jumps, landings, rescues, laps, finishes and
   * eliminations. Cleared at the start of every `stepSim`, filled as the step resolves; anything that does not want
   * it (labs, most tests) simply ignores it.
   */
  events: SimEvent[];
}

/** Where the grid may park cars: the desk, less enough clearance that a whole car fits (§7.3). */
const GRID_BOUNDS: DeskBounds = {
  halfX: CFG.desk.halfX,
  halfZ: CFG.desk.halfZ,
  clearance: CFG.desk.carHalfLength + CFG.desk.gridClearance,
};

/**
 * What the setup screen chooses for a heat (§12, M6): the lap count, the desk-edge rule and the pace dial. Everything
 * else about a heat comes straight from `CFG` (§14). Omitted keys fall back to the tunables.
 */
export interface RaceOptions {
  laps?: number;
  edgeMode?: DeskEdgeMode;
  /** 1 = the §14 car; clamped into `[car.paceMin, 1]` so the setup slider cannot invent a faster car */
  speedScale?: number;
}

/** The pace dial a heat runs at: the setup screen's fraction of the §14 car, clamped to the range the UI can offer. */
export function clampSpeedScale(scale: number | undefined): number {
  return Math.max(CFG.car.paceMin, Math.min(1, scale ?? 1));
}

/** The heat's top speed: `car.topSpeed` scaled by the pace dial. Bots and the HUD read the car through this. */
export function heatTopSpeed(state: SimState): number {
  return CFG.car.topSpeed * state.speedScale;
}

/**
 * The §5.4 field-freeze expressed in wall seconds for a heat run at the pace dial. The out-of-view clock ticks at
 * the dial's rate (`sim/visibility.ts`), so freezing the clocks for `pauseOnEvent` *drain-seconds* means freezing
 * them for `pauseOnEvent / pace` wall seconds: the same relative pause at every dial, unchanged at 100 %.
 */
export function oovFreezeSpan(state: SimState): number {
  return CFG.visibility.pauseOnEvent / state.speedScale;
}

export function createSim(
  carCount = 2,
  seed = 1,
  props: PropDef[] = DESK_PROPS,
  options: RaceOptions = {},
): SimState {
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
    propMotions: createPropMotions(props),
    cars,
    leaderId: cars[0]?.id ?? -1,
    challengerId: -1,
    challengerSince: 0,
    leaderChangedAt: 0,
    leaderChanges: 0,
    oovFreezeUntil: CFG.visibility.pauseOnEvent / clampSpeedScale(options.speedScale),
    contacts: 0,
    fellOff: 0,
    propHits: 0,
    carHits: 0,
    airJumps: 0,
    lapTarget: options.laps ?? CFG.race.laps,
    edgeMode: options.edgeMode ?? CFG.desk.edgeMode,
    speedScale: clampSpeedScale(options.speedScale),
    rescues: 0,
    finishedCount: 0,
    winnerId: -1,
    raceOver: false,
    events: [],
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
  state.oovFreezeUntil = state.time + oovFreezeSpan(state);
}

/**
 * One fixed sim step (§8.1). `cameraFrame` is the current camera contract, because the out-of-view rule is
 * defined in camera space (§5.3); rendering reads sim state and never writes it.
 *
 * M5 phase order: assist → drive/jump/land → stationery contacts → car↔car shoving → desk edges → progress.
 * Combat resolves before the desk so a car shoved *toward* an edge meets the lethal edge with the shove on it
 * (§8.5 × §8.6 — pushing a rival off the table is a legitimate tactic), and the support test gets the last word.
 */
/**
 * Scratch for `stepSim` (M7 perf pass): the three per-step snapshots the phase order threads through the step, reused between
 * steps instead of allocated by each one. `stepSim` is not reentrant — it is called once per substep, from the loop in
 * `main.ts` and from the lab harnesses — so the buffers are cleared at the top of every step and never outlive it.
 */
const scratchOutcome = new Map<number, { state: CarState['state']; laps: number }>();
const scratchBefore = new Map<number, { x: number; z: number }>();
const scratchHardContact = new Map<number, boolean>();

/** Rewrite the snapshot entry for a car rather than allocating a new one. */
function snapshot(map: Map<number, { state: CarState['state']; laps: number }>, id: number, state: CarState['state'], laps: number): void {
  const entry = map.get(id);
  if (entry) {
    entry.state = state;
    entry.laps = laps;
  } else {
    map.set(id, { state, laps });
  }
}

function rememberAt(map: Map<number, { x: number; z: number }>, id: number, x: number, z: number): void {
  const entry = map.get(id);
  if (entry) {
    entry.x = x;
    entry.z = z;
  } else {
    map.set(id, { x, z });
  }
}

export function stepSim(state: SimState, intents: Map<number, Intent>, dt: number, cameraFrame: CameraFrame): void {
  if (state.raceOver) return;
  state.time += dt;
  state.events.length = 0;

  // the step's outcome diff (laps, finishes, eliminations) compares against this snapshot at the end (§11)
  const was = scratchOutcome;
  was.clear();
  for (const car of state.cars) snapshot(was, car.id, car.state, car.laps);

  // 0. assist strengths for this step (§5.5), from last step's gaps and out-of-view clocks
  updateAssist(state, dt);

  // 1. cars already off the desk fall under gravity alone: no grip, no steering, a tumble (§8.6)
  for (const car of state.cars) {
    if (car.state !== 'live' || !car.falling) continue;
    if (integrateFall(car, dt)) eliminateCar(state, car, 'fell');
  }

  // 1b. the loose stationery moves before anything is resolved against it (§8.7): a pen that rolled into a corner this
  // step is the corner the car now meets, and the seesaw's tilt is the height the car standing on it gets
  if (state.propMotions.size > 0) {
    flingDebris(state.props, state.propMotions, state.cars);
    stepPropMotions(state.props, state.propMotions, state.cars, dt, state.time);
  }

  // where each car stood before driving, for the gate-crossing segment (§7.1)
  const before = scratchBefore;
  before.clear();
  // cars that took a real impact this step — a teetering car's "one more contact" (§8.6)
  const hardContact = scratchHardContact;
  hardContact.clear();

  // 2. drive on whatever the car is standing on (§8.3): paper and ruler grip more, ink grips far less,
  //    teetering halves grip (§8.6), a rescue costs grip for a moment (§7.6), and a trailing human's assist
  //    lifts speed, throttle and grip (§5.5)
  for (const car of state.cars) {
    if (car.state !== 'live' || car.falling) continue;
    rememberAt(before, car.id, car.pos.x, car.pos.z);
    const intent = intents.get(car.id);
    const rescueGrip = state.time < car.rescuedUntil ? CFG.rescue.gripMul : 1;
    const gripMul =
      gripMultiplierAt(car, state.props, state.time, state.propMotions) *
      (car.teetering ? CFG.fall.teeterGripMul : 1) *
      rescueGrip;
    stepCar(car, intent ?? idleIntent(), dt, state.time, { gripMul, airborne: !car.grounded }, car.assist, {
      scale: state.speedScale,
    });

    // ramps: leaving a lip fast enough turns the drive into a jump (§8.4)
    const at = before.get(car.id)!;
    const launch = rampLaunch(state.props, at, car.pos, car.speed, car.heading);
    if (launch) {
      car.vy = launch.vy;
      car.grounded = false;
      state.airJumps++;
      state.events.push({ type: 'launch', car: car.id, vy: launch.vy });
    }
    const wasAirborne = !car.grounded;
    const touchdownVy = car.vy; // the pre-landing vertical speed, before `resolveVertical` kills or bounces it
    resolveVertical(car, state.props, dt, state.time, state.propMotions);
    if (wasAirborne && car.grounded) state.events.push({ type: 'landing', car: car.id, vy: touchdownVy });
  }

  // 3. stationery contacts, resolved before car↔car so a bounce off a book stack can start a shove
  for (const car of state.cars) {
    if (car.state !== 'live' || car.falling) continue;
    const propContact = resolvePropContacts(car, state.props, state.time, state.propMotions);
    if (propContact.hit) {
      state.propHits++;
      hardContact.set(car.id, true);
      state.events.push({ type: 'propHit', car: car.id, propId: propContact.propId ?? '', kind: propContact.kind ?? 'solid', speed: car.speed });
      // §8.7: a hit on something loose leaves it moving. The impulse arrived with the contact, at the offset it landed on.
      if (propContact.impulse && propContact.propId) {
        const prop = state.props.find((p) => p.id === propContact.propId);
        const motion = prop ? state.propMotions.get(prop.id) : undefined;
        if (prop && motion) applyPropImpulse(prop, motion, propContact);
      }
    }
  }

  // 4. car↔car shoving with the shove bonus (§8.5)
  for (const contact of resolveCarContacts(state.cars, state.time)) {
    if (!contact.hit) continue;
    state.carHits++;
    hardContact.set(contact.a, true);
    hardContact.set(contact.b, true);
    state.events.push({ type: 'carHit', car: contact.a, other: contact.b, speed: contact.closingSpeed, shoved: contact.shoved });
  }

  // 5. desk edges: lethal mode runs the support test (§8.6); 'walls' containment is the test harness;
  //    'safe' containment applies the §7.6/§8.6 rescue, including for a jump that overshoots the desk
  for (const car of state.cars) {
    if (car.state !== 'live' || car.falling) continue;

    if (state.edgeMode === 'lethal') {
      resolveFalling(car, hardContact.get(car.id) ?? false);
      // a jump that flew past the edge lands on nothing: gone when it drops past the elimination height (§8.6)
      if (!car.grounded && car.y < CFG.fall.eliminateY) {
        eliminateCar(state, car, 'fell');
        continue;
      }
    } else {
      const contact = resolveDeskEdges(car, state.time, state.edgeMode);
      if (contact.hit) state.contacts++;
      if (contact.rescued) {
        state.rescues++;
        state.events.push({ type: 'rescue', car: car.id });
      }
      if (state.edgeMode === 'safe' && rescueOffDeskAirborne(car, state.time)) {
        state.rescues++;
        state.events.push({ type: 'rescue', car: car.id });
      }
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
    state.oovFreezeUntil = Math.max(state.oovFreezeUntil, state.time + oovFreezeSpan(state));
  }

  // out-of-view clocks, and elimination the moment one runs out (§5.4)
  if (updateOutOfView(state.cars, cameraFrame, dt, state.time, state.oovFreezeUntil, state.speedScale) > 0) {
    state.oovFreezeUntil = state.time + oovFreezeSpan(state); // the field got a car shorter: freeze the rest (§5.4c)
  }

  updateRaceState(state);

  // the race-state outcomes the counters don't carry: which laps were credited, who finished, who went out (§11)
  for (const car of state.cars) {
    const wasCar = was.get(car.id);
    if (!wasCar) continue;
    if (car.laps > wasCar.laps) {
      state.events.push({ type: 'lap', car: car.id, lap: car.laps, lapTime: car.lastLap, best: car.lastLap <= car.bestLap + 1e-9 });
    }
    if (wasCar.state === 'live' && car.state === 'finished') {
      state.events.push({ type: 'finished', car: car.id, position: car.finishPosition ?? 1, walkover: car.walkover ?? false });
    }
    if (wasCar.state === 'live' && car.state === 'out') {
      state.events.push({ type: 'eliminated', car: car.id, reason: car.outReason ?? 'offscreen' });
    }
  }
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
