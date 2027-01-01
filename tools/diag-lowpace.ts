/**
 * Diagnostic for the tuning pass (not part of the test suite): sweep the blocked-aim rule (`driverAssist`) against the
 * heats the tuning pass cares about, and print which settings keep every car on screen and finish the heat.
 *
 *   npm run lab -- tools/diag-lowpace.ts
 */
import { CFG } from '../src/config.ts';
import { botIntent, createBotProfiles } from '../src/sim/bots.ts';
import { leaderOf } from '../src/sim/elimination.ts';
import { mulberry32 } from '../src/sim/rng.ts';
import { createSim, heatTopSpeed, stepSim } from '../src/sim/state.ts';
import { CameraRig, computeFrame } from '../src/render/cameraRig.ts';

const DT = CFG.physics.dt;
const RAF = 1 / 60;
const frame = computeFrame(16 / 9);

function runHeat(seed: number, pace: number, laps: number) {
  const sim = createSim(4, seed, undefined, { edgeMode: 'lethal', laps, speedScale: pace });
  const profiles = createBotProfiles(4, mulberry32(seed));
  const rig = new CameraRig();
  rig.resetToPack(sim.cars);
  for (let time = 0; time < 400 && !sim.raceOver; time += RAF) {
    const target = rig.update(sim.cars, leaderOf(sim) ?? sim.cars[0]!, frame, RAF);
    const cameraFrame = { targetX: target.x, targetZ: target.z, w: frame.w, h: frame.h };
    for (let s = 0; s < 2; s++) {
      const cameraLeader = leaderOf(sim);
      const intents = new Map(
        sim.cars.map((car) => [
          car.id,
          botIntent(car, profiles[car.id]!, sim.cars, sim.track, cameraLeader, heatTopSpeed(sim), sim.props),
        ]),
      );
      stepSim(sim, intents, DT, cameraFrame);
    }
  }
  const outs = sim.cars.filter((c) => c.outReason === 'offscreen').length;
  const falls = sim.cars.filter((c) => c.outReason === 'fell').length;
  return {
    finished: sim.cars.filter((c) => c.state === 'finished').length,
    outs,
    falls,
    time: +sim.time.toFixed(1),
  };
}

const cases: Array<[number, number, number]> = [
  [42, 1, 4],
  [1337, 1, 4],
  [1337, 1, 12],
  [1337, 0.5, 4],
  [1337, 0.25, 4],
  [7, 0.5, 4],
];

for (const [prox, gate, scaled] of [
  [0.45, 0, false],
  [0.45, 0.3, false],
  [0.45, 0.4, false],
  [0.45, 0.5, false],
  [0.45, 0.6, false],
  [0.35, 0.4, false],
  [0.35, 0.5, false],
  [0.6, 0.4, false],
]) {
  CFG.bots.aimClearProx = prox;
  CFG.bots.aimClearSpeed = gate;
  CFG.bots.aimClearScaled = scaled;
  const line = cases.map(([seed, pace, laps]) => {
    const r = runHeat(seed, pace, laps);
    return `${seed}@${pace * 100}%: ${r.finished}/4 out ${r.outs} fell ${r.falls} ${r.time}s`;
  });
  console.info(`prox ${prox} gate ${gate}${scaled ? ' (scaled)' : ''} — ${line.join(' | ')}`);
}
