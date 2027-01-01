import { describe, expect, it } from 'vitest';
import { CFG } from '../src/config';
import { assistTarget, updateAssist } from '../src/sim/assist';
import { createCar, stepCar } from '../src/sim/car';
import { createSim } from '../src/sim/state';
import type { SimState } from '../src/sim/state';
import type { CarState, Intent } from '../src/sim/types';

const DT = CFG.physics.dt;
const A = CFG.assist;
const FULL: Intent = { throttle: 1, brake: 0, steer: 0 };

/** A two-car sim with the trailing car `gap` metres behind the leader, both human-driven. */
function pack(gap: number): { state: SimState; leader: CarState; trailing: CarState } {
  const state = createSim(2, 31);
  const leader = state.cars[0]!;
  const trailing = state.cars[1]!;
  leader.progress = 10;
  trailing.progress = 10 - gap;
  return { state, leader, trailing };
}

describe('catch-up assist target (§5.5)', () => {
  it('the leader, bots and cars that are no longer live never get assist', () => {
    const { leader, trailing } = pack(1.2);
    expect(assistTarget(leader, leader)).toBe(0);

    trailing.human = false; // the auto demo's bots get driver-layer frame-keeping instead (§9)
    expect(assistTarget(trailing, leader)).toBe(0);

    trailing.human = true;
    trailing.state = 'finished';
    expect(assistTarget(trailing, leader)).toBe(0);
  });

  it('the gap must exceed the trigger distance before the assist starts, and reaches full past gap + ramp', () => {
    const under = pack(A.gap - 0.05); // 0.50 < 0.55: inside the hold band, nothing to add yet
    expect(assistTarget(under.trailing, under.leader)).toBe(0);

    const start = pack(A.gap + 0.05); // just past the trigger: a whisper of assist
    expect(assistTarget(start.trailing, start.leader)).toBeGreaterThan(0);
    expect(assistTarget(start.trailing, start.leader)).toBeLessThan(0.1);

    const deep = pack(A.gap + A.ramp); // a full ramp-width behind: full strength
    expect(assistTarget(deep.trailing, deep.leader)).toBeCloseTo(1, 6);

    const deeper = pack(A.gap + A.ramp + 2); // and it is capped at 1, not scaled up forever
    expect(assistTarget(deeper.trailing, deeper.leader)).toBe(1);
  });

  it('being off frame triggers the assist inside the hold band and adds the stated off-frame bonus', () => {
    // gap 0.50: between releaseBand 0.45 and gap 0.55, on screen the assist would neither start nor add anything
    const onScreen = pack(0.5);
    expect(assistTarget(onScreen.trailing, onScreen.leader)).toBe(0);

    const offFrame = pack(0.5);
    offFrame.trailing.oov = 0.4;
    expect(assistTarget(offFrame.trailing, offFrame.leader)).toBeCloseTo(A.offFrameBonus, 6);
  });

  it('inside the hysteresis band an active assist holds its strength instead of switching off (§5.5)', () => {
    // gap 0.50, no out-of-view clock: below the 0.55 trigger but above the 0.45 release band
    const held = pack(0.5);
    held.trailing.assist = 0.7; // already assisting from an earlier, bigger gap
    expect(assistTarget(held.trailing, held.leader)).toBe(0.7);

    // catch up past the release band and the assist is off for good
    const caught = pack(A.releaseBand - 0.05);
    caught.trailing.assist = 0.7;
    expect(assistTarget(caught.trailing, caught.leader)).toBe(0);
  });
});

describe('assist ramps (§5.5)', () => {
  it('ramps in over rampInTime and out over rampOutTime, never overshooting the target', () => {
    const { state, trailing } = pack(A.gap + A.ramp); // target = 1

    for (let t = 0; t < A.rampInTime / 2; t += DT) updateAssist(state, DT);
    expect(trailing.assist).toBeGreaterThan(0.45);
    expect(trailing.assist).toBeLessThan(0.55); // half the ramp time in: about half strength

    for (let t = 0; t < A.rampInTime; t += DT) updateAssist(state, DT);
    expect(trailing.assist).toBeCloseTo(1, 6); // clamped at the target, not past it

    trailing.progress = 10 - (A.releaseBand - 0.1); // caught up: target drops to 0
    for (let t = 0; t < A.rampOutTime / 2; t += DT) updateAssist(state, DT);
    expect(trailing.assist).toBeGreaterThan(0.45); // out is slower than in — the boost does not blink off
    expect(trailing.assist).toBeLessThan(0.55);

    for (let t = 0; t < A.rampOutTime; t += DT) updateAssist(state, DT);
    expect(trailing.assist).toBe(0);
  });

  it('the leader gets no assist even while standing still next to a distant car', () => {
    const { state, leader } = pack(1.2);
    for (let t = 0; t < 1; t += DT) updateAssist(state, DT);
    expect(leader.assist).toBe(0);
  });
});

describe('what assist does to the car (§5.5)', () => {
  /** Flat out from a standstill for 2 s on the desk, at assist strength `a`. */
  const flatOut = (a: number): CarState => {
    const car = createCar(0, { x: 0, z: 0 }, 0);
    for (let t = 0; t < 2; t += DT) stepCar(car, FULL, DT, t, { gripMul: 1, airborne: false }, a);
    return car;
  };

  it('raises top speed within the stated +15 % and nothing else', () => {
    const plain = flatOut(0);
    const boosted = flatOut(1);
    expect(boosted.speed).toBeGreaterThan(plain.speed);

    expect(plain.speed).toBeLessThanOrEqual(CFG.car.topSpeed + 1e-9);
    expect(boosted.speed).toBeGreaterThan(CFG.car.topSpeed); // it can pass the unassisted ceiling…
    expect(boosted.speed).toBeLessThanOrEqual(CFG.car.topSpeed * A.speedMul + 1e-9); // …but not past the stated one
  });

  it('never touches steering authority: identical cars build identical yaw rate from identical inputs', () => {
    const yaw = (a: number): number => {
      const car = createCar(0, { x: 0, z: 0 }, 0);
      car.vx = 1; // moving, so both cars sit at full steering speed-factor
      stepCar(car, { throttle: 0, brake: 0, steer: 1 }, DT, 0, { gripMul: 1, airborne: false }, a);
      return car.yawRate; // first step: nothing but the steering path has had time to differ
    };
    expect(yaw(1)).toBeCloseTo(yaw(0), 12);
  });

  it('lifts grip, which is what helps an assisted car hold the line while catching up', () => {
    const slide = (a: number): number => {
      const car = createCar(0, { x: 0, z: 0 }, 0);
      car.vx = 1; // heading 0 = north; a pure lateral slide the grip must eat
      for (let t = 0; t < 0.2; t += DT) stepCar(car, FULL, DT, t, { gripMul: 1, airborne: false }, a);
      return Math.abs(car.vLat);
    };
    expect(slide(1)).toBeLessThan(slide(0));
  });
});
