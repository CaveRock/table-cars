/**
 * Modes report: what the M6 game modes actually do on the furnished desk (not part of the test suite).
 *
 *   npm run lab -- tools/modes-report.ts
 *
 * Five measurements (§2, §6.2, §7.6, §9):
 *  1. the same clean 4-bot heat on a LETHAL desk and a SAFE DESK — the bots hold their lines, so the modes agree;
 *  2. the flat-out heat — throttle pinned, only the steering line — which *does* overrun hairpins: lethal falls cars,
 *     safe rescues them and the heat runs on (§7.6 vs §8.6);
 *  3. the time cap: 12 laps cannot fit inside 120 s, so the cars still running are scored DNF (§6.2);
 *  4. the walkover: the last runner is declared the winner the moment the field is down to one car (§6.2);
 *  5. a soak: five heats per mode, each running to its finish or the cap — about ten minutes of sim time per mode —
 *     so the headline numbers are what the modes do, not what one lucky seed did.
 */
import { CFG } from '../src/config.ts';
import { botIntent, createBotProfiles } from '../src/sim/bots.ts';
import { leaderOf } from '../src/sim/elimination.ts';
import type { DeskEdgeMode } from '../src/sim/desk.ts';
import { mulberry32 } from '../src/sim/rng.ts';
import { createSim, heatTopSpeed, stepSim, type SimState } from '../src/sim/state.ts';

const DT = CFG.physics.dt;

/** The pack-centred frame the live camera produces (§5.2): what the bots' frame-keeping rule reads. */
function packFrame(sim: SimState): { targetX: number; targetZ: number; w: number; h: number } {
  const live = sim.cars.filter((car) => car.state === 'live');
  if (live.length === 0) return { targetX: 0, targetZ: 0, w: CFG.camera.frameW, h: CFG.camera.frameH };
  return {
    targetX: live.reduce((n, car) => n + car.pos.x, 0) / live.length,
    targetZ: live.reduce((n, car) => n + car.pos.z, 0) / live.length,
    w: CFG.camera.frameW,
    h: CFG.camera.frameH,
  };
}

interface HeatMetrics {
  seed: number;
  edgeMode: DeskEdgeMode;
  lapTarget: number;
  raceOver: boolean;
  winnerId: number;
  walkover: boolean;
  time: number;
  finished: number;
  dnf: number;
  falls: number;
  rescues: number;
  offScreenOuts: number;
  carHits: number;
  /** total laps completed by all four cars, the pace yardstick */
  laps: number;
}

function metricsOf(sim: SimState, seed: number, edgeMode: DeskEdgeMode): HeatMetrics {
  return {
    seed,
    edgeMode,
    lapTarget: sim.lapTarget,
    raceOver: sim.raceOver,
    winnerId: sim.winnerId,
    walkover: sim.cars.some((car) => car.walkover),
    time: sim.time,
    finished: sim.cars.filter((car) => car.state === 'finished').length,
    dnf: sim.cars.filter((car) => car.outReason === 'dnf').length,
    falls: sim.fellOff,
    rescues: sim.rescues,
    offScreenOuts: sim.cars.filter((car) => car.outReason === 'offscreen').length,
    carHits: sim.carHits,
    /** total laps completed by all four cars, the pace yardstick */
    laps: sim.cars.reduce((n, car) => n + car.laps, 0),
  };
}

function runBotHeat(seed: number, edgeMode: DeskEdgeMode, laps: number, eliminateAfter?: number): HeatMetrics {
  const sim = createSim(4, seed, undefined, { edgeMode, laps });
  const profiles = createBotProfiles(4, mulberry32(seed));

  while (!sim.raceOver) {
    const leader = leaderOf(sim) ?? sim.cars[0]!;
    const intents = new Map(
      sim.cars.map((car) => [car.id, botIntent(car, profiles[car.id]!, sim.cars, sim.track, leader, heatTopSpeed(sim), sim.props)]),
    );
    stepSim(sim, intents, DT, packFrame(sim));

    // scenario 3: at t ≥ `eliminateAfter` the field collapses to one runner — what the walkover rule (§6.2) answers to
    if (eliminateAfter !== undefined && sim.time >= eliminateAfter && sim.cars[1]!.state === 'live') {
      for (const car of sim.cars.slice(1)) {
        car.state = 'out';
        car.outReason = 'fell';
        car.outAt = sim.time;
        car.outProgress = car.progress;
      }
    }
  }

  return metricsOf(sim, seed, edgeMode);
}

/**
 * Flat-out stress heat (§7.6 test bench): four cars, throttle pinned at 1 with only the bot's *line* — what a
 * careless human who never lifts off does on each desk. Lethal eats the field in seconds (§8.6); SAFE rescues
 * every overshoot, charges for it, and the heat runs to the cap instead.
 */
function runFlatOutHeat(seed: number, edgeMode: DeskEdgeMode, laps: number): HeatMetrics {
  const sim = createSim(4, seed, undefined, { edgeMode, laps });
  const profiles = createBotProfiles(4, mulberry32(seed));

  while (!sim.raceOver) {
    const leader = leaderOf(sim) ?? sim.cars[0]!;
    const intents = new Map(
      sim.cars.map((car) => {
        const line = botIntent(car, profiles[car.id]!, sim.cars, sim.track, leader, heatTopSpeed(sim), sim.props);
        return [car.id, { throttle: 1, brake: 0, steer: line.steer }];
      }),
    );
    stepSim(sim, intents, DT, packFrame(sim));
  }

  return metricsOf(sim, seed, edgeMode);
}

// 1. LETHAL vs SAFE DESK: the same clean bot heat, both desk modes — the bots hold their lines, so the modes agree
for (const mode of ['lethal', 'safe'] as const) {
  console.info(JSON.stringify(runBotHeat(1337, mode, CFG.race.laps)));
}

// 2. LETHAL vs SAFE DESK, flat out: hairpins overrun, and here the modes part company (§7.6 vs §8.6)
for (const mode of ['lethal', 'safe'] as const) {
  console.info(JSON.stringify(runFlatOutHeat(1337, mode, CFG.race.laps)));
}

// 3. the time cap (§6.2): 12 laps cannot fit inside 120 s, so the cars still running are scored DNF
for (const mode of ['lethal', 'safe'] as const) {
  console.info(JSON.stringify(runBotHeat(1337, mode, 12)));
}

// 4. the walkover (§6.2): three cars go out at t ≈ 25, the last runner is declared the winner
console.info(JSON.stringify(runBotHeat(1337, 'lethal', 4, 25)));

// 5. the soak: five heats per mode, every one running to its own finish or the cap
for (const mode of ['lethal', 'safe'] as const) {
  const heats = [101, 102, 103, 104, 105].map((seed) => runBotHeat(seed, mode, 12));
  console.info(
    JSON.stringify({
      mode,
      simSeconds: heats.reduce((n, h) => n + h.time, 0),
      falls: heats.reduce((n, h) => n + h.falls, 0),
      rescues: heats.reduce((n, h) => n + h.rescues, 0),
      offScreenOuts: heats.reduce((n, h) => n + h.offScreenOuts, 0),
      dnf: heats.reduce((n, h) => n + h.dnf, 0),
      finished: heats.reduce((n, h) => n + h.finished, 0),
      carHits: heats.reduce((n, h) => n + h.carHits, 0),
      laps: heats.reduce((n, h) => n + h.laps, 0),
    }),
  );
}
