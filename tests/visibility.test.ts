import { describe, expect, it } from 'vitest';
import { CFG } from '../src/config';
import { createCar } from '../src/sim/car';
import { createSim, stepSim } from '../src/sim/state';
import { baselineFrame, carIsInFrame, updateOutOfView } from '../src/sim/visibility';
import type { CameraFrame } from '../src/sim/visibility';

const DT = CFG.physics.dt;

function carAt(x: number, z: number) {
  return createCar(0, { x, z }, 0);
}

describe('out-of-view rule (§5.3–§5.4)', () => {
  it('counts a car at the camera target as on screen', () => {
    const car = carAt(0.4, -0.2);
    expect(carIsInFrame(car, baselineFrame(0.4, -0.2))).toBe(true);
  });

  it('counts a car a whole camera frame behind the leader as out of frame', () => {
    // the frame covers frameH / sin(pitch) of desk depth, so 3 m behind is unambiguously out
    const frame = baselineFrame(0, 0);
    expect(carIsInFrame(carAt(0, 3), frame)).toBe(false);
    expect(carIsInFrame(carAt(0, -3), frame)).toBe(false);
    expect(carIsInFrame(carAt(4, 0), frame)).toBe(false);
  });

  it('drains the timer while a car is out of frame and clamps it at the grace limit', () => {
    const car = carAt(0, 4);
    const frame = baselineFrame(0, 0);
    for (let t = 0; t < 2; t += DT) updateOutOfView([car], frame, DT, t, 0);
    expect(car.oov).toBeGreaterThan(1.9);
    expect(car.oov).toBeLessThan(2.1);
    expect(car.onScreen).toBe(false);
    expect(car.state).toBe('live'); // 2 s of the 3 s grace spent: still racing

    for (let t = 2; t < 10; t += DT) updateOutOfView([car], frame, DT, t, 0);
    expect(car.oov).toBeCloseTo(CFG.visibility.grace, 6);
  });

  it('recovers twice as fast as it drains once the car is back in frame', () => {
    const car = carAt(0, 4);
    const outFrame = baselineFrame(0, 0);
    for (let t = 0; t < 1.5; t += DT) updateOutOfView([car], outFrame, DT, t, 0);
    expect(car.oov).toBeGreaterThan(1.2);

    const carBack = carAt(0, 0);
    const inFrame = baselineFrame(0, 0);
    for (let t = 0; t < 0.75; t += DT) updateOutOfView([carBack], inFrame, DT, t, 0);
    expect(carBack.oov).toBeLessThan(0.05);
  });

  it('freezes the whole field during the post-event pause so a camera pivot cannot out anyone', () => {
    const car = carAt(0, 4);
    const frame = baselineFrame(0, 0);
    updateOutOfView([car], frame, DT, 1.0, 5.0);
    expect(car.oov).toBe(0);
    updateOutOfView([car], frame, DT, 6.0, 5.0);
    expect(car.oov).toBeGreaterThan(0);
  });

  it('keeps out-of-view timers advancing for every live car during a race', () => {
    const state = createSim(2, 9);
    const frame: CameraFrame = { targetX: 1.7, targetZ: 1.2, w: CFG.camera.frameW, h: CFG.camera.frameH };
    for (let t = 0; t < 1; t += DT) stepSim(state, new Map(), DT, frame);
    const trailing = state.cars[1];
    expect(trailing?.onScreen).toBe(false);
    expect(trailing?.oov ?? 0).toBeGreaterThan(0);
  });
});

describe('out-of-view elimination (§5.4, §6.1)', () => {
  it('a car that spends the whole grace off frame is eliminated as `offscreen`, permanently (§6.1)', () => {
    const car = carAt(0, 4);
    const frame = baselineFrame(0, 0);

    let outs = 0;
    let outAt = 0;
    for (let t = 0; t < 5; t += DT) {
      const before = car.state;
      outs += updateOutOfView([car], frame, DT, t, 0);
      if (before === 'live' && car.state === 'out') outAt = t;
    }

    expect(outs).toBe(1); // the caller is told, so it can freeze the rest of the field (§5.4c)
    expect(car.state).toBe('out');
    expect(car.outReason).toBe('offscreen');
    expect(car.outAt).toBeCloseTo(CFG.visibility.grace, 1); // drained 1/s for the full 3 s grace
    expect(outAt).toBeGreaterThan(2.9);
    expect(car.outProgress).toBe(car.progress); // standings order knows where it fell out (§6.2)

    // a second pass cannot eliminate it twice, and the wreck is skipped entirely
    expect(updateOutOfView([car], frame, DT, 6, 0)).toBe(0);
  });

  it('back in frame before the grace runs out, the clock recovers and the car keeps racing', () => {
    const car = carAt(0, 4);
    const outFrame = baselineFrame(0, 0);
    for (let t = 0; t < 2; t += DT) updateOutOfView([car], outFrame, DT, t, 0);
    expect(car.state).toBe('live');

    car.pos = { x: 0, z: 0 };
    const inFrame = baselineFrame(0, 0);
    for (let t = 2; t < 5; t += DT) updateOutOfView([car], inFrame, DT, t, 0);
    expect(car.state).toBe('live');
    expect(car.oov).toBe(0);
  });

  it('a finished car is never eliminated for being off frame (§5.4)', () => {
    const car = carAt(0, 4);
    car.state = 'finished';
    const frame = baselineFrame(0, 0);
    for (let t = 0; t < 5; t += DT) expect(updateOutOfView([car], frame, DT, t, 0)).toBe(0);
    expect(car.state).toBe('finished');
  });

  it('the timer stays frozen during the post-event pause, even past the grace deadline', () => {
    const car = carAt(0, 4);
    car.oov = CFG.visibility.grace - 0.01; // one step from elimination
    const frame = baselineFrame(0, 0);
    updateOutOfView([car], frame, DT, 10, 20); // frozen until t = 20
    expect(car.state).toBe('live');
    expect(car.oov).toBeCloseTo(CFG.visibility.grace - 0.01, 6);
  });

  it("an off-screen elimination in a live sim freezes the whole field's clocks briefly (§5.4c)", () => {
    // three cars, because in a two-car heat the elimination would also end the race by walkover (§6.2)
    const state = createSim(3, 11);
    state.props = [];
    const leader = state.cars[0]!;
    const third = state.cars[2]!;
    const lost = state.cars[1]!;
    leader.pos = { x: -1.7, z: 1.15 };
    third.pos = { x: -1.55, z: 0.95 }; // on frame next to the leader
    // the lost car sits on the desk at the far opposite corner: unambiguously out of a frame centred on
    // the leader, but standing on solid desk — an out-of-view elimination, not a fall
    lost.pos = { x: 1.7, z: -1.15 };

    for (let t = 0; t < 5 && lost.state === 'live'; t += DT) {
      stepSim(state, new Map(), DT, baselineFrame(leader.pos.x, leader.pos.z));
    }

    expect(lost.state).toBe('out');
    expect(lost.outReason).toBe('offscreen');
    expect(leader.state).toBe('live');
    expect(third.state).toBe('live');
    expect(state.raceOver).toBe(false);
    expect(state.oovFreezeUntil).toBeGreaterThanOrEqual(state.time); // the rest of the field gets the pause too
    expect(state.oovFreezeUntil).toBeCloseTo(state.time + CFG.visibility.pauseOnEvent, 6);
  });
});
