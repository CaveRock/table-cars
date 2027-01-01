/**
 * Combat report: measures the M5 rules — car↔car shoving, edge falls, off-screen elimination and the catch-up
 * assist — against the live sim (not part of the test suite).
 *
 *   npm run lab -- tools/combat-report.ts
 *
 * Every number printed here is what GAME_SPEC §15 lists as M5 verification evidence, and §14 tunables are read
 * straight from src/config.ts so retuning is measurable without editing this file.
 */
import { CFG } from '../src/config.ts';
import { createCar, stepCar } from '../src/sim/car.ts';
import { resolveCarContacts } from '../src/sim/collision.ts';
import { followTrackIntent } from '../src/sim/driverAssist.ts';
import { leaderOf } from '../src/sim/elimination.ts';
import { DESK_PROPS } from '../src/sim/props.ts';
import { createSim, stepSim } from '../src/sim/state.ts';
import { baselineFrame } from '../src/sim/visibility.ts';

const DT = CFG.physics.dt;

function line(label: string, value: unknown): void {
  console.info(JSON.stringify({ [label]: value }));
}

// ---------------------------------------------------------------- 1. the shove (§8.5)
function shove(closing: number, shoveSpeedMulNote: string): void {
  const pusher = createCar(0, { x: 0.47, z: 0 }, Math.PI / 2); // facing east (+x), overlapping the victim
  pusher.vx = closing;
  const victim = createCar(1, { x: 0.5, z: 0 }, Math.PI / 2); // stationary ahead on the same line

  const [contact] = resolveCarContacts([pusher, victim], 0);
  line('shove', {
    closingSpeed: closing,
    contact: contact ? { hit: contact.hit, shoved: contact.shoved } : 'none',
    note: shoveSpeedMulNote,
    victimExitSpeed: Number(victim.vx.toFixed(3)),
    pusherExitSpeed: Number(pusher.vx.toFixed(3)),
    victimGainOverClosing: Number((victim.vx - closing).toFixed(3)), // > 0 only with the shove bonus
  });
}

shove(1.8, `closing above shoveSpeed ${CFG.collision.shoveSpeed}: bonus on the shoved car only`);
shove(1.0, `closing below shoveSpeed: plain restitution bounce, no bonus`);
shove(0.2, `closing below minContactSpeed ${CFG.desk.minContactSpeed}: separation only, no stun`);

// ---------------------------------------------------------------- 2. shoving a rival off the table (§8.5 × §8.6)
{
  const sim = createSim(2, 41);
  sim.props = []; // isolate the edge from the furniture
  const victim = sim.cars[1]!;
  const pusher = sim.cars[0]!;
  victim.pos = { x: CFG.desk.halfX - 0.1, z: 0 }; // parked just inside the east edge
  pusher.pos = { x: CFG.desk.halfX - 0.55, z: 0 };
  pusher.heading = Math.PI / 2; // east: a shove along +x goes straight out through that edge
  pusher.vx = 1.8; // flat out

  let contactAt = -1;
  let teetered = false;
  let fellAt = -1;
  for (let t = 0; t < 4 && sim.fellOff === 0; t += DT) {
    stepSim(sim, new Map(), DT, baselineFrame(pusher.pos.x, pusher.pos.z));
    if (contactAt < 0 && sim.carHits > 0) contactAt = sim.time;
    if (victim.teetering) teetered = true;
    if (fellAt < 0 && victim.state === 'out') fellAt = sim.time;
  }

  line('edgeShove', {
    contactAt: contactAt.toFixed(2),
    carHits: sim.carHits,
    // a flat-out shove crosses the teeter band in the same step it tips: 6 supports to falling in one contact
    teeterStageVisible: teetered,
    eliminatedAt: fellAt.toFixed(2),
    fallToEliminationSeconds: (fellAt - contactAt).toFixed(2),
    outReason: victim.outReason ?? 'none',
    fellOff: sim.fellOff,
    wreckSnappedToFloorY: victim.y.toFixed(3),
  });
}

// ---------------------------------------------------------------- 3. out-of-view elimination (§5.4)
{
  const sim = createSim(3, 42);
  sim.props = [];
  const leader = sim.cars[0]!;
  const lost = sim.cars[1]!;
  const third = sim.cars[2]!;
  // all cars stay ON the desk: the lost car at the far opposite corner leaves the race by clock, not by
  // falling. Three cars, because a two-car out would end the heat by walkover in the same step (§6.2).
  leader.pos = { x: -1.7, z: 1.15 };
  third.pos = { x: -1.55, z: 0.95 };
  lost.pos = { x: 1.7, z: -1.15 };

  let outAt = -1;
  for (let t = 0; t < 8 && outAt < 0; t += DT) {
    // fixed camera on the leader: a clean measurement of drain × grace, without frame recovery muddying it
    stepSim(sim, new Map(), DT, baselineFrame(leader.pos.x, leader.pos.z));
    if (lost.state === 'out') outAt = sim.time;
  }

  line('offscreenElimination', {
    grace: CFG.visibility.grace,
    eliminatedAt: outAt.toFixed(2),
    outReason: lost.outReason ?? 'none',
    fieldStillRacing: sim.cars.filter((car) => car.state === 'live').length,
    raceStillOn: !sim.raceOver,
    freezeAfterOut: (sim.oovFreezeUntil - sim.time).toFixed(2),
  });
}

// ---------------------------------------------------------------- 4. the assist end to end (§5.5)
{
  // two "human" cars — the fast one is the leader, the slow one is what the assist is for
  const sim = createSim(2, 43);
  sim.props = [];
  for (const car of sim.cars) car.human = true;
  const leader = sim.cars[0]!;
  const trailing = sim.cars[1]!;

  let engagedAt = -1;
  let peak = 0;
  const samples: { t: number; gap: number; assist: number }[] = [];
  for (let t = 0; t < 12 && !sim.raceOver; t += DT) {
    const intents = new Map([
      [leader.id, followTrackIntent(leader, sim.track, { speedScale: 1 })],
      [trailing.id, followTrackIntent(trailing, sim.track, { speedScale: 0.82 })],
    ]);
    stepSim(sim, intents, DT, baselineFrame(leader.pos.x, leader.pos.z));
    peak = Math.max(peak, trailing.assist);
    if (engagedAt < 0 && trailing.assist > 0.05) engagedAt = sim.time;
    if (Math.round(t / DT) % 60 === 0) {
      samples.push({
        t: Number(sim.time.toFixed(2)),
        gap: Number((leader.progress - trailing.progress).toFixed(2)),
        assist: Number(trailing.assist.toFixed(2)),
      });
    }
  }

  line('assistHeat', {
    engagedAt: engagedAt.toFixed(2),
    peakAssist: peak.toFixed(2),
    trailingFinished: trailing.state === 'finished' || trailing.state === 'live',
    trailingOutReason: trailing.outReason ?? 'none',
    samples,
  });
}

// ---------------------------------------------------------------- 5. a whole demo heat on the lethal desk
{
  const sim = createSim(2, 44, DESK_PROPS);
  const pace = [1.0, 0.96];
  for (let t = 0; t < CFG.race.timeCap && !sim.raceOver; t += DT) {
    const leader = leaderOf(sim) ?? sim.cars[0]!;
    const intents = new Map(sim.cars.map((car, i) => [car.id, followTrackIntent(car, sim.track, { speedScale: pace[i] ?? 0.9 })]));
    stepSim(sim, intents, DT, baselineFrame(leader.pos.x, leader.pos.z));
  }

  line('demoHeat', {
    raceOver: sim.raceOver,
    finished: sim.cars.filter((car) => car.state === 'finished').length,
    carHits: sim.carHits,
    propHits: sim.propHits,
    falls: sim.fellOff,
    offscreenOuts: sim.cars.filter((car) => car.outReason === 'offscreen').length,
    leaderChanges: sim.leaderChanges,
    bestLap: sim.cars.reduce((best, car) => Math.max(best, car.bestLap), 0).toFixed(2),
  });
}

// ---------------------------------------------------------------- 6. what full assist does to a car (§5.5)
{
  const flatOut = (assist: number): number => {
    const car = createCar(0, { x: 0, z: 0 }, 0);
    for (let t = 0; t < 3; t += DT) stepCar(car, { throttle: 1, brake: 0, steer: 0 }, DT, t, { gripMul: 1, airborne: false }, assist);
    return car.speed;
  };
  const plain = flatOut(0);
  const assisted = flatOut(1);
  line('assistEffect', {
    topSpeedUnassisted: plain.toFixed(3),
    topSpeedAssisted: assisted.toFixed(3),
    gain: `${(((assisted / plain - 1) * 100).toFixed(1))} %`,
    statedSpeedMul: CFG.assist.speedMul,
  });
}
