import { describe, expect, it } from 'vitest';
import { CFG } from '../src/config';
import { carCorners, createCar, stepCar } from '../src/sim/car';
import { resolveDeskEdges } from '../src/sim/desk';
import { bestByProgress, gapToLeader, leaderOf, updateLeadership } from '../src/sim/elimination';
import { createSim, stepSim } from '../src/sim/state';
import { baselineFrame } from '../src/sim/visibility';
import type { Intent } from '../src/sim/types';

const DT = CFG.physics.dt;
const FULL: Intent = { throttle: 1, brake: 0, steer: 0 };
const COAST: Intent = { throttle: 0, brake: 0, steer: 0 };

function run(car: ReturnType<typeof createCar>, intent: Intent, seconds: number): void {
  for (let t = 0; t < seconds; t += DT) stepCar(car, intent, DT, t);
}

describe('car dynamics (§8.3)', () => {
  it('accelerates monotonically and clamps at top speed', () => {
    const car = createCar(0, { x: 0, z: 0 });
    let previous = 0;
    for (let t = 0; t < 3; t += DT) {
      stepCar(car, FULL, DT, t);
      expect(car.vLong).toBeGreaterThanOrEqual(previous - 1e-6);
      previous = car.vLong;
    }
    expect(car.vLong).toBeCloseTo(CFG.car.topSpeed, 2);
    expect(car.vLong).toBeLessThanOrEqual(CFG.car.topSpeed + 1e-9);
  });

  it('brakes to a stop, then reverses, clamped at maxReverse', () => {
    const car = createCar(0, { x: 0, z: 0 });
    run(car, FULL, 1);
    const forwardSpeed = car.vLong;
    expect(forwardSpeed).toBeGreaterThan(1);

    const backwards: Intent = { throttle: 0, brake: 1, steer: 0 };
    run(car, backwards, 3);
    expect(car.vLong).toBeLessThan(0);
    expect(car.vLong).toBeGreaterThanOrEqual(-CFG.car.maxReverse - 1e-9);
  });

  it('coasts down to a standstill under drag', () => {
    const car = createCar(0, { x: 0, z: 0 });
    run(car, FULL, 2);
    run(car, COAST, 8);
    expect(Math.abs(car.vLong)).toBeLessThan(0.05);
  });

  it('has almost no steering authority at a standstill', () => {
    const car = createCar(0, { x: 0, z: 0 });
    const hardTurn: Intent = { throttle: 0, brake: 0, steer: 1 };
    run(car, hardTurn, 1);
    expect(Math.abs(car.heading)).toBeLessThan(0.05);
  });

  it('produces lateral slide when a fast car is turned hard, and drifts rather than teleporting', () => {
    const car = createCar(0, { x: 0, z: 0 });
    run(car, FULL, 1.5);
    const headingBefore = car.heading;

    const coastTurn: Intent = { throttle: 0, brake: 0, steer: 1 };
    for (let t = 0; t < 0.4; t += DT) stepCar(car, coastTurn, DT, 1.5 + t);

    expect(Math.abs(car.vLat)).toBeGreaterThan(0.05); // the car is sliding sideways
    expect(car.sliding).toBeGreaterThan(0); // and beyond the grip limit
    expect(Math.abs(car.heading - headingBefore)).toBeGreaterThan(0.1);
    expect(car.vLong).toBeGreaterThan(0.1); // still pointing along most of its momentum
  });

  it('scrubs speed while sliding, and never lets a slide exceed top speed', () => {
    const coast = createCar(0, { x: 0, z: 0 });
    run(coast, FULL, 2);
    const before = coast.speed;
    run(coast, { throttle: 0, brake: 0, steer: 1 }, 1);
    expect(coast.speed).toBeLessThan(before);

    const push = createCar(0, { x: 0, z: 0 });
    run(push, { throttle: 1, brake: 0, steer: 1 }, 4);
    expect(push.speed).toBeLessThanOrEqual(CFG.car.topSpeed + 1e-6);
  });

  it('keeps the car pointing roughly along its velocity once the slide decays', () => {
    const car = createCar(0, { x: 0, z: 0 });
    run(car, FULL, 1.5);
    run(car, { throttle: 1, brake: 0, steer: 1 }, 0.3);
    run(car, { throttle: 1, brake: 0, steer: 0 }, 1.5);
    expect(Math.abs(car.vLat)).toBeLessThan(0.03);
  });
});

describe('desk containment — walls mode (§8.5)', () => {
  // 'walls' is no longer a game mode (M5 made the edges lethal, §8.6); the containment rules stay under test
  // because walls remain the harness the impact/scrape split is verified against.
  it('never lets a car leave the desk, even driving straight into an edge', () => {
    const car = createCar(0, { x: 0, z: 0 }, 0);
    car.vz = -2; // heading north, flat out, at the far edge

    let sawHit = false;
    for (let t = 0; t < 1; t += DT) {
      car.pos.x += car.vx * DT;
      car.pos.z += car.vz * DT;
      sawHit = resolveDeskEdges(car, t, 'walls').hit || sawHit;
      for (const corner of carCorners(car)) {
        expect(corner.x).toBeLessThanOrEqual(CFG.desk.halfX + 1e-6);
        expect(corner.x).toBeGreaterThanOrEqual(-CFG.desk.halfX - 1e-6);
        expect(corner.z).toBeLessThanOrEqual(CFG.desk.halfZ + 1e-6);
        expect(corner.z).toBeGreaterThanOrEqual(-CFG.desk.halfZ - 1e-6);
      }
      expect(Number.isFinite(car.pos.x) && Number.isFinite(car.pos.z)).toBe(true);
    }
    expect(sawHit).toBe(true);
    expect(Math.abs(car.vz)).toBeGreaterThan(0.5); // it bounced off the bumper rather than being stopped dead
  });

  it('bounces, timestamp-stamps and hit-stuns a car that hits a desk edge (§8.5)', () => {
    const car = createCar(0, { x: 0.2, z: CFG.desk.halfZ - 0.02 }, Math.PI); // corners already past the near edge
    car.vx = 1.0;
    car.vz = 1.5; // real closing speed into the edge

    const contact = resolveDeskEdges(car, 7, 'walls');
    expect(contact.hit).toBe(true);
    expect(car.vz).toBeLessThan(0); // sent back onto the desk
    expect(car.vx).toBeCloseTo(1.0 * CFG.desk.edgeSpeedKeep, 6); // and the whole speed scrubbed by edgeSpeedKeep
    expect(car.lastHit).toBe(7); // and the stun window is timestamped
  });

  it('counts a slow run along an edge as a scrape, and only a real impact as a hit (§8.5)', () => {
    const car = createCar(0, { x: 0, z: CFG.desk.halfZ - 0.02 }, Math.PI / 2); // pressed against the near edge

    // running along it: the normal velocity is killed, but nothing bounces and nothing is stunned
    car.vx = 1.5;
    car.vz = CFG.desk.minContactSpeed * 0.5;
    const untouched = car.lastHit;
    const scrape = resolveDeskEdges(car, 5, 'walls');
    expect(scrape.scraped).toBe(true);
    expect(scrape.hit).toBe(false);
    expect(car.vz).toBe(0);
    expect(car.vx).toBeCloseTo(1.5, 6);
    expect(car.lastHit).toBe(untouched);
    expect(car.pos.z).toBeLessThanOrEqual(CFG.desk.halfZ - CFG.desk.carHalfWidth + 1e-9);

    // arriving with real closing speed: bounce, speed loss, and the hit is timestamped for hit stun
    car.pos.z = CFG.desk.halfZ - 0.02; // back against the edge again
    car.vx = 0.4;
    car.vz = 1.2;
    const impact = resolveDeskEdges(car, 7, 'walls');
    expect(impact.hit).toBe(true);
    expect(car.vz).toBeLessThan(0);
    expect(car.vx).toBeCloseTo(0.4 * CFG.desk.edgeSpeedKeep, 6);
    expect(car.lastHit).toBe(7);
  });

  it('lethal mode — the function the desk layer exposes — contains nobody (§8.6)', () => {
    const car = createCar(0, { x: 0, z: CFG.desk.halfZ - 0.01 }, Math.PI / 2);
    car.vz = 2; // straight at the edge with real speed: walls would bounce it, lethal lets it go
    const contact = resolveDeskEdges(car, 1, 'lethal');
    expect(contact).toEqual({ hit: false, scraped: false, rescued: false, fell: false, teetering: false });
    expect(car.vz).toBe(2); // untouched: sim/fall.ts owns the edge from here
  });
});

describe('sim state', () => {
  it('is deterministic for identical inputs', () => {
    const intents = new Map<number, Intent>([[0, { throttle: 1, brake: 0, steer: 0.5 }]]);
    const a = createSim(1, 42);
    const b = createSim(1, 42);
    for (let t = 0; t < 15; t += DT) {
      stepSim(a, intents, DT, baselineFrame());
      stepSim(b, intents, DT, baselineFrame());
    }
    expect(a.time).toBeCloseTo(b.time, 10);
    expect(a.cars[0]?.pos.x).toBeCloseTo(b.cars[0]?.pos.x ?? NaN, 10);
    expect(a.cars[0]?.pos.z).toBeCloseTo(b.cars[0]?.pos.z ?? NaN, 10);
    expect(a.cars[0]?.heading).toBeCloseTo(b.cars[0]?.heading ?? NaN, 10);
    expect(a.contacts).toBe(b.contacts);
  });

  it('holds the camera leader until a challenger has clearly led for long enough (§5.2)', () => {
    const state = createSim(2, 3);
    const first = state.cars[0];
    const second = state.cars[1];
    if (!first || !second) throw new Error('needs two cars');

    const hold = (lead: number, seconds: number): void => {
      first.progress = 10;
      second.progress = 10 + lead;
      for (let t = 0; t < seconds; t += DT) {
        state.time += DT;
        updateLeadership(state);
      }
    };

    // a lead smaller than the hysteresis gap never moves the camera
    hold(CFG.camera.leaderHysteresisGap * 0.5, 2);
    expect(leaderOf(state)?.id).toBe(0);

    // a clear lead held for longer than the hysteresis time does
    hold(CFG.camera.leaderHysteresisGap * 3, 2);
    expect(leaderOf(state)?.id).toBe(1);
    expect(state.leaderChanges).toBeGreaterThan(0);

    // and an eliminated leader hands over instantly (§6.2)
    if (state.cars[1]) state.cars[1].state = 'out';
    updateLeadership(state);
    expect(leaderOf(state)?.id).toBe(0);
  });

  it('measures the standings against the car in front, not the camera leader (§6.2)', () => {
    const state = createSim(2, 5);
    const first = state.cars[0];
    const second = state.cars[1];
    if (!first || !second) throw new Error('needs two cars');

    // a lead inside the hysteresis gap: the camera keeps its leader, the standings move anyway
    first.progress = 4;
    second.progress = 4 + CFG.camera.leaderHysteresisGap * 0.5;
    state.time += 1;
    updateLeadership(state);

    expect(leaderOf(state)?.id).toBe(0);
    expect(bestByProgress(state.cars)?.id).toBe(1);
    expect(gapToLeader(first, bestByProgress(state.cars))).toBeCloseTo(
      CFG.camera.leaderHysteresisGap * 0.5,
      6,
    );
  });
});
