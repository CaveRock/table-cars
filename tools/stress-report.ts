/**
 * Four-player stress report (M7): the desk at its largest line-up, driven by human simulators rather than bots.
 *
 *   npm run lab -- tools/stress-report.ts
 *
 * §16 asks what four cars and two cameras do to the frame and to the race. A human heat is not a bot heat: humans drive
 * flat out, make mistakes, and are the only cars the catch-up assist is allowed to help (§5.5), so the pack stretches and
 * the camera is asked to hold a spread no bot field produces. Each case here drives four cars with a seeded **human
 * simulator** — a clean pursuit line, flat out, punctuated by seeded hesitations (throttle off, steering offset) — and
 * reports the framing and the race outcome for it:
 *
 * - at 16:9 (the intended shape, §5.1), 4:3 (a clamped wide frame) and 21:9 (a clamped tall one);
 * - on the lethal desk and the safe desk (§7.6);
 * - at the shipped 50 % dial and at 100 %.
 *
 * The numbers that matter are `offFrame` (how much of its race each car spent out of the frame), `leadOffFrame` (which the
 * lead rule must keep at 0 %, §5.2), `worstOov` against the grace budget (§5.4) and the outcome split between
 * *finished*, *fell* and *offscreen* — the last being the only way a car leaves a heat other than by falling or finishing.
 */
import { CFG } from '../src/config.ts';
import { followTrackIntent } from '../src/sim/driverAssist.ts';
import { leaderOf } from '../src/sim/elimination.ts';
import { mulberry32, type Rng } from '../src/sim/rng.ts';
import { createSim, heatTopSpeed, stepSim, type SimState } from '../src/sim/state.ts';
import { CameraRig, computeFrame, type FrameSize } from '../src/render/cameraRig.ts';

const DT = CFG.physics.dt;
const RAF = 1 / 60;
const SUBSTEPS = 2;
const CARS = 4;

/**
 * The human simulator: `pace` is how hard the driver pushes the line, `rng` schedules its mistakes. Every few seconds the
 * driver hesitates — throttle off, steering pulled to one side — for a fraction of a second, which is the §5.5 event the
 * catch-up assist exists for. A flat-out driver is `mistakes: false`.
 */
interface Driver {
  pace: number;
  rng: Rng;
  mistakes: boolean;
  /** sim time the current hesitation runs to, and the time the next one starts */
  until: number;
  untilSteer: number;
  next: number;
  swerve: number;
}

function humanIntent(car: SimState['cars'][number], track: SimState['track'], driver: Driver, time: number) {
  if (driver.mistakes && time >= driver.next) {
    driver.until = time + 0.5 + driver.rng() * 1.0; // the hesitation, 0.5-1.5 s of it
    driver.untilSteer = time + 0.35 + driver.rng() * 0.5;
    driver.swerve = (driver.rng() - 0.5) * 1.6; // which way the driver over-corrects
    driver.next = driver.until + 5 + driver.rng() * 7; // ...and then a clean stretch of 5-12 s before the next one
  }
  if (driver.mistakes && time < driver.until) {
    const line = followTrackIntent(car, track, { speedScale: 0 });
    return {
      throttle: 0,
      brake: time > driver.untilSteer ? 0.6 : 0,
      // the mistake is a swerve first, then the recovery steer back onto the line
      steer: time > driver.untilSteer ? line.steer : Math.max(-1, Math.min(1, line.steer + driver.swerve)),
    };
  }
  return followTrackIntent(car, track, { speedScale: driver.pace });
}

interface Case {
  aspect: number;
  edgeMode: 'lethal' | 'safe';
  pace: number;
  mistakes: boolean;
}

const CASES: Case[] = [
  { aspect: 16 / 9, edgeMode: 'lethal', pace: 0.5, mistakes: true },
  { aspect: 16 / 9, edgeMode: 'lethal', pace: 0.5, mistakes: false },
  { aspect: 16 / 9, edgeMode: 'lethal', pace: 1, mistakes: true },
  { aspect: 16 / 9, edgeMode: 'safe', pace: 0.5, mistakes: true },
  { aspect: 4 / 3, edgeMode: 'lethal', pace: 0.5, mistakes: true },
  { aspect: 21 / 9, edgeMode: 'lethal', pace: 0.5, mistakes: true },
  { aspect: 16 / 9, edgeMode: 'safe', pace: 1, mistakes: true },
];

function runCase(kase: Case, seed = 1337) {
  const sim = createSim(CARS, seed, undefined, { edgeMode: kase.edgeMode, laps: 4, speedScale: kase.pace });
  const frame = computeFrame(kase.aspect) as FrameSize;
  const rig = new CameraRig();
  rig.resetToPack(sim.cars);

  const drivers = new Map(
    sim.cars.map((car, i) => [
      car.id,
      {
        pace: 0.94 + 0.05 * mulberry32(seed + i)(), // humans push the line hard, each their own way
        rng: mulberry32(seed * 7 + i),
        mistakes: kase.mistakes,
        next: 4 + mulberry32(seed * 11 + i)() * 6,
        until: 0,
        untilSteer: 0,
        swerve: 0,
      } satisfies Driver,
    ]),
  );

  const live = new Map(sim.cars.map((car) => [car.id, 0]));
  const offFrame = new Map(sim.cars.map((car) => [car.id, 0]));
  const worstOov = new Map(sim.cars.map((car) => [car.id, 0]));
  const assistPeak = new Map(sim.cars.map((car) => [car.id, 0]));

  let frames = 0;
  let nobodyHome = 0;
  let leadOut = 0;
  let worstSpread = 0;
  let worstGap = 0;

  for (let time = 0; time < 400 && !sim.raceOver; time += RAF) {
    const target = rig.update(sim.cars, leaderOf(sim) ?? sim.cars[0]!, frame, RAF);
    for (let s = 0; s < SUBSTEPS; s++) {
      const intents = new Map(
        sim.cars.map((car) => [car.id, humanIntent(car, sim.track, drivers.get(car.id)!, sim.time)]),
      );
      stepSim(sim, intents, DT, { targetX: target.x, targetZ: target.z, w: frame.w, h: frame.h });
    }
    frames++;
    const liveCars = sim.cars.filter((car) => car.state === 'live');
    for (const car of liveCars) {
      live.set(car.id, (live.get(car.id) ?? 0) + RAF);
      if (!car.onScreen) offFrame.set(car.id, (offFrame.get(car.id) ?? 0) + RAF);
      worstOov.set(car.id, Math.max(worstOov.get(car.id) ?? 0, car.oov));
      assistPeak.set(car.id, Math.max(assistPeak.get(car.id) ?? 0, car.assist));
    }
    if (liveCars.length > 0) {
      if (!liveCars.some((car) => car.onScreen)) nobodyHome++;
      worstSpread = Math.max(
        worstSpread,
        Math.max(
          Math.max(...liveCars.map((c) => c.pos.x)) - Math.min(...liveCars.map((c) => c.pos.x)),
          Math.max(...liveCars.map((c) => c.pos.z)) - Math.min(...liveCars.map((c) => c.pos.z)),
        ),
      );
      const leader = leaderOf(sim) ?? liveCars[0]!;
      worstGap = Math.max(worstGap, leader.progress - Math.min(...liveCars.map((c) => c.progress)));
    }
    const front = sim.cars.filter((car) => car.state !== 'out').reduce((best, car) => (car.progress > best.progress ? car : best), sim.cars[0]!);
    if (!front.onScreen) leadOut++;
  }

  const pct = (n: number, d: number) => Math.round((n / Math.max(1e-9, d)) * 100);
  return {
    aspect: `${kase.aspect === 16 / 9 ? '16:9' : kase.aspect === 4 / 3 ? '4:3' : '21:9'}`,
    frame: `${frame.w.toFixed(2)}x${frame.h.toFixed(2)}m${frame.clamped ? ' clamped' : ''}`,
    desk: kase.edgeMode,
    pace: `${Math.round(kase.pace * 100)} %`,
    driver: kase.mistakes ? 'flat out + mistakes' : 'flat out',
    time: +sim.time.toFixed(1),
    finished: sim.cars.filter((car) => car.state === 'finished').length,
    falls: sim.cars.filter((car) => car.outReason === 'fell').length,
    offOuts: sim.cars.filter((car) => car.outReason === 'offscreen').length,
    dnf: sim.cars.filter((car) => car.outReason === 'dnf').length,
    rescues: sim.rescues,
    carHits: sim.carHits,
    worstSpread: +worstSpread.toFixed(2),
    worstGap: +worstGap.toFixed(2),
    nobodyHomePct: pct(nobodyHome, frames),
    leadOffFramePct: pct(leadOut, frames),
    offFrame: sim.cars.map((car) => `car ${car.id} ${pct(offFrame.get(car.id) ?? 0, live.get(car.id) ?? 0)} %`),
    worstOov: sim.cars.map((car) => `car ${car.id} ${+(worstOov.get(car.id) ?? 0).toFixed(2)}`),
    assistPeak: sim.cars.map((car) => `car ${car.id} ${+(assistPeak.get(car.id) ?? 0).toFixed(3)}`),
  };
}

for (const kase of CASES) {
  console.info(JSON.stringify(runCase(kase)));
}
for (const seed of [42, 7, 2027]) {
  console.info(JSON.stringify({ ...runCase(CASES[0], seed), seed }));
}
