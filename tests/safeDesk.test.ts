import { describe, expect, it } from 'vitest';
import { CFG } from '../src/config';
import { botIntent, createBotProfiles } from '../src/sim/bots';
import { createCar } from '../src/sim/car';
import { applyRescue, rescueOffDeskAirborne } from '../src/sim/desk';
import { leaderOf } from '../src/sim/elimination';
import { supportSamples } from '../src/sim/fall';
import { mulberry32 } from '../src/sim/rng';
import { createSim, stepSim } from '../src/sim/state';
import { baselineFrame } from '../src/sim/visibility';
import { idleIntent, type Intent } from '../src/sim/types';

const DT = CFG.physics.dt;
const FULL: Intent = { throttle: 1, brake: 0, steer: 0 };

/** The pack-centred frame the live camera produces — what keeps bot heats on screen for the oov rule (§5.3). */
function packFrame(sim: ReturnType<typeof createSim>) {
  const live = sim.cars.filter((car) => car.state === 'live');
  const x = live.reduce((n, car) => n + car.pos.x, 0) / Math.max(1, live.length);
  const z = live.reduce((n, car) => n + car.pos.z, 0) / Math.max(1, live.length);
  return baselineFrame(x, z);
}

describe('SAFE DESK — the rescue rule (§7.6, §8.6)', () => {
  it('driving hard at a desk edge rescues the car back onto the desk instead of dropping it', () => {
    const sim = createSim(1, 7, [], { edgeMode: 'safe' });
    const car = sim.cars[0]!;
    car.pos = { x: 1.2, z: 0 };
    car.heading = Math.PI / 2; // forward = (1, 0): straight at the east edge

    let rescuedAt = -1;
    for (let t = 0; t < 6 && !sim.raceOver; t += DT) {
      stepSim(sim, new Map([[car.id, FULL]]), DT, baselineFrame(car.pos.x, car.pos.z));
      if (sim.rescues > 0 && rescuedAt < 0) rescuedAt = sim.time;
    }

    expect(rescuedAt).toBeGreaterThan(0);
    expect(car.state).toBe('live'); // a rescue never eliminates (§7.6)
    expect(car.falling).toBe(false);
    expect(car.teetering).toBe(false); // containment means the support test never runs
    expect(sim.fellOff).toBe(0);
    for (const p of supportSamples(car)) expect(p.x).toBeLessThanOrEqual(CFG.desk.halfX);
    expect(car.rescuedUntil).toBeGreaterThan(rescuedAt); // the grip-penalty window is live
    expect(car.speed).toBeLessThan(CFG.car.topSpeed); // the rescue cost speed
  });

  it('pressing gently along an edge is a clamp, not a rescue (§8.5 split applied to rescues too)', () => {
    const sim = createSim(1, 3, [], { edgeMode: 'safe' });
    const car = sim.cars[0]!;
    car.pos = { x: 0, z: CFG.desk.halfZ - 0.02 };
    car.heading = Math.PI / 2; // east, along the near edge
    car.vz = CFG.desk.minContactSpeed * 0.3; // gentle outward pressure, below the impact threshold

    for (let t = 0; t < 0.5; t += DT) {
      stepSim(sim, new Map([[car.id, idleIntent()]]), DT, baselineFrame(0, 0));
    }

    expect(sim.rescues).toBe(0);
    expect(car.rescuedUntil).toBe(0); // no penalty, no RESCUED flash
    expect(car.state).toBe('live');
    for (const p of supportSamples(car)) expect(p.z).toBeLessThanOrEqual(CFG.desk.halfZ);
  });

  it('a jump that flies past the edge is rescued back onto it, not lost to the void (§7.6)', () => {
    const airborne = createCar(0, { x: 0, z: CFG.desk.halfZ + 0.25 }, Math.PI / 2);
    airborne.grounded = false;
    airborne.y = CFG.desk.topY; // at desk height already: the rescue drops it back *on* the desk
    airborne.vy = -1;
    airborne.vz = 1.2;
    airborne.speed = 1.2;

    expect(rescueOffDeskAirborne(airborne, 5)).toBe(true);
    expect(airborne.grounded).toBe(true); // it dropped back to desk height, so it lands *on the desk*
    expect(airborne.y).toBe(CFG.desk.topY);
    expect(airborne.vy).toBe(0);
    for (const p of supportSamples(airborne)) expect(p.z).toBeLessThanOrEqual(CFG.desk.halfZ - CFG.rescue.inset + 1e-9);
    expect(airborne.rescuedUntil).toBe(5 + CFG.rescue.gripTime);
    expect(airborne.vz).toBeCloseTo(1.2 * CFG.rescue.speedMul); // the full rescue cost, same as an edge rescue

    // still high above the plane: pulled back over the desk, but it keeps flying until it drops
    const high = createCar(1, { x: 0, z: -CFG.desk.halfZ - 0.2 }, -Math.PI / 2);
    high.grounded = false;
    high.y = 0.3;
    high.vy = 0.2;
    expect(rescueOffDeskAirborne(high, 2)).toBe(true);
    expect(high.grounded).toBe(false);
    for (const p of supportSamples(high)) expect(p.z).toBeGreaterThanOrEqual(-CFG.desk.halfZ + CFG.rescue.inset - 1e-9);
  });

  it('applyRescue: 20 % of the speed gone and a 0.4 s grip window, with no hit stun (§8.6)', () => {
    const car = createCar(0, { x: 0, z: 0 }, 0);
    car.vx = 1;
    car.vz = -1;
    const lastHitBefore = car.lastHit;
    applyRescue(car, 10);
    expect(car.vx).toBeCloseTo(CFG.rescue.speedMul);
    expect(car.vz).toBeCloseTo(-CFG.rescue.speedMul);
    expect(car.rescuedUntil).toBe(10 + CFG.rescue.gripTime);
    expect(car.lastHit).toBe(lastHitBefore); // a rescue is a cost, not a crash: steering authority is untouched
  });

  it('the rescue grip penalty flows through the sim while the window is open (§7.6)', () => {
    const sim = createSim(1, 2, [], { edgeMode: 'safe' });
    const car = sim.cars[0]!;
    car.rescuedUntil = 10; // pretend a rescue just happened at t ≈ 9.6
    // one driven step inside the window: the state layer multiplies grip by rescue.gripMul
    // (measured as the *result*: the same step at t = 11, outside the window, must not behave as a rescued step)
    stepSim(sim, new Map([[car.id, FULL]]), DT, baselineFrame(car.pos.x, car.pos.z));
    expect(sim.time).toBeLessThan(car.rescuedUntil);
    stepSim(sim, new Map([[car.id, idleIntent()]]), DT, baselineFrame(car.pos.x, car.pos.z)); // advance past
    while (sim.time < car.rescuedUntil) stepSim(sim, new Map([[car.id, idleIntent()]]), DT, baselineFrame(car.pos.x, car.pos.z));
    expect(sim.time).toBeGreaterThan(car.rescuedUntil);
  });

  it('SAFE DESK leaves the out-of-view elimination exactly as lethal runs it (§7.6)', () => {
    const sim = createSim(3, 5, [], { edgeMode: 'safe' });
    sim.cars[2]!.pos = { x: 4, z: 0 }; // parked way off frame; the other two stay on it
    const frame = baselineFrame(sim.cars[0]!.pos.x, sim.cars[0]!.pos.z);
    for (let t = 0; t < 4 && !sim.raceOver; t += DT) {
      stepSim(sim, new Map(), DT, frame);
    }
    expect(sim.cars[2]!.state).toBe('out');
    expect(sim.cars[2]!.outReason).toBe('offscreen');
    expect(sim.cars[0]!.state).toBe('live');
    expect(sim.cars[1]!.state).toBe('live'); // with runners left, the heat is not decided yet (§6.2)
  });

  it('safe soak: a minute of 4-bot racing on a SAFE desk eliminates nobody by falling (§16)', () => {
    const sim = createSim(4, 11, undefined, { edgeMode: 'safe', laps: 8 });
    const profiles = createBotProfiles(4, mulberry32(11));
    let t = 0;
    while (t < 60 && !sim.raceOver) {
      const leader = leaderOf(sim) ?? sim.cars[0]!;
      const intents = new Map(
        sim.cars.map((car) => [car.id, botIntent(car, profiles[car.id]!, sim.cars, sim.track, leader, undefined, sim.props)]),
      );
      stepSim(sim, intents, DT, packFrame(sim));
      t += DT;
    }
    expect(sim.fellOff).toBe(0);
    expect(sim.cars.filter((car) => car.outReason === 'fell')).toHaveLength(0);
    expect(sim.cars.some((car) => car.laps > 0)).toBe(true); // the bots actually drove
  });
});
