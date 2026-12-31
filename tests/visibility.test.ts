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

    for (let t = 0; t < 10; t += DT) updateOutOfView([car], frame, DT, t, 0);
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
