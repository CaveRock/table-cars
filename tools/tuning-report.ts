/**
 * Tuning report: the M7 tuning pass over the *shipped* game options (§12), measured against the spec's own targets:
 *
 *   npm run lab -- tools/tuning-report.ts
 *
 * 1. The pace dial × lap goal grid (§12 × §14 × §6.2): four-bot heats at every pace the slider reaches (100 %,
 *    50 % default, 25 %, 10 % floor) × every lap goal (1 / 4 / 8), on the lethal desk. Against §4 (a 4-lap heat
 *    ≈ 60 s) and §9 (a bot lap ≈ 15 s), and against the time cap: a low-pace heat has to finish inside the cap
 *    or the field is scored DNF.
 * 2. The §5.5 recovery tension at the shipped default dial: a human car hesitates at the grid, the pack rides
 *    away, and the question is whether the assist + grace let it back onto the frame — the spec's "recoverable
 *    in ~2 s" claim is stated for the §14 car, and the pace dial is a shipped option now.
 * 3. The §5.5 assist effect at the dial: full assist at 50 % pace must still be +15 % of *that* ceiling.
 *
 * Camera: the real `CameraRig` with the live config (§5.2), ticked the way `main.ts` ticks it — the rig once per
 * 60 Hz presentation frame, the sim substepping against the frame frozen at the top of the tick. The out-of-view
 * clock is the game's own, so the falls and outs counted here are the ones a player would see.
 */
import { CFG } from '../src/config.ts';
import { botIntent, createBotProfiles } from '../src/sim/bots.ts';
import { leaderOf } from '../src/sim/elimination.ts';
import { mulberry32 } from '../src/sim/rng.ts';
import { createSim, heatTopSpeed, stepSim, type SimState } from '../src/sim/state.ts';
import { CameraRig, computeFrame } from '../src/render/cameraRig.ts';
import { idleIntent } from '../src/sim/types.ts';

const DT = CFG.physics.dt;
/** the game's own interleaving (§8.1): rig per presentation frame, sim substeps against the frozen frame */
const RAF = 1 / 60;
const SUBSTEPS = 2;
const ASPECT = 16 / 9;
const frame = computeFrame(ASPECT);

const PACE_GRID = [1.0, CFG.car.paceDefault, 0.25, CFG.car.paceMin];
const LAP_GRID = [1, 4, 8];

/**
 * Run one 4-bot heat on the furnished lethal desk with the live camera rig, the game's pacing, and the game's
 * out-of-view rule. Returns the numbers the tuning pass reads.
 */
function botHeat(seed: number, pace: number, laps: number) {
  const sim = createSim(4, seed, undefined, { edgeMode: 'lethal', laps, speedScale: pace });
  const profiles = createBotProfiles(4, mulberry32(seed));
  const rig = new CameraRig();
  rig.resetToPack(sim.cars);

  // the wall-clock bound: the heat must end by the time cap; give it a margin for the last step
  const hardCap = CFG.race.timeCap / pace + 30;
  for (let time = 0; time < hardCap && !sim.raceOver; time += RAF) {
    const target = rig.update(sim.cars, leaderOf(sim) ?? sim.cars[0]!, frame, RAF);
    const cameraFrame = { targetX: target.x, targetZ: target.z, w: frame.w, h: frame.h };
    for (let s = 0; s < SUBSTEPS; s++) {
      const cameraLeader = leaderOf(sim);
      const intents = new Map(
        sim.cars.map((car) => [car.id, botIntent(car, profiles[car.id]!, sim.cars, sim.track, cameraLeader, heatTopSpeed(sim), sim.props)]),
      );
      stepSim(sim, intents, DT, cameraFrame);
    }
  }

  const lapsDone = sim.cars.map((car) => car.laps);
  const bestLaps = sim.cars.filter((car) => car.bestLap > 0).map((car) => car.bestLap);
  return {
    pace: `${Math.round(pace * 100)} %`,
    lapsGoal: laps,
    /** the cap this heat runs under (§6.2) — `race.timeCap` at the §14 pace */
    capAt: `${Math.round(CFG.race.timeCap)} s`,
    heatTime: +sim.time.toFixed(1),
    finished: sim.cars.filter((car) => car.state === 'finished').length,
    dnf: sim.cars.filter((car) => car.outReason === 'dnf').length,
    falls: sim.cars.filter((car) => car.outReason === 'fell').length,
    offOuts: sim.cars.filter((car) => car.outReason === 'offscreen').length,
    carHits: sim.carHits,
    /** laps credited per car, the grid the pace dial is judged on */
    lapsDone,
    bestLap: bestLaps.length ? +Math.max(...bestLaps).toFixed(2) : 0,
  };
}

/**
 * The §5.5 recovery case at a given dial: the leader bot rides away normally; the human car hesitates 2 s at
 * the grid and then drives the bot's line with the throttle pinned — an eager player, exactly the one the assist
 * exists for. What the report wants: did the car go off frame, did its clock reach grace, how long the assist
 * took to bring it back, and what the peak closing rate was.
 */
function recoveryHeat(pace: number, hesitateFor = 2.0) {
  const sim = createSim(2, 1337, undefined, { edgeMode: 'lethal', laps: 4, speedScale: pace });
  const profiles = createBotProfiles(2, mulberry32(1337));
  sim.cars[1]!.human = true; // the trailer is a human car: it is the one the assist belongs to (§5.5)
  const leader = sim.cars[0]!;
  const trailer = sim.cars[1]!;
  const rig = new CameraRig();
  rig.resetToPack(sim.cars);

  let firstOff = -1;
  let recoveredAt = -1;
  let worstOov = 0;
  let maxGap = 0;
  let assistPeak = 0;
  let outAt = -1;

  for (let time = 0; time < 60 && !sim.raceOver; time += RAF) {
    const target = rig.update(sim.cars, leaderOf(sim) ?? sim.cars[0]!, frame, RAF);
    const cameraFrame = { targetX: target.x, targetZ: target.z, w: frame.w, h: frame.h };
    for (let s = 0; s < SUBSTEPS; s++) {
      const cameraLeader = leaderOf(sim);
      // the trailer drives the bot's *line* and takes the bot's corner brakes, but keeps the throttle pinned on the
      // straights — an eager human, which is the driver the catch-up assist exists for (§5.5)
      const line = botIntent(trailer, profiles[1]!, sim.cars, sim.track, cameraLeader, heatTopSpeed(sim), sim.props);
      const intents = new Map<number, { throttle: number; brake: number; steer: number }>([
        [leader.id, botIntent(leader, profiles[0]!, sim.cars, sim.track, cameraLeader, heatTopSpeed(sim), sim.props)],
        [trailer.id, sim.time < hesitateFor ? idleIntent() : { throttle: 1, brake: line.brake, steer: line.steer }],
      ]);
      stepSim(sim, intents, DT, cameraFrame);
    }

    if (trailer.state !== 'live') {
      if (outAt < 0) outAt = +sim.time.toFixed(2);
      continue;
    }
    const gap = leader.progress - trailer.progress;
    maxGap = Math.max(maxGap, gap);
    assistPeak = Math.max(assistPeak, trailer.assist);
    worstOov = Math.max(worstOov, trailer.oov);
    if (!trailer.onScreen && firstOff < 0) firstOff = +sim.time.toFixed(2);
    if (firstOff >= 0 && recoveredAt < 0 && trailer.onScreen && trailer.oov <= 1e-9 && gap < 0.4) {
      recoveredAt = +sim.time.toFixed(2);
    }
  }

  return {
    pace: `${Math.round(pace * 100)} %`,
    hesitatedFor: `${hesitateFor} s`,
    maxGap: +maxGap.toFixed(2),
    assistPeak: +assistPeak.toFixed(2),
    worstOov: +worstOov.toFixed(2),
    firstOffFrameAt: firstOff,
    backOnFrameAt: recoveredAt,
    outAt,
    survived: trailer.state !== 'out',
  };
}

// 1. the shipped-options grid: pace dial × lap goal, 4-bot heats on the live rules
for (const pace of PACE_GRID) {
  for (const laps of LAP_GRID) {
    console.info(JSON.stringify(botHeat(1337, pace, laps)));
  }
}

// 2. the §5.5 recovery tension at the dials the setup screen actually opens with
for (const pace of PACE_GRID) {
  console.info(JSON.stringify(recoveryHeat(pace)));
}

// 3. the assist ceiling at the default dial (§5.5): +15 % of the *heat* ceiling, never of the §14 car
{
  const sim: SimState = createSim(1, 1, [], { speedScale: CFG.car.paceDefault });
  const car = sim.cars[0]!;
  car.human = true;
  for (let t = 0; t < 20; t += DT) {
    // parked deliberately out of frame so the assist runs at full strength the whole time
    car.assist = 1;
    stepSim(sim, new Map([[car.id, { throttle: 1, brake: 0, steer: 0 }]]), DT, { targetX: 5, targetZ: 5, w: frame.w, h: frame.h });
    car.oov = 0; // keep it eligible: this measures the speed ceiling, not the elimination clock
  }
  console.info(
    JSON.stringify({
      case: 'full assist at the default dial',
      ceiling: +(heatTopSpeed(sim) * CFG.assist.speedMul).toFixed(3),
      reached: +car.speed.toFixed(3),
    }),
  );
}
