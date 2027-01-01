/**
 * Dynamic prop report (§8.7, M8): what the loose stationery actually does during real heats.
 *
 *   npm run lab -- tools/dynamic-report.ts
 *
 * Runs bot heats on the furnished desk and prints, per dynamic prop: how far it travelled from where it was authored, how
 * fast it ever went, whether it left the desk and came back, and how far the seesaw tipped. Alongside it, the heat outcome —
 * the number that decides whether these props are chaos worth racing against or chaos that eats the field.
 */
import { CFG } from '../src/config.ts';
import { botIntent, createBotProfiles } from '../src/sim/bots.ts';
import { leaderOf } from '../src/sim/elimination.ts';
import { mulberry32 } from '../src/sim/rng.ts';
import { DESK_PROPS, stepPropMotions } from '../src/sim/props.ts';
import { createSim, heatTopSpeed, stepSim } from '../src/sim/state.ts';
import { baselineFrame } from '../src/sim/visibility.ts';
import { CameraRig, computeFrame } from '../src/render/cameraRig.ts';

const DT = CFG.physics.dt;
const RAF = 1 / 60;
const frame = computeFrame(16 / 9);

interface Stat {
  id: string;
  kind: string;
  travelled: number;
  topSpeed: number;
  topTiltDeg: number;
  topSpin: number;
  offDesk: number;
  respawned: number;
  hits: number;
}

function run(seed: number, pace: number, laps: number) {
  const sim = createSim(4, seed, undefined, { laps, speedScale: pace, edgeMode: 'lethal' });
  const profiles = createBotProfiles(4, mulberry32(seed));
  const rig = new CameraRig();
  rig.resetToPack(sim.cars);

  const stats = new Map<string, Stat>();
  for (const prop of sim.props) {
    if (!sim.propMotions.has(prop.id)) continue;
    stats.set(prop.id, {
      id: prop.id,
      kind: prop.kind,
      travelled: 0,
      topSpeed: 0,
      topTiltDeg: 0,
      topSpin: 0,
      offDesk: 0,
      respawned: 0,
      hits: 0,
    });
  }
  const lastPose = new Map<string, { x: number; z: number }>(
    [...sim.propMotions.entries()].map(([id, m]) => [id, { x: m.x, z: m.z }]),
  );

  for (let time = 0; time < 400 && !sim.raceOver; time += RAF) {
    const target = rig.update(sim.cars, leaderOf(sim) ?? sim.cars[0]!, frame, RAF);
    const cameraFrame = { targetX: target.x, targetZ: target.z, w: frame.w, h: frame.h };
    for (let s = 0; s < 2; s++) {
      const leader = leaderOf(sim);
      const intents = new Map(
        sim.cars.map((car) => [car.id, botIntent(car, profiles[car.id]!, sim.cars, sim.track, leader, heatTopSpeed(sim), sim.props)]),
      );
      stepSim(sim, intents, DT, cameraFrame);

      for (const car of sim.cars) {
        for (const event of sim.events) {
          if (event.type !== 'propHit' || event.car !== car.id) continue;
          const stat = stats.get(event.propId);
          if (stat) stat.hits++;
        }
      }
      for (const [id, motion] of sim.propMotions) {
        const stat = stats.get(id)!;
        const at = lastPose.get(id)!;
        stat.travelled += Math.hypot(motion.x - at.x, motion.z - at.z);
        at.x = motion.x;
        at.z = motion.z;
        stat.topSpeed = Math.max(stat.topSpeed, Math.hypot(motion.vx, motion.vz));
        stat.topTiltDeg = Math.max(stat.topTiltDeg, Math.abs((motion.tilt * 180) / Math.PI));
        // for a roller this is its rolling spin; for debris it is the tumble, which is the thing that used to never die
        stat.topSpin = Math.max(stat.topSpin, Math.abs(motion.spin), Math.abs(motion.yawRate));
      }
    }
  }

  const fellOff = sim.cars.filter((c) => c.outReason === 'fell').length;
  const outs = sim.cars.filter((c) => c.outReason === 'offscreen').length;
  return {
    seed,
    pace: `${Math.round(pace * 100)} %`,
    laps,
    time: +sim.time.toFixed(1),
    finished: sim.cars.filter((c) => c.state === 'finished').length,
    falls: fellOff,
    offOuts: outs,
    propHits: sim.propHits,
    jumps: sim.airJumps,
    props: [...stats.values()].map((s) => ({
      ...s,
      travelled: +s.travelled.toFixed(2),
      topSpeed: +s.topSpeed.toFixed(2),
      topTiltDeg: +s.topTiltDeg.toFixed(2),
      topSpin: +s.topSpin.toFixed(1),
    })),
  };
}

/**
 * The §8.7 rules measured directly: one car driven into a loose pen, then coasted while the pen rolls, leaves the desk and
 * comes back. A clean bot heat never reaches the runoff pockets where the pens live, so this is the half of the report that
 * actually exercises them.
 */
function penContact() {
  const sim = createSim(1, 7, DESK_PROPS.filter((p) => p.kind === 'roller'), { laps: 4, speedScale: 1, edgeMode: 'walls' });
  const car = sim.cars[0]!;
  const pen = sim.props.find((p) => p.kind === 'roller')!;
  const motion = sim.propMotions.get(pen.id)!;
  car.pos = { x: pen.pos[0], z: pen.pos[1] + 0.3 };
  car.heading = 0; // forward = (sin 0, -cos 0) = -z: straight into the pen, from inside the desk
  car.vx = 0;
  car.vz = -1.6;
  car.speed = 1.6;

  let speedAfterHit = 0;
  let penSpeedAfterHit = 0;
  let peakSpin = 0;
  let rolledFor = 0;
  let fellAt = -1;
  for (let t = 0; t < 12; t += DT) {
    stepSim(sim, new Map([[car.id, { throttle: 0, brake: 0, steer: 0 }]]), DT, baselineFrame(car.pos.x, car.pos.z));
    peakSpin = Math.max(peakSpin, Math.abs(motion.spin));
    if (sim.propHits > 0 && speedAfterHit === 0) {
      speedAfterHit = car.speed;
      penSpeedAfterHit = Math.hypot(motion.vx, motion.vz);
    }
    if (!motion.gone && Math.hypot(motion.vx, motion.vz) > 0.01) rolledFor += DT;
    if (motion.gone && fellAt < 0) fellAt = sim.time;
  }

  // the same pen, flung hard enough to leave the desk: how long the gap in the map lasts (§8.7)
  motion.x = CFG.desk.halfX + 0.05;
  motion.vx = 0.8;
  let offAt = -1;
  let backAt = -1;
  let clock = sim.time;
  for (let t = 0; t < 12; t += DT) {
    clock += DT;
    stepPropMotions(sim.props, sim.propMotions, sim.cars, DT, clock);
    if (motion.gone && offAt < 0) offAt = clock;
    if (offAt >= 0 && !motion.gone && backAt < 0) backAt = clock;
  }
  sim.time = clock;

  return {
    carSpeedBefore: 1.6,
    carSpeedAfterHit: +speedAfterHit.toFixed(2),
    penSpeedAfterHit: +penSpeedAfterHit.toFixed(2),
    peakPenSpin: +peakSpin.toFixed(1),
    rolledFor: +rolledFor.toFixed(2),
    hitOffDeskAt: fellAt >= 0 ? +fellAt.toFixed(2) : 'never',
    pushedOffDeskAt: offAt >= 0 ? +offAt.toFixed(2) : 'never',
    respawnDelay: offAt >= 0 && backAt >= 0 ? +(backAt - offAt).toFixed(2) : 'none',
    backAtAuthoredSpot: backAt >= 0 ? Math.hypot(motion.x - pen.pos[0], motion.z - pen.pos[1]) < 1e-6 : false,
  };
}

for (const [seed, pace, laps] of [
  [1337, 1, 4],
  [1337, 0.5, 4],
  [1337, 0.25, 4],
  [42, 1, 4],
] as const) {
  const report = run(seed, pace, laps);
  console.info(JSON.stringify({ ...report, props: undefined }));
  for (const prop of report.props) console.info(`  ${JSON.stringify(prop)}`);
}

console.info(`loose pen contact: ${JSON.stringify(penContact())}`);
