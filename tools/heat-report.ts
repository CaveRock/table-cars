/**
 * Heat report: what a centreline-following driver actually does on the furnished desk (not part of the test suite).
 *
 *   node --experimental-strip-types tools/heat-report.ts
 *
 * Runs the same auto-demo heat twice, once bare and once with the stationery, and prints lap times, contacts and
 * jumps, so the props and the lethal desk are tuned against measured race times rather than impressions (§7.3, §15).
 * Since M5 the cars are paced apart (the demo spread) so the numbers measure the *line* against the map, not
 * bot-versus-bot shoving; falls and off-screen outs are reported next to the stationery hits.
 */
import { CFG } from '../src/config.ts';
import { followTrackIntent, frameKeepScale } from '../src/sim/driverAssist.ts';
import { leaderOf } from '../src/sim/elimination.ts';
import { DESK_PROPS, type PropDef } from '../src/sim/props.ts';
import { createSim, stepSim, type SimState } from '../src/sim/state.ts';
import { baselineFrame } from '../src/sim/visibility.ts';

const DT = CFG.physics.dt;
const MAX_TIME = 180;
const PACE = [1.0, 0.96]; // the demo spread: enough spread to show gaps, not enough to squeeze through hairpins

interface HeatReport {
  label: string;
  /** cars that crossed the line, out of 2 */
  finished: number;
  raceOver: boolean;
  winner: number;
  time: number;
  laps: number;
  bestLap: number;
  lapTimes: number[];
  deskHits: number;
  propHits: number;
  carHits: number;
  falls: number;
  outOfViewOuts: number;
  jumps: number;
  stuckAt: string;
}

function runHeat(label: string, props: PropDef[]): HeatReport {
  const sim: SimState = createSim(2, 1, props);
  const lapTimes: number[] = [];
  let lastLapCount = 0;
  let lastLapStart = 0;

  for (let time = 0; time < MAX_TIME && !sim.raceOver; time += DT) {
    const leader = leaderOf(sim) ?? sim.cars[0]!;
    const intents = new Map(
      sim.cars.map((car, i) => [
        car.id,
        followTrackIntent(car, sim.track, { speedScale: frameKeepScale(car, leader, PACE[i] ?? 0.9) }),
      ]),
    );
    stepSim(sim, intents, DT, baselineFrame(leader.pos.x, leader.pos.z));

    const hero = sim.cars[0]!;
    if (hero.laps > lastLapCount) {
      lapTimes.push(hero.laps === 1 ? sim.time - lastLapStart : sim.time - lastLapStart);
      lastLapStart = sim.time;
      lastLapCount = hero.laps;
    }
  }

  const hero = sim.cars[0]!;
  const stalled = sim.cars.find((car) => !car.finishedAt && car.state === 'live' && car.speed < 0.2);
  return {
    label,
    finished: sim.cars.filter((car) => car.finishedAt).length,
    raceOver: sim.raceOver,
    winner: sim.winnerId,
    time: sim.time,
    laps: hero.laps,
    bestLap: hero.bestLap,
    lapTimes: lapTimes.map((t) => Math.round(t * 100) / 100),
    deskHits: sim.contacts,
    propHits: sim.propHits,
    carHits: sim.carHits,
    falls: sim.fellOff,
    outOfViewOuts: sim.cars.filter((car) => car.outReason === 'offscreen').length,
    jumps: sim.airJumps,
    stuckAt: stalled ? `car ${stalled.id} at x ${stalled.pos.x.toFixed(2)} z ${stalled.pos.z.toFixed(2)}` : 'none',
  } as HeatReport;
}

for (const heat of [runHeat('bare desk (no stationery)', []), runHeat('classroom table (M5 props)', DESK_PROPS)]) {
  console.info(JSON.stringify(heat, null, 2));
}
