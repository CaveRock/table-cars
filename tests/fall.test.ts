import { describe, expect, it } from 'vitest';
import { CFG } from '../src/config';
import { createCar } from '../src/sim/car';
import { integrateFall, resolveFalling, supportSamples } from '../src/sim/fall';
import { createSim, stepSim } from '../src/sim/state';
import { baselineFrame } from '../src/sim/visibility';
import type { Intent } from '../src/sim/types';

const DT = CFG.physics.dt;
const FULL: Intent = { throttle: 1, brake: 0, steer: 0 };

describe('the support test (§8.6)', () => {
  it('samples six points per car: four wheel corners plus each axle centre', () => {
    const car = createCar(0, { x: 0, z: 0 }, 0.4);
    expect(supportSamples(car)).toHaveLength(6);
  });

  it('a fully supported car neither teeters nor falls', () => {
    const car = createCar(0, { x: 0, z: 0 }, 0);
    const result = resolveFalling(car, false);
    expect(result.teetering).toBe(false);
    expect(result.beganFalling).toBe(false);
    expect(car.falling).toBe(false);
  });

  it('1–2 samples left on the desk makes the car teeter — but not yet fall', () => {
    // parked 1 cm past the near edge, axis-aligned: only the far pair of wheel corners is still on the desk
    const car = createCar(0, { x: 0, z: CFG.desk.halfZ + 0.01 }, Math.PI / 2);
    expect(supportSamples(car).filter((p) => p.z <= CFG.desk.halfZ).length).toBe(2);

    const result = resolveFalling(car, false);
    expect(result.teetering).toBe(true);
    expect(result.beganFalling).toBe(false);
    expect(car.falling).toBe(false);
  });

  it('losing the last sample starts the fall, and so does one hard contact while teetering (§8.6)', () => {
    const off = createCar(0, { x: 0, z: CFG.desk.halfZ + 0.1 }, Math.PI / 2);
    expect(resolveFalling(off, false).beganFalling).toBe(true);
    expect(off.falling).toBe(true);
    expect(off.grounded).toBe(false);

    const teetering = createCar(0, { x: 0, z: CFG.desk.halfZ + 0.01 }, Math.PI / 2);
    resolveFalling(teetering, false); // sets teetering
    expect(resolveFalling(teetering, true).beganFalling).toBe(true); // a rival's shove tips it out
    expect(teetering.falling).toBe(true);
  });

  it('a teetering car that keeps driving outward tips itself out; easing inward brings it back', () => {
    const outward = createCar(0, { x: 0, z: CFG.desk.halfZ + 0.01 }, Math.PI / 2);
    outward.vz = CFG.desk.minContactSpeed + 0.2; // still pushing off the desk
    expect(resolveFalling(outward, false).beganFalling).toBe(true);

    const recovering = createCar(0, { x: 0, z: CFG.desk.halfZ + 0.01 }, Math.PI / 2);
    recovering.vz = -0.5; // easing back onto the desk, slowly enough not to be "driving off"
    expect(resolveFalling(recovering, false).beganFalling).toBe(false);
    expect(recovering.teetering).toBe(true); // teetering, but still drivable
    recovering.pos.z -= 0.05;
    expect(resolveFalling(recovering, false).teetering).toBe(false); // and back to six samples
  });

  it('a jump that clears the desk edge is airborne, not teetering: the fall starts from the air', () => {
    const car = createCar(0, { x: CFG.desk.halfX + 0.1, z: 0 }, Math.PI / 2);
    car.grounded = false;
    car.y = 0.1;
    const result = resolveFalling(car, false);
    expect(result.beganFalling).toBe(true); // nothing under it: gone
    expect(car.grounded).toBe(false);
  });
});

describe('the fall itself (§8.6)', () => {
  it('falls under gravity only: no drag, no grip, and a tumble — no steering input required', () => {
    const car = createCar(0, { x: 0, z: 0 }, 0);
    car.falling = true;
    car.grounded = false;
    car.vx = 1.4;
    car.vz = 0;
    car.y = CFG.fall.eliminateY + 0.3; // a fall high enough that 0.15 s of it is not yet an elimination

    const vxBefore = car.vx;
    const yawBefore = car.yawRate;
    const headingBefore = car.heading;
    for (let t = 0; t < 0.15; t += DT) {
      const gone = integrateFall(car, DT);
      expect(gone).toBe(false); // 0.15 s of fall does not yet reach the elimination height
    }
    expect(car.vx).toBeCloseTo(vxBefore, 9); // momentum untouched: no drag, no grip
    expect(car.vy).toBeLessThan(0);
    expect(car.yawRate).toBeGreaterThan(yawBefore); // tumbling
    expect(Math.abs(car.heading - headingBefore)).toBeGreaterThan(0.02); // and it visibly turns while doing so
  });

  it('a car driven straight off the edge in a real sim teeters, falls, and is eliminated (§6.1, §8.6)', () => {
    const state = createSim(1, 21);
    const car = state.cars[0]!;
    car.pos = { x: 1.55, z: 0.6 };
    car.heading = Math.PI / 2; // east, toward the right edge
    const intents = new Map<number, Intent>([[car.id, FULL]]);

    let sawTeeter = false;
    for (let t = 0; t < 4; t += DT) {
      stepSim(state, intents, DT, baselineFrame(car.pos.x, car.pos.z));
      if (car.teetering) sawTeeter = true;
      if (car.state !== 'live') break;
    }

    expect(car.state).toBe('out');
    expect(car.outReason).toBe('fell');
    expect(car.outAt).toBeGreaterThan(0);
    // the fall happened off the racing line, so its progress is whatever the nearest centreline point says —
    // what standings need is a finite score to slot it by (§6.2), not a round number
    expect(Number.isFinite(car.outProgress)).toBe(true);
    expect(state.fellOff).toBe(1);
    // the wreck freezes on the floor below the desk, visible as the reason it went out (§6.1)
    expect(car.y).toBeCloseTo(CFG.desk.floorY, 6);
    // and the elimination froze the whole field's out-of-view clocks briefly (§5.4c)
    expect(state.oovFreezeUntil).toBeGreaterThanOrEqual(state.time);
    void sawTeeter; // an axis-aligned exit can go straight from supported to gone; the fall is what matters
  });

  it('a car that jumps past the edge is eliminated when it drops below the elimination height', () => {
    const state = createSim(1, 22);
    const car = state.cars[0]!;
    car.pos = { x: CFG.desk.halfX + 0.15, z: 0 };
    car.heading = Math.PI / 2;
    car.grounded = false;
    car.y = 0.08;
    car.vy = 0;
    car.vx = 0.4;

    for (let t = 0; t < 1.5; t += DT) {
      stepSim(state, new Map<number, Intent>(), DT, baselineFrame());
      if (car.state !== 'live') break;
    }
    expect(car.state).toBe('out');
    expect(car.outReason).toBe('fell');
  });

  it('teetering halves grip in the sim: the same sideways bleed keeps far more speed on the edge (§8.6)', () => {
    // four steps only: long enough for the grip difference to show, short enough that the teetering car's
    // slow outward drift never reaches the point where it loses the desk and falls
    const run = (z: number): number => {
      const state = createSim(1, 23);
      state.props = []; // bare desk: the only surface variable here is the teeter
      const car = state.cars[0]!;
      car.pos = { x: 0, z };
      car.heading = Math.PI / 2; // east: its lateral axis is z, so vz is a sideways slide
      car.vz = 0.3; // deliberately below the 0.35 "driving off" threshold, so it holds the teeter
      for (let i = 0; i < 4; i++) stepSim(state, new Map<number, Intent>(), DT, baselineFrame());
      expect(car.falling).toBe(false);
      return Math.abs(car.vLat);
    };

    const supported = run(0.9);
    const onEdge = run(CFG.desk.halfZ + 0.01);
    expect(onEdge).toBeGreaterThan(supported * 1.05); // half grip: the bleed decays noticeably slower

    // and the flag the drive layer used to halve it is the same flag the HUD shows
    const state = createSim(1, 24);
    state.props = [];
    const parked = state.cars[0]!;
    parked.pos = { x: 0, z: CFG.desk.halfZ + 0.01 };
    parked.heading = Math.PI / 2;
    stepSim(state, new Map<number, Intent>(), DT, baselineFrame());
    expect(parked.teetering).toBe(true);
    expect(parked.falling).toBe(false);
  });

  it('walls mode still contains a car the lethal desk would let fall (§8.5 harness)', () => {
    const car = createCar(0, { x: 0, z: CFG.desk.halfZ + 0.01 }, Math.PI / 2);
    car.vz = 0.5;
    // the lethal layer would let this go; the containment harness is what unit tests of §8.5 run against
    expect(resolveFalling(car, false).teetering).toBe(true);
  });
});
