import { describe, expect, it } from 'vitest';
import { CFG } from '../src/config';
import { botIntent, createBotProfiles } from '../src/sim/bots';
import { leaderOf } from '../src/sim/elimination';
import type { SimEvent } from '../src/sim/events';
import { mulberry32 } from '../src/sim/rng';
import { createSim, stepSim, type SimState } from '../src/sim/state';
import { baselineFrame } from '../src/sim/visibility';
import { idleIntent, type CarState } from '../src/sim/types';

const DT = CFG.physics.dt;

function packFrame(sim: SimState) {
  const live = sim.cars.filter((car) => car.state === 'live');
  const x = live.reduce((n, car) => n + car.pos.x, 0) / Math.max(1, live.length);
  const z = live.reduce((n, car) => n + car.pos.z, 0) / Math.max(1, live.length);
  return baselineFrame(x, z);
}

/** Park a car with an explicit pose and velocity, so a test measures one rule and not the drive-up to it. */
function pose(car: CarState, x: number, z: number, heading: number, vx: number): void {
  car.pos = { x, z };
  car.heading = heading;
  car.vx = vx;
  car.vz = 0;
  car.speed = Math.abs(vx);
}

describe('sim event record (§11)', () => {
  it('events start empty and are cleared at the start of every step', () => {
    const sim = createSim(1, 1, [], {});
    expect(sim.events).toHaveLength(0);
    for (let t = 0; t < 0.5; t += DT) stepSim(sim, new Map(), DT, baselineFrame(0, 0));
    expect(sim.events).toHaveLength(0); // a quiet half second produces no cues
  });

  it('a shove records a carHit carrying the closing speed and the shove flag (§8.5)', () => {
    const sim = createSim(2, 3, [], { laps: 1 });
    const [pusher, victim] = sim.cars as [CarState, CarState];
    // lane 2 (z = −0.37, westbound): the pusher arrives at 1.8 m/s on a parked rival
    pose(pusher, 0.35, -0.37, -Math.PI / 2, -1.8);
    pose(victim, 0.2, -0.37, -Math.PI / 2, 0);

    let hit: SimEvent | null = null;
    for (let t = 0; t < 1 && !hit; t += DT) {
      stepSim(sim, new Map([[pusher.id, idleIntent()]]), DT, baselineFrame(0.28, -0.37));
      hit = sim.events.find((e) => e.type === 'carHit') ?? null;
    }

    expect(hit).not.toBeNull();
    if (hit?.type === 'carHit') {
      expect(hit.car).toBe(pusher.id);
      expect(hit.other).toBe(victim.id);
      expect(hit.speed).toBeGreaterThanOrEqual(CFG.collision.shoveSpeed); // 1.8 m/s closing is over the shove threshold
      expect(hit.shoved).toBe(true);
    }
  });

  it('a jump off the book ramp records a launch and the landing that follows it (§8.4)', () => {
    const sim = createSim(1, 7, undefined, { laps: 4 }); // the furnished desk
    const car = sim.cars[0]!;
    pose(car, -0.44, 0.31, Math.PI / 2, 1.8); // on the ramp, straight up it, fast enough to fly

    const seen = new Set<SimEvent['type']>();
    for (let t = 0; t < 1; t += DT) {
      stepSim(sim, new Map([[car.id, { throttle: 1, brake: 0, steer: 0 }]]), DT, baselineFrame(car.pos.x, car.pos.z));
      for (const event of sim.events) seen.add(event.type);
      if (seen.has('landing')) break;
    }
    expect(seen.has('launch')).toBe(true);
    expect(seen.has('landing')).toBe(true);
    expect(sim.airJumps).toBeGreaterThan(0);
  });

  it('the lethal desk records an elimination with reason `fell`; SAFE DESK records rescues instead (§7.6, §8.6)', () => {
    const run = (edgeMode: 'lethal' | 'safe'): { events: SimEvent[]; sim: SimState } => {
      const sim = createSim(1, 11, [], { laps: 4, edgeMode });
      const car = sim.cars[0]!;
      pose(car, 1.7, -0.37, Math.PI / 2, 1.2); // driving at the east edge from the interior straight
      const events: SimEvent[] = [];
      for (let t = 0; t < 1.5 && sim.cars[0]!.state === 'live'; t += DT) {
        stepSim(sim, new Map([[car.id, idleIntent()]]), DT, baselineFrame(1.7, -0.37));
        events.push(...sim.events);
      }
      return { events, sim };
    };

    const lethal = run('lethal');
    expect(lethal.sim.cars[0]!.state).toBe('out');
    expect(lethal.events.some((e) => e.type === 'eliminated' && e.reason === 'fell')).toBe(true);

    const safe = run('safe');
    expect(safe.sim.cars[0]!.state).toBe('live'); // SAFE mode never eliminates at an edge
    expect(safe.events.some((e) => e.type === 'rescue')).toBe(true);
    expect(safe.events.some((e) => e.type === 'eliminated')).toBe(false);
  });

  it('a full bot heat records the credited laps and the finishing order (§7.1, §6.2)', () => {
    const sim = createSim(4, 42, undefined, { laps: 4 });
    const profiles = createBotProfiles(4, mulberry32(42));
    const laps: SimEvent[] = [];
    const finishes: SimEvent[] = [];
    for (let t = 0; t < CFG.race.timeCap && !sim.raceOver; t += DT) {
      const leader = leaderOf(sim) ?? sim.cars[0]!;
      const intents = new Map(
        sim.cars.map((car) => [car.id, botIntent(car, profiles[car.id]!, sim.cars, sim.track, leader, undefined, sim.props)]),
      );
      stepSim(sim, intents, DT, packFrame(sim));
      for (const event of sim.events) {
        if (event.type === 'lap') laps.push(event);
        if (event.type === 'finished') finishes.push(event);
      }
    }

    expect(sim.raceOver).toBe(true);
    // every clean lap crossed the line and every finisher was recorded, with position 1 among them
    expect(laps.length).toBeGreaterThanOrEqual(4);
    expect(finishes.length).toBeGreaterThan(0);
    expect(finishes.some((e) => e.type === 'finished' && e.position === 1)).toBe(true);
    expect(laps.some((e) => e.type === 'lap' && e.best)).toBe(true); // someone set a best lap
  });

  it('the event record is deterministic: the same inputs produce the same cue sequence', () => {
    const record = (): string => {
      const sim = createSim(2, 3, [], { laps: 1 });
      const [pusher, victim] = sim.cars as [CarState, CarState];
      pose(pusher, 0.35, -0.37, -Math.PI / 2, -1.8);
      pose(victim, 0.2, -0.37, -Math.PI / 2, 0);
      const out: string[] = [];
      for (let t = 0; t < 1; t += DT) {
        stepSim(sim, new Map([[pusher.id, idleIntent()]]), DT, baselineFrame(0.28, -0.37));
        for (const event of sim.events) out.push(JSON.stringify(event));
      }
      return out.join('\n');
    };
    expect(record()).toBe(record());
  });
});
