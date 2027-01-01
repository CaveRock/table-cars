/**
 * Performance report (M7 perf pass): where the sim's per-step time and allocations actually go, headless.
 *
 *   npm run lab -- tools/perf-report.ts
 *
 * The budget (§16 / §8.1) is one 60 Hz presentation frame: the sim steps twice at `physics.dt`, the camera rig moves once,
 * four cars get a driver each, and the renderer draws. This measures the headless half of that in isolation, at the widest
 * line-up, so the headroom is visible before anything is optimised:
 *
 * - `stepSim` on its own, and with the bot drivers computed for it (what a real frame does);
 * - `CameraRig.update` on its own;
 * - `botIntent` on its own;
 * - allocation pressure per sim step, from the heap growth across a run with the garbage collector forced between samples
 *   (`node --expose-gc ... tools/perf-report.ts`, which is what `npm run lab` runs with the flag added).
 *
 * Everything is measured on the same interleaving the game uses (`RAF` frames, `SUBSTEPS` sim steps per frame).
 */
import { CFG } from '../src/config.ts';
import { botIntent, createBotProfiles } from '../src/sim/bots.ts';
import { leaderOf } from '../src/sim/elimination.ts';
import { mulberry32 } from '../src/sim/rng.ts';
import { createSim, heatTopSpeed, stepSim, type SimState } from '../src/sim/state.ts';
import { CameraRig, computeFrame } from '../src/render/cameraRig.ts';

const DT = CFG.physics.dt;
const RAF = 1 / 60;
const SUBSTEPS = 2;
const frame = computeFrame(16 / 9);

/** Force a GC when the runtime offers one, so the heap delta measures this run's allocation, not the last run's leftovers. */

function heat(carCount: number, pace: number): { sim: SimState; rig: CameraRig; intents: () => Map<number, { throttle: number; brake: number; steer: number }> } {
  // 60 laps: the benchmark's 100 s of game time never finishes the heat, so no step is measured as a no-op
  const sim = createSim(carCount, 1337, undefined, { laps: 60, speedScale: pace });
  const profiles = createBotProfiles(carCount, mulberry32(1337));
  const rig = new CameraRig();
  rig.resetToPack(sim.cars);
  rig.update(sim.cars, leaderOf(sim) ?? sim.cars[0]!, frame, RAF);
  return {
    sim,
    rig,
    intents: () => {
      const leader = leaderOf(sim);
      const top = heatTopSpeed(sim);
      return new Map(
        sim.cars.map((car) => [car.id, botIntent(car, profiles[car.id]!, sim.cars, sim.track, leader, top, sim.props)]),
      );
    },
  };
}

/** Force a GC when the runtime offers one, so the heap delta measures this run's allocation, not the last run's leftovers. */
function gc(): void {
  if (typeof globalThis.gc === 'function') globalThis.gc();
}

function heapMB(): number {
  return process.memoryUsage().heapUsed / 1e6;
}

const CAR_COUNTS = [2, 4];
const STEPS = 6000; // 50 s of game time at 120 Hz

for (const carCount of CAR_COUNTS) {
  const { sim, rig, intents } = heat(carCount, 1);

  // 1. stepSim alone
  let t0 = performance.now();
  for (let i = 0; i < STEPS; i++) {
    const target = rig.update(sim.cars, leaderOf(sim) ?? sim.cars[0]!, frame, RAF);
    const f = { targetX: target.x, targetZ: target.z, w: frame.w, h: frame.h };
    for (let s = 0; s < SUBSTEPS; s++) stepSim(sim, intents(), DT, f);
  }
  const frameMs = (performance.now() - t0) / STEPS;

  // 2. the drivers alone (what four humans' worth of intent costs the frame)
  t0 = performance.now();
  for (let i = 0; i < STEPS; i++) intents();
  const driverMs = (performance.now() - t0) / STEPS;

  // 3. the rig alone
  t0 = performance.now();
  for (let i = 0; i < STEPS; i++) rig.update(sim.cars, leaderOf(sim) ?? sim.cars[0]!, frame, RAF);
  const rigMs = (performance.now() - t0) / STEPS;

  // 4. allocation per sim step
  const allocSim = heat(carCount, 1);
  gc();
  const h0 = heapMB();
  for (let i = 0; i < STEPS; i++) {
    const target = allocSim.rig.update(allocSim.sim.cars, leaderOf(allocSim.sim) ?? allocSim.sim.cars[0]!, frame, RAF);
    const f = { targetX: target.x, targetZ: target.z, w: frame.w, h: frame.h };
    for (let s = 0; s < SUBSTEPS; s++) stepSim(allocSim.sim, allocSim.intents(), DT, f);
  }
  gc();
  const retainedMB = heapMB() - h0;

  console.info(
    JSON.stringify({
      cars: carCount,
      steps: STEPS * SUBSTEPS,
      frameMs: +frameMs.toFixed(4),
      simStepMs: +(frameMs / SUBSTEPS).toFixed(5),
      driverMs: +driverMs.toFixed(4),
      rigMs: +rigMs.toFixed(4),
      budgetMs: +(1000 / 60).toFixed(2),
      frameBudgetUsedPct: Math.round((frameMs / (1000 / 60)) * 100),
      simStepsPerSecondPossible: Math.round((1000 / 60 / (frameMs / SUBSTEPS)) * SUBSTEPS),
      heapGrowthMB: +retainedMB.toFixed(2),
    }),
  );
}

/** A whole heat at the shipped dial: the wall time a 4-car 4-lap heat takes headless, which is what a lab run costs. */
{
  const sim = createSim(4, 1337, undefined, { laps: 4, speedScale: 0.5 });
  const profiles = createBotProfiles(4, mulberry32(1337));
  const rig = new CameraRig();
  rig.resetToPack(sim.cars);
  const t0 = performance.now();
  let frames = 0;
  while (!sim.raceOver && frames < 20000) {
    const target = rig.update(sim.cars, leaderOf(sim) ?? sim.cars[0]!, frame, RAF);
    const f = { targetX: target.x, targetZ: target.z, w: frame.w, h: frame.h };
    const leader = leaderOf(sim);
    const top = heatTopSpeed(sim);
    const intents = new Map(
      sim.cars.map((car) => [car.id, botIntent(car, profiles[car.id]!, sim.cars, sim.track, leader, top, sim.props)]),
    );
    for (let s = 0; s < SUBSTEPS; s++) stepSim(sim, intents, DT, f);
    frames++;
  }
  console.info(
    JSON.stringify({
      case: '4-car 4-lap heat at 50 %',
      wallSeconds: +((performance.now() - t0) / 1000).toFixed(2),
      simSeconds: +sim.time.toFixed(1),
      frames,
      realtimeHeadroomX: +((sim.time * 1000) / (performance.now() - t0)).toFixed(1),
    }),
  );
}
