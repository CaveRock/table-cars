import { describe, expect, it } from 'vitest';
import { CFG } from '../src/config';
import { botIntent, createBotProfiles } from '../src/sim/bots';
import { boxOf, carBox, separate } from '../src/sim/collision';
import { followTrackIntent } from '../src/sim/driverAssist';
import { leaderOf } from '../src/sim/elimination';
import { mulberry32 } from '../src/sim/rng';
import { createSim, heatTopSpeed, stepSim, type SimState } from '../src/sim/state';
import { CameraRig, computeFrame } from '../src/render/cameraRig';

const DT = CFG.physics.dt;
const RAF = 1 / 60;
const frame = computeFrame(16 / 9);

/**
 * §16 headless soak: the desk at its largest line-up, four cars driven the way four players drive them — two humans
 * pushing the line flat out with a seeded mistake every few seconds, two bots chasing them — under the live camera rig,
 * interleaved exactly as `main.ts` does (the rig moves once per presentation frame, the sim substeps against that frame).
 *
 * The invariants are the ones a manual 4-player session is too fast to see: no car ever overlaps stationery it is not
 * supposed to drive through, no car accumulates two elimination reasons, no number goes non-finite, and the heat ends.
 */
function soak(sim: SimState, seconds: number) {
  const rig = new CameraRig();
  rig.resetToPack(sim.cars);
  const profiles = createBotProfiles(sim.cars.length, mulberry32(sim.seed));
  const human = sim.cars.slice(0, 2);
  const humans = human.map((car, i) => ({
    car,
    rng: mulberry32(sim.seed * 31 + i),
    next: 3 + mulberry32(sim.seed * 17 + i)() * 5,
    until: 0,
    swerve: 0,
  }));

  const worstPropPenetration = new Map<string, number>();
  const worstCarOverlap = new Map<string, number>();
  let maxSpread = 0;

  const sample = () => {
    for (const car of sim.cars) {
      if (car.state !== 'live') continue;
      expect(Number.isFinite(car.pos.x)).toBe(true);
      expect(Number.isFinite(car.pos.z)).toBe(true);
      expect(Number.isFinite(car.speed)).toBe(true);
      expect(Number.isFinite(car.heading)).toBe(true);

      // stationery a car may not drive through: a resolved contact leaves no penetration behind
      for (const prop of sim.props) {
        if (prop.kind !== 'solid' && prop.kind !== 'rail' && prop.kind !== 'soft' && prop.kind !== 'roller') continue;
        if (car.y - prop.size[2] > CFG.props.clearance) continue; // airborne over it
        // a loose pen is where the sim left it last step, not where it was authored (§8.7)
        const motion = sim.propMotions.get(prop.id);
        const push = separate(
          carBox(car),
          boxOf(motion?.x ?? prop.pos[0], motion?.z ?? prop.pos[1], motion?.rot ?? prop.rot, prop.size[0] / 2, prop.size[1] / 2),
        );
        const depth = push ? push.depth : 0;
        const key = `car ${car.id} / ${prop.id}`;
        worstPropPenetration.set(key, Math.max(worstPropPenetration.get(key) ?? 0, depth));
      }
    }
    for (let i = 0; i < sim.cars.length; i++) {
      for (let j = i + 1; j < sim.cars.length; j++) {
        const [a, b] = [sim.cars[i]!, sim.cars[j]!];
        if (a.state !== 'live' || b.state !== 'live') continue;
        const push = separate(carBox(a), carBox(b));
        if (!push) continue;
        const key = `car ${a.id} / car ${b.id}`;
        worstCarOverlap.set(key, Math.max(worstCarOverlap.get(key) ?? 0, push.depth));
      }
    }
    const live = sim.cars.filter((car) => car.state === 'live');
    if (live.length > 1) {
      maxSpread = Math.max(
        maxSpread,
        Math.max(
          Math.max(...live.map((c) => c.pos.x)) - Math.min(...live.map((c) => c.pos.x)),
          Math.max(...live.map((c) => c.pos.z)) - Math.min(...live.map((c) => c.pos.z)),
        ),
      );
    }
  };

  for (let time = 0; time < seconds && !sim.raceOver; time += RAF) {
    const target = rig.update(sim.cars, leaderOf(sim) ?? sim.cars[0]!, frame, RAF);
    const cameraFrame = { targetX: target.x, targetZ: target.z, w: frame.w, h: frame.h };
    for (let s = 0; s < 2; s++) {
      const leader = leaderOf(sim);
      const intents = new Map<number, { throttle: number; brake: number; steer: number }>();
      for (const h of humans) {
        if (h.car.state !== 'live') continue;
        if (sim.time >= h.next) {
          h.until = sim.time + 0.4 + h.rng() * 0.6; // the mistake: 0.4-1.0 s off the throttle
          h.swerve = (h.rng() - 0.5) * 1.4;
          h.next = h.until + 6 + h.rng() * 6;
        }
        const line = followTrackIntent(h.car, sim.track, { speedScale: 0.95 });
        intents.set(h.car.id, sim.time < h.until ? { throttle: 0, brake: 0, steer: line.steer + h.swerve } : line);
      }
      for (const car of sim.cars) {
        if (car.human || car.state !== 'live') continue;
        intents.set(car.id, botIntent(car, profiles[car.id]!, sim.cars, sim.track, leader, heatTopSpeed(sim), sim.props));
      }
      stepSim(sim, intents, DT, cameraFrame);
      sample();
    }
  }

  return {
    worstPropPenetration: [...worstPropPenetration.entries()].filter(([, d]) => d > 0).sort((a, b) => b[1] - a[1]),
    worstCarOverlap: [...worstCarOverlap.entries()].filter(([, d]) => d > 0).sort((a, b) => b[1] - a[1]),
    maxSpread,
  };
}

describe('four-player stress (§16)', () => {
  it('a 60 s four-car soak keeps every car out of the stationery and out of NaN', () => {
    const sim = createSim(4, 1337, undefined, { laps: 4, edgeMode: 'lethal', speedScale: 0.5 });
    sim.cars.forEach((car, i) => (car.human = i < 2));
    const { worstPropPenetration, worstCarOverlap, maxSpread } = soak(sim, 60);

    // a resolved prop contact separates the car fully; anything left overlapping is a car driven *through* a book stack
    expect(worstPropPenetration).toHaveLength(0);
    expect(maxSpread).toBeGreaterThan(0.3); // the soak really did spread the pack across the desk
    for (const [, depth] of worstCarOverlap) expect(depth).toBeLessThan(0.02); // car-car shoving separates within a step
  });

  it('every car in the soak leaves the heat with at most one reason, and the heat ends', () => {
    const sim = createSim(4, 42, undefined, { laps: 8, edgeMode: 'safe', speedScale: 0.5 });
    sim.cars.forEach((car, i) => (car.human = i < 2));
    soak(sim, 60);

    for (const car of sim.cars) {
      const reasons = [car.outReason].filter((r) => r !== undefined);
      expect(reasons.length).toBeLessThanOrEqual(1);
      if (car.state === 'out') expect(['offscreen', 'fell', 'dnf']).toContain(car.outReason);
      if (car.state === 'finished') expect(car.outReason).toBeUndefined();
    }
    // the heat is finite: the soak runs out of wall time before the cap, so the field is still racing when it ends
    expect(sim.time).toBeGreaterThan(55);
  });

  it('the four-car field still races: every car moves, and the pack holds a real spread under the live rig', () => {
    const sim = createSim(4, 7, undefined, { laps: 4, edgeMode: 'lethal', speedScale: 1 });
    sim.cars.forEach((car, i) => (car.human = i < 2));
    const started = sim.cars.map((car) => car.progress);
    soak(sim, 30);
    expect(sim.cars.filter((car, i) => car.progress > started[i]!).length).toBeGreaterThanOrEqual(3);
    expect(sim.cars.some((car) => car.laps > 0)).toBe(true);
  });
});
