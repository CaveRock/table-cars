import { describe, expect, it } from 'vitest';
import { CFG } from '../src/config';
import { botIntent, createBotProfiles } from '../src/sim/bots';
import { leaderOf } from '../src/sim/elimination';
import { mulberry32 } from '../src/sim/rng';
import { createSim, heatTopSpeed, stepSim } from '../src/sim/state';
import { baselineFrame } from '../src/sim/visibility';
import { idleIntent, type CarState } from '../src/sim/types';

const DT = CFG.physics.dt;

/** The pack-centred frame the live camera produces — what the bots' frame-keeping rule reads (§5.3, §9). */
function packFrame(sim: ReturnType<typeof createSim>) {
  const live = sim.cars.filter((car) => car.state === 'live');
  const x = live.reduce((n, car) => n + car.pos.x, 0) / Math.max(1, live.length);
  const z = live.reduce((n, car) => n + car.pos.z, 0) / Math.max(1, live.length);
  return baselineFrame(x, z);
}

describe('bots (§9)', () => {
  it('four Standard bots run a full 4-lap heat on the furnished lethal desk to a finish', () => {
    const sim = createSim(4, 42, undefined, { laps: 4 });
    const profiles = createBotProfiles(4, mulberry32(42));
    let t = 0;
    while (t < CFG.race.timeCap && !sim.raceOver) {
      const leader = leaderOf(sim) ?? sim.cars[0]!;
      const intents = new Map(
        sim.cars.map((car) => [car.id, botIntent(car, profiles[car.id]!, sim.cars, sim.track, leader, undefined, sim.props)]),
      );
      stepSim(sim, intents, DT, packFrame(sim));
      t += DT;
    }

    expect(sim.raceOver).toBe(true);
    expect(sim.winnerId).toBeGreaterThanOrEqual(0);
    expect(sim.cars.filter((car) => car.state === 'finished').length).toBeGreaterThan(0);
    expect(sim.fellOff).toBe(0); // the anti-edge rule holds: nobody drove off the table
    expect(sim.cars.filter((car) => car.outReason === 'offscreen')).toHaveLength(0); // frame-keeping held the pack on screen (§9)
    expect(sim.cars.every((car) => Number.isFinite(car.pos.x) && Number.isFinite(car.pos.z) && Number.isFinite(car.speed))).toBe(true);
  });

  it('the shipped default dial (50 %) runs a clean 4-bot heat: every bot finishes, none is left out of frame (§9 × §12)', () => {
    // the M7 tuning pass found this heat with a bot pinned against the near pen rail: the straight reverse drove it back
    // into the same pocket, and the grace ran out while it oscillated. The blocked aim and the steered reverse are what
    // make the default dial clean, so the guard is on the default dial.
    const sim = createSim(4, 1337, undefined, { laps: 4, speedScale: 0.5 });
    const profiles = createBotProfiles(4, mulberry32(1337));
    let t = 0;
    const budget = CFG.race.timeCap / 0.5 + 30;
    while (t < budget && !sim.raceOver) {
      const leader = leaderOf(sim) ?? sim.cars[0]!;
      const intents = new Map(
        sim.cars.map((car) => [car.id, botIntent(car, profiles[car.id]!, sim.cars, sim.track, leader, heatTopSpeed(sim), sim.props)]),
      );
      stepSim(sim, intents, DT, packFrame(sim));
      t += DT;
    }
    expect(sim.raceOver).toBe(true);
    expect(sim.cars.filter((car) => car.state === 'finished').length).toBe(4);
    expect(sim.fellOff).toBe(0);
    expect(sim.cars.filter((car) => car.outReason === 'offscreen')).toHaveLength(0);
  });

  it('bot pace stays under the bot cap: never faster than `bot.paceScale` on the straights (§9)', () => {
    const sim = createSim(1, 5, [], { laps: 8 });
    const profiles = createBotProfiles(1, mulberry32(5));
    let top = 0;
    for (let t = 0; t < 20; t += DT) {
      const car = sim.cars[0]!;
      stepSim(sim, new Map([[car.id, botIntent(car, profiles[0]!, sim.cars, sim.track, undefined, undefined, sim.props)]]), DT, baselineFrame(car.pos.x, car.pos.z));
      top = Math.max(top, car.speed);
    }
    expect(top).toBeLessThan(CFG.car.topSpeed * CFG.bots.paceScale * 1.05);
    expect(top).toBeGreaterThan(1); // and it actually drives
  });

  it('awareness: a bot steers around a rival parked on its line instead of ramming it (§9)', () => {
    const sim = createSim(2, 9, [], { laps: 8 });
    const profiles = createBotProfiles(2, mulberry32(9));
    const [bot, rival] = sim.cars as [CarState, CarState];

    // the interior straight west (lane 2, z = −0.37, westbound): the bot behind, the rival stopped dead on the centreline
    for (const [car, x] of [[bot, 0.9], [rival, 0.15]] as const) {
      car.pos = { x, z: -0.37 };
      car.heading = -Math.PI / 2;
      const s = sim.track.samples.findIndex((sample) => Math.hypot(sample.x - car.pos.x, sample.z - car.pos.z) < 0.2);
      car.trackIndex = s >= 0 ? s : car.trackIndex;
      car.trackS = s >= 0 ? sim.track.samples[s]!.s : car.trackS;
      car.progress = car.trackS;
    }

    for (let t = 0; t < 6; t += DT) {
      const intents = new Map<number, ReturnType<typeof botIntent>>([
        [bot.id, botIntent(bot, profiles[0]!, sim.cars, sim.track, undefined, undefined, sim.props)],
        [rival.id, idleIntent()],
      ]);
      stepSim(sim, intents, DT, baselineFrame(bot.pos.x, bot.pos.z));
    }

    expect(sim.carHits).toBe(0); // the contact never happened
    expect(bot.progress).toBeGreaterThan(rival.progress + 0.3); // and the bot got past it
    expect(bot.state).toBe('live');
  });

  it('the anti-edge rule: a bot brakes rather than accelerating into an open desk edge (§9)', () => {
    const sim = createSim(1, 4, [], { laps: 8 });
    const profiles = createBotProfiles(1, mulberry32(4));
    const car = sim.cars[0]!;
    car.pos = { x: CFG.desk.halfX - 0.3, z: 0 }; // 0.30 m from the east edge
    car.heading = Math.PI / 2; // straight at it
    car.vx = 1.2;
    car.speed = 1.2;

    const intent = botIntent(car, profiles[0]!, sim.cars, sim.track, undefined, undefined, sim.props);
    expect(intent.throttle).toBe(0);
    expect(intent.brake).toBeGreaterThan(0);
    expect(Math.abs(intent.steer)).toBeGreaterThan(0.3); // and it turns back toward the desk

    // driving *along* the same edge is not an emergency: the bot keeps its throttle there
    const along = sim.cars[0]!;
    along.heading = 0; // north, parallel to the edge
    const calm = botIntent(along, profiles[0]!, sim.cars, sim.track, undefined, undefined, sim.props);
    expect(calm.throttle).toBeGreaterThan(0);
  });

  it('bots are slotted from the lowest free slot and get no assist (§5.5, §9)', () => {
    const sim = createSim(4, 3, [], { laps: 8 });
    const profiles = createBotProfiles(4, mulberry32(3));
    const [human, ...rest] = sim.cars as [CarState, ...CarState[]];
    human.human = true;
    for (const car of rest) car.human = false;
    human.progress = 4; // human leads; everyone else trails by metres
    rest.forEach((car, i) => (car.progress = 3 - i));
    rest.forEach((car) => {
      car.oov = 0;
      car.onScreen = true;
    });

    for (let t = 0; t < 8; t += DT) {
      const intents = new Map<number, ReturnType<typeof botIntent>>(
        sim.cars.map((car) => [car.id, botIntent(car, profiles[car.id]!, sim.cars, sim.track, human, undefined, sim.props)]),
      );
      stepSim(sim, intents, DT, baselineFrame(human.pos.x, human.pos.z));
    }

    // the assist target function (§5.5) refuses them: the driver layer's frame-keeping is their equivalent
    expect(sim.cars.filter((car) => !car.human).every((car) => car.assist === 0)).toBe(true);
  });
});
